/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-8) — lệnh phiên bản của chủ: cell trả lời bằng mã, MỌI loại file cell tạo.

/**
 * "lịch sử sửa"          ⇒ danh sách v1…vn của tài liệu đang làm trong cuộc trò chuyện (họ cập nhật gần nhất)
 * "gửi bản v2"           ⇒ giao lại đúng file của bản đó (kho chat 7 ngày); quá hạn ⇒ chỉ chỗ xem trên web (Zalo Second Brain), không bịa
 * "sửa từ bản v2 [ …]"   ⇒ giao lại bản đó để nó thành file MỚI NHẤT (luồng soạn lại lấy file mới nhất làm gốc) + trả `followUp` = yêu cầu sửa (nếu có)
 * Không có tài liệu nào ⇒ nói thật. Không phải lệnh ⇒ undefined.
 */
import { parseVersionCommand } from "../file-versions/version-commands.js";
import type { FamilyRecord, VersionStore } from "../file-versions/version-store.js";
import { historyListCopy } from "../file-versions/version-text.js";

export type VersionFlowDeps = {
  store: VersionStore;
  thread: string;
  now: Date;
  tz: string;
  chatDocs(): { relPath: string; fileName: string; savedAt: number }[];
  loadDoc(relPath: string): Buffer | null;
  deliver(fileName: string, data: Buffer, caption: string): Promise<string>;
  log?: (msg: string, data?: Record<string, unknown>) => void;
};
export type VersionFlowResult = { reply: string; followUp?: string } | undefined;

const NONE = "Trong cuộc trò chuyện này em chưa soạn hay sửa file nào nên chưa có lịch sử phiên bản ạ. Boss nhắn “soạn (lại) …” là em bắt đầu ghi từ bản v1.";

async function sendVersion(fam: FamilyRecord, v: number, d: VersionFlowDeps, caption: string): Promise<{ ok: true; name: string } | { ok: false; reply: string }> {
  const e = fam.versions.find((x) => x.v === v);
  if (!e) return { ok: false, reply: `«${fam.root}» chỉ có các bản ${fam.versions.map((x) => `v${x.v}`).join(", ")} ạ.` };
  const doc = d.chatDocs().filter((x) => x.fileName === e.file_name).sort((a, b) => b.savedAt - a.savedAt)[0];
  const data = doc ? d.loadDoc(doc.relPath) : null;
  if (!data) {
    // [2026-11-14 07:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the web place is "Kho tri thức" (was "Zalo Second Brain › Sổ tài liệu")
    return { ok: false, reply: `Bản v${v} («${e.file_name}») đã quá hạn lưu trên trợ lý (7 ngày). Boss xem và tải lại trên web: Kho tri thức, tìm «${fam.root}» (mỗi bản một dòng, có ghi chú đã sửa gì).` };
  }
  await d.deliver(e.file_name, data, caption);
  return { ok: true, name: e.file_name };
}

export async function runVersionFlow(text: string, d: VersionFlowDeps): Promise<VersionFlowResult> {
  const cmd = parseVersionCommand(text);
  if (!cmd) return undefined;
  const fam = d.store.latestInThread(d.thread, d.now.getTime());
  d.log?.("file_version.command", { kind: cmd.kind, family: fam?.family ?? null, versions: fam?.versions.length ?? 0 });
  if (!fam) return { reply: NONE };
  if (cmd.kind === "list") return { reply: historyListCopy(fam, d.tz) };
  try {
    if (cmd.kind === "send") {
      const r = await sendVersion(fam, cmd.v, d, `Bản v${cmd.v} của «${fam.root}»`);
      return { reply: r.ok ? `Em gửi lại bản v${cmd.v} («${r.name}») ở trên ạ.` : r.reply };
    }
    const r = await sendVersion(fam, cmd.v, d, `Bản v${cmd.v} - em sẽ sửa tiếp từ bản này`);
    if (!r.ok) return { reply: r.reply };
    // bản vừa giao là file mới nhất trong kho chat ⇒ "soạn lại …" lấy nó làm gốc; họ phiên bản giữ nguyên (cùng byte ⇒ cùng họ)
    return cmd.rest
      ? { reply: `Em lấy bản v${cmd.v} («${r.name}») làm gốc.`, followUp: `sửa lại ${cmd.rest}` }
      : { reply: `Em đã gửi lại bản v${cmd.v} («${r.name}») và sẽ sửa tiếp từ bản này. Boss nhắn “sửa lại …” kèm điều cần đổi nhé.` };
  } catch (err) {
    return { reply: `Em chưa gửi lại được file: ${err instanceof Error ? err.message : String(err)}` };
  }
}
