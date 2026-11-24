// @axis twin-agent-axis@1 tool read_file
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3 — new file: owner/staff tool `read_file` (mode notebook, R0 read).
import { tool } from "ai";
import { z } from "zod";
import { MAX_FULL_READ_CHARS, extractDocumentText, isLegacyOfficeExtension, isSupportedDocumentExtension, LEGACY_OFFICE_HINT } from "../../../documents/extract-document-text.js";
import { listStoredDocuments, loadStoredDocument, type StoredDocument } from "../../../conversation/media-store.js";
import { extensionFromFileName } from "../../../zalo/zalo-message-parser.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { ocrToolHint } from "../core-toolset.js"; // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — nêu đúng tool đọc chữ ảnh đang có

/**
 * PHASE-0.119 - đọc lại file (Word / Excel / PowerPoint / PDF / CSV / chữ) đã gửi Ở LƯỢT TRƯỚC trong cùng cuộc trò chuyện.
 *
 * Vì sao có: lúc nhận file, \`readBatchDocuments\` đọc chữ ngay và ghi vào history, nhưng (1) lần đọc nền đó có thể lỗi tạm thời (tải Zalo hụt),
 * (2) URL file trên Zalo không được giữ, (3) không có tool nào đọc file của lượt cũ - \`document_ocr\` chỉ đọc ẢNH CỦA LƯỢT HIỆN TẠI. Ca thật 2026-10-16:
 * chủ gửi hợp đồng .docx lúc 23:35, hỏi "tóm tắt hợp đồng phương nam" lúc 23:38 → bot trả lời "chưa hỗ trợ đọc docx". Nay bản gốc được giữ
 * (\`persistDocumentBytes\`) và tool này đọc lại bất cứ lúc nào, trả từng đoạn cho file dài (\`offset\`).
 *
 * Chỉ đọc file TRONG CUỘC TRÒ CHUYỆN NÀY (kho theo thread) - ai đang ở cuộc trò chuyện đó cũng đọc được, KHÔNG BAO GIỜ đọc chéo sang thread khác. Không tải gì từ mạng, không gọi model thứ hai, không tốn token provider
 * (trang PDF toàn ảnh KHÔNG được mô tả ở đường này - muốn đọc chữ trong ảnh dùng document_ocr).
 */
// [2026-10-17 10:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3: KHÔNG có `mode` (như read_image) - trong NHÓM chủ cũng chỉ là vai `customer` (owner chỉ ở chat 1-1, D-TAA-5) và đó đúng là ca đã hỏng; file trong một cuộc trò chuyện vốn hiển thị cho mọi người trong cuộc đó
export const READ_FILE_GATE = { group: "read" } as const;
export const DEFAULT_PAGE_CHARS = 12_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 6;

export const readFileSchema = z.object({
  file_name: z.string().max(200).optional().describe("Một phần tên file cần đọc (vd 'phương nam', 'báo giá'); bỏ trống = file mới nhất trong cuộc trò chuyện này"),
  msg_id: z.string().max(200).optional().describe("Mã tin nhắn mang file (nếu biết); thường chỉ cần file_name"),
  offset: z.number().int().min(0).max(1_000_000).optional().describe("Vị trí ký tự bắt đầu đọc, dùng để đọc TIẾP file dài (lấy từ next_offset của lần trước)"),
  max_chars: z.number().int().min(1000).max(20_000).optional().describe(`Số ký tự tối đa mỗi lần (mặc định ${DEFAULT_PAGE_CHARS})`),
});
export type ReadFileInput = z.infer<typeof readFileSchema>;

/** bỏ dấu, hạ chữ thường, bỏ mọi ký tự không phải chữ/số: "Hợp đồng_Phương-Nam.docx" → "hopdongphuongnamdocx" */
export function compactName(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "");
}
const tokensOf = (s: string): string[] => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 0);

export type DocPick = { chosen: StoredDocument | null; others: StoredDocument[]; reason: "ok" | "none_stored" | "no_match" };

/** Chọn file: msg_id (đúng tin) → mọi từ của file_name đều nằm trong tên file (không dấu) → mới nhất. Danh sách `docs` đã MỚI NHẤT trước. */
export function pickDocument(docs: readonly StoredDocument[], input: Pick<ReadFileInput, "file_name" | "msg_id">): DocPick {
  if (docs.length === 0) return { chosen: null, others: [], reason: "none_stored" };
  let pool = [...docs];
  if (input.msg_id) {
    const byMsg = pool.filter((d) => d.msgId === input.msg_id!.replace(/[^a-zA-Z0-9_-]/g, "_"));
    if (byMsg.length === 0) return { chosen: null, others: pool, reason: "no_match" };
    pool = byMsg;
  }
  const toks = input.file_name ? tokensOf(input.file_name) : [];
  if (toks.length > 0) {
    const hit = pool.filter((d) => {
      const c = compactName(d.fileName);
      return toks.every((t) => c.includes(t));
    });
    if (hit.length === 0) return { chosen: null, others: pool, reason: "no_match" };
    pool = hit;
  }
  return { chosen: pool[0]!, others: pool.slice(1), reason: "ok" };
}

export type ReadFileDeps = {
  list: typeof listStoredDocuments;
  load: typeof loadStoredDocument;
  extract: typeof extractDocumentText;
  now: () => number;
  /**
   * [2026-10-25 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 / B20 — the read ladder for what the extractor cannot read: a SCAN (no text ⇒ OCR, ≤ 30 pages in the turn)
   * and old .doc / .xls / .ppt (LibreOffice). Absent (old tests) ⇒ the old answers.
   */
  ladder?: (file: { data: Buffer; ext: string }, tenantId: number) => Promise<{ text: string; pending: number; failed: number[]; reason: string | null }>;
};
const realLadder: NonNullable<ReadFileDeps["ladder"]> = async (file, tenantId) => {
  const { bizcityReadDocument, docReadText } = await import("../../../documents/doc-read.js");
  const { ocrReady } = await import("../../../llm-gateway/ops/vision.js");
  const { bizcityWithUsageSubject } = await import("../../../brain-core/usage/subject-context.js");
  const r = await bizcityWithUsageSubject(`file:read-${Date.now().toString(36)}`, () => bizcityReadDocument(file, { tenantId, ocrAllowed: ocrReady() }));
  return { text: docReadText(r, MAX_FULL_READ_CHARS).trim(), pending: r.pending.length, failed: r.pages_failed, reason: r.reason };
};
const realDeps = (): ReadFileDeps => ({ list: listStoredDocuments, load: loadStoredDocument, extract: extractDocumentText, now: Date.now, ladder: realLadder });
const OCR_EXT = new Set(["pdf", "jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff"]);

/** trích CẢ file một lần, giữ ít phút để đọc tiếp các đoạn sau không phải giải mã lại (khoá theo đường dẫn + dung lượng + thời điểm lưu) */
const cache = new Map<string, { at: number; text: string }>();
export function resetReadFileCacheForTest(): void {
  cache.clear();
}

const fmtName = (d: StoredDocument): string => d.fileName;

export async function readStoredFile(
  who: { accountId: string; threadId: string; tenantId?: number },
  input: ReadFileInput,
  deps: ReadFileDeps = realDeps(),
): Promise<ReturnType<typeof ketQuaLoi> | { file: string; total_chars: number; offset: number; returned_chars: number; next_offset: number | null; note?: string; other_files?: string[]; text: string }> {
  const docs = deps.list(who.accountId, who.threadId);
  const pick = pickDocument(docs, input);
  if (pick.reason === "none_stored") {
    return ketQuaLoi(
      "Cuộc trò chuyện này chưa có file nào được lưu để đọc lại (file gửi trước khi có tính năng này, đã quá hạn lưu, hoặc lúc nhận không tải được). Nhờ người gửi gửi lại file; đừng bịa nội dung.",
    );
  }
  if (!pick.chosen) {
    const names = pick.others.slice(0, 8).map(fmtName);
    return ketQuaLoi(`Không có file nào khớp "${input.file_name ?? input.msg_id ?? ""}" trong cuộc trò chuyện này. File đang có: ${names.join(" · ")}. Hỏi lại người dùng muốn đọc file nào.`);
  }
  const doc = pick.chosen;
  const ext = extensionFromFileName(doc.fileName);
  const legacy = isLegacyOfficeExtension(ext) && !!deps.ladder;
  if (!isSupportedDocumentExtension(ext) && !legacy) {
    return ketQuaLoi(isLegacyOfficeExtension(ext) ? `File ${doc.fileName} là ${LEGACY_OFFICE_HINT[ext]} - chưa đọc được. Nhờ người gửi lưu lại thành .docx / .xlsx / .pptx rồi gửi lại.` : `File ${doc.fileName}: định dạng .${ext || "?"} chưa hỗ trợ đọc.`);
  }

  const key = `${doc.relPath}|${doc.bytes}|${doc.savedAt}`;
  let full = cache.get(key);
  if (!full || deps.now() - full.at > CACHE_TTL_MS) {
    const data = deps.load(doc.relPath);
    if (!data) return ketQuaLoi(`Không mở được bản lưu của file ${doc.fileName} (có thể đã bị dọn theo hạn lưu). Nhờ người gửi gửi lại file.`);
    let text = "";
    let ladderNote = "";
    if (!legacy) {
      try {
        text = (await deps.extract(data, ext, undefined, false, MAX_FULL_READ_CHARS)).trim();
      } catch (err) {
        return ketQuaLoi(`Không đọc được nội dung file ${doc.fileName}: ${err instanceof Error ? err.message : String(err)}. File có thể bị hỏng hoặc đặt mật khẩu - nói thật với người dùng.`);
      }
    }
    // [2026-10-25 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 / B20 — no text (a scan) or an old Office file ⇒ the read ladder (OCR / LibreOffice), never "chụp lại từng trang" first
    if (!text && deps.ladder && (legacy || OCR_EXT.has(ext))) {
      const r = await deps.ladder({ data, ext }, who.tenantId ?? 0);
      text = r.text;
      if (text && (r.pending || r.failed.length)) ladderNote = ` (đọc chữ từ ảnh${r.failed.length ? `; trang ${r.failed.slice(0, 8).join(", ")} chưa đọc rõ` : ""}${r.pending ? `; còn ${r.pending} trang chưa đọc trong lượt này - bản đầy đủ có ở kho sau khi đọc nền xong` : ""})`;
      if (!text && legacy) return ketQuaLoi(`File ${doc.fileName} là ${LEGACY_OFFICE_HINT[ext]} - cell chưa đổi được sang định dạng mới (${r.reason ?? "lỗi"}). Nhờ người gửi lưu lại thành .docx / .xlsx / .pptx rồi gửi lại.`);
      if (!text) return ketQuaLoi(`File ${doc.fileName} là bản scan / ảnh nhưng chưa đọc được chữ (${r.reason ?? "ảnh quá mờ"}). Nói thật với người dùng và gợi ý chụp lại rõ, thẳng trang.`);
    }
    if (!text) return ketQuaLoi(`File ${doc.fileName} không có nội dung chữ đọc được${ext === "pdf" ? ` (có thể là bản scan/ảnh chụp - thử ${ocrToolHint()} với ảnh chụp từng trang)` : ""}.`);
    if (ladderNote) text = `[${doc.fileName}${ladderNote}]\n\n${text}`;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    full = { at: deps.now(), text };
    cache.set(key, full);
  }

  const total = full.text.length;
  const offset = Math.min(input.offset ?? 0, total);
  const size = input.max_chars ?? DEFAULT_PAGE_CHARS;
  const slice = full.text.slice(offset, offset + size);
  const end = offset + slice.length;
  return {
    file: doc.fileName,
    total_chars: total,
    offset,
    returned_chars: slice.length,
    next_offset: end < total ? end : null,
    ...(end < total ? { note: `Còn ${total - end} ký tự nữa. Cần đọc tiếp thì gọi lại read_file với offset=${end}; tóm tắt cả file thì đọc hết các đoạn trước khi kết luận.` } : {}),
    ...(pick.others.length > 0 && !input.file_name && !input.msg_id ? { other_files: pick.others.slice(0, 6).map(fmtName) } : {}),
    text: slice,
  };
}

export function createReadFileTool(ctx: Pick<ToolContext, "message" | "account">) {
  return tool({
    description:
      "ĐỌC LẠI nội dung một file (Word .docx, Excel .xlsx, PowerPoint .pptx, PDF, CSV, văn bản) ĐÃ ĐƯỢC GỬI trong cuộc trò chuyện này ở lượt trước (kể cả trong nhóm). Dùng khi người dùng nhờ tóm tắt, hỏi số liệu hay trích điều khoản trong một file đã gửi mà nội dung chưa nằm trong lịch sử trò chuyện. Truyền MỘT PHẦN TÊN FILE (vd 'phương nam'); bỏ trống = file mới nhất. File dài trả từng đoạn: gọi lại với offset=next_offset. TUYỆT ĐỐI không nói 'không đọc được docx/xlsx' khi chưa gọi tool này.",
    inputSchema: readFileSchema,
    execute: async (input) => {
      try {
        return await readStoredFile({ accountId: ctx.account.id, threadId: ctx.message.threadId, tenantId: ctx.account.tenantId }, input); // [2026-10-25 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B4 — tenant for OCR
      } catch (err) {
        return ketQuaLoi(`Đọc file lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
