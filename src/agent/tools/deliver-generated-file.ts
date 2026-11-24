import type { DeferredUsage } from "../turn-axis.js"; // W6-23
import { zaloOf } from "../channel-port.js";
import { createLogger } from "../../shared/logger.js";
import { withNamedTempFile } from "../../shared/temp-file-store.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi, type KetQuaLoiTool } from "./tool-failure-result.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiFile } from "./sent-by-tool-note.js";
import { listStoredDocuments, loadStoredDocument, persistDocumentBytes } from "../../conversation/media-store.js";
import { recordDelivered, versionStoreFor } from "../../file-versions/version-record.js";
import { rootOf } from "../../file-versions/version-name.js";
import { rememberGeneratedSource } from "../../brain-api/generated-source.js";

/**
 * Đường GỬI dùng chung cho mọi tool tự dựng file (.docx, .xlsx, .md, .html,
 * .csv, .txt).
 *
 * Tách khỏi `create-document-tools.ts` khi thêm nhóm file văn bản thuần: hai
 * file tool cùng cần y hệt bộ ba "ghi temp -> gửi kèm caption -> ghi vào
 * history", mà đó đúng là chỗ `send-attachment-with-caption.ts` đã dặn - lưới
 * an toàn phải nằm ở MỘT chỗ, rải ra nhiều nơi thì sớm muộn có nơi bị bỏ quên.
 * Ở đây "bỏ quên" nghĩa là file gửi rồi nhưng biến mất khỏi dashboard và khỏi
 * trí nhớ của chính bot ở lượt sau (thiếu `ghiNhanDaGui`).
 */

const log = createLogger("deliver-file");

export const DELIVERED_NOTE =
  "Đã tạo và GỬI file cho người dùng rồi. KHÔNG gọi send_file để gửi lại file này.";

export type DeliverCtx = Pick<ToolContext, "port" | "account" | "message" | "ghiNhanDaGui"> & Partial<Pick<ToolContext, "axis">>;

/** [2026-10-21 11:11 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (Q125-13) — the sentence the model reads when a chat turn tries to write a file the open background job owns */
export const QUEST_FILE_LOCKED = "KHÔNG gửi: file này thuộc việc nền đang mở";

/**
 * Dựng buffer -> gửi kèm caption -> xóa file tạm. Trả câu cho model đọc.
 * [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.134 D134-14 — `readable` = Markdown of the content the file was built from: kept in memory
 * (brain-api/generated-source.ts) so the Kho tri thức copy of this file is made from it, not by reading the exported file again.
 */
export async function deliverFile(
  ctx: DeliverCtx,
  fileName: string,
  data: Buffer,
  caption: string | undefined,
  readable?: string,
): Promise<string> {
  const threadKey = `${ctx.account.id}:${ctx.message.threadId}`;
  // Q125-13: only the background job writes the next version of its own file — a chat turn that tries is told so (the file is not sent)
  const lock = ctx.axis?.questLock;
  if (lock && lock.families.length) {
    const { root, ext } = rootOf(fileName);
    const same = versionStoreFor(ctx.account.id).findRoot(threadKey, root, ext, Date.now());
    if (same && lock.families.includes(same.family)) {
      log.info({ accountId: ctx.account.id, jobId: lock.jobId, family: same.family }, "Chặn lượt chat sửa file của việc nền đang mở");
      return `${QUEST_FILE_LOCKED} «${lock.goal.slice(0, 80)}». Nói với chủ: việc nền đang làm file «${fileName}», xong em gửi bản mới; muốn sửa thêm thì anh nhắn ý cần sửa, em chuyển cho việc nền.`;
    }
  }
  rememberGeneratedSource(ctx.account.id, fileName, readable);
  // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION FV-1) — MỌI file cell giao có một phiên bản trong sổ phiên bản; ghi TRƯỚC khi gửi để
  // bộ ghi tệp của lượt (zalo-file-recorder) gắn được ghi chú phiên bản vào dòng sổ web. Cùng byte đã ghi (luồng hợp đồng tự ghi đầy đủ) ⇒ bỏ qua. Không bao giờ throw.
  await recordDelivered({
    store: versionStoreFor(ctx.account.id),
    thread: threadKey,
    fileName,
    data,
    at: new Date(),
    origin: "tool",
    request: (ctx.message as { documentUrl?: string }).documentUrl ? "" : (ctx.message.text ?? "").slice(0, 500),
    loadPrev: (name) => {
      const doc = listStoredDocuments(ctx.account.id, ctx.message.threadId).filter((x) => x.fileName === name).sort((a, b) => b.savedAt - a.savedAt)[0];
      return doc ? loadStoredDocument(doc.relPath) : null;
    },
  });
  // [2026-10-17 12:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B6 — giữ bản sao trong kho của CHÍNH cuộc trò chuyện này
  // (cùng kho + hạn MEDIA_RETENTION_DAYS với file người dùng gửi, PHASE-0.119) để chủ nói "gửi file này cho anh Nam" ở tin sau
  // thì `send_to_contact` đính kèm được, và `read_file` đọc lại được. Hỏng chỉ ghi log - file đã gửi xong rồi.
  // [2026-10-24 12:38 PM Johnny Chu - Chu Hoàng Anh] W6-20: kept BEFORE the send (a queued file must already be readable by the next message)
  persistDocumentBytes(ctx.account.id, ctx.message.threadId, `gen${Date.now()}`, fileName, data);
  const send = async (): Promise<void> => {
    await withNamedTempFile(fileName, data, (filePath) =>
      guiFileKemCaption(
        zaloOf(ctx),
        threadKey,
        ctx.message.threadId,
        ctx.message.threadType,
        filePath,
        caption,
      ),
    );
    // Vào history: tin này KHÔNG đi qua `deliverChatReply` nên không ai ghi hộ.
    // Thiếu nó thì dashboard không thấy, và lượt sau bot không nhớ đã gửi file.
    ctx.ghiNhanDaGui?.(ghiChuDaGuiFile(fileName, caption));
    log.info(
      { accountId: ctx.account.id, threadId: ctx.message.threadId, fileName, bytes: data.length },
      "Đã gửi file tự tạo",
    );
  };
  // [2026-10-24 12:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-20 — the Zalo turn queues the file: the reply goes first, the file right after it (flushDeferredFiles)
  if (ctx.axis?.deferredFiles) {
    ctx.axis.deferredFiles.push(send);
    log.info({ accountId: ctx.account.id, threadId: ctx.message.threadId, fileName, bytes: data.length }, "File tự tạo xếp hàng — gửi ngay sau câu trả lời");
    return `${DELIVERED_NOTE} (tên file: ${fileName}, ${Math.round(data.length / 1024)} KB — file đi NGAY SAU câu trả lời của lượt này: viết câu trả lời đầy đủ trước, nói "file em gửi ngay bên dưới", không nói "phía trên")`;
  }
  await send();
  return `${DELIVERED_NOTE} (tên file: ${fileName}, ${Math.round(data.length / 1024)} KB)`;
}

/**
 * W6-20: send the files a Zalo turn queued, in order, after its reply (or after its error message). Never throws; the queue is emptied.
 * [2026-10-24 12:57 PM Johnny Chu - Chu Hoàng Anh] W6-23: an item may itself queue more (the file BUILT after the answer queues its own send) ⇒ loop until empty; an item that
 * spent tokens returns them and `onUsage` adds them to the turn.
 */
export async function flushDeferredFiles(queue: (() => Promise<void | DeferredUsage>)[] | undefined, onUsage?: (u: DeferredUsage) => void): Promise<number> {
  if (!queue?.length) return 0;
  let sent = 0;
  for (let round = 0; queue.length && round < 5; round++) {
    const list = queue.splice(0, queue.length);
    for (const job of list) {
      try {
        const u = await job();
        if (u && onUsage) onUsage(u);
        sent++;
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gửi file xếp hàng sau câu trả lời lỗi");
      }
    }
  }
  return sent;
}

/** Gói mọi nhánh lỗi thành câu cho model đọc - không throw ra agent loop */
export async function guard(
  work: () => Promise<string | KetQuaLoiTool>,
): Promise<string | KetQuaLoiTool> {
  try {
    return await work();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log.warn({ err }, "Tạo/gửi file thất bại");
    return ketQuaLoi(
      `Không tạo được file (${reason}). Nói thật với người dùng và trả lời nội dung trực tiếp trong chat.`,
    );
  }
}
