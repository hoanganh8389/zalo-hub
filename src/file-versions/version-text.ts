/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 04:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-4/FV-5/FV-7) — chữ của sổ phiên bản: khối LỊCH SỬ gửi model, luật giữ chỗ đã sửa,
// ghi chú một dòng cho sổ web, danh sách cho chủ trên Zalo, so khác đoạn của file Word. Thuần hàm.
import type { FamilyRecord, VersionEntry } from "./version-store.js";
import { versionWhen } from "./version-name.js";

/** FV-5: luật đi kèm MỌI lần nhờ model sửa một file đã có lịch sử */
export const KEEP_PRIOR_EDITS_RULE =
  "LUẬT PHIÊN BẢN: file này đã qua các lần sửa ghi trong LỊCH SỬ SỬA. KHÔNG được làm mất hay đảo ngược chỗ đã sửa ở bản trước, trừ khi CHỦ nói rõ muốn đổi lại chỗ đó; " +
  "chỉ đổi đúng điều chủ yêu cầu ở lượt này; phần chủ không nhắc giữ nguyên; nếu yêu cầu mới mâu thuẫn với một lần sửa trước thì làm theo yêu cầu MỚI và ghi rõ vào ghi chú.";

const one = (s: string, n: number): string => s.replace(/\s+/g, " ").trim().slice(0, n);

function entryLine(e: VersionEntry, tz: string): string {
  const who = e.origin === "owner_upload" ? ", bản chủ gửi" : e.origin === "owner_edit" ? ", chủ sửa tay" : ""; // [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] v1.1 FV-11
  const head = `v${e.v} (${versionWhen(new Date(e.at), tz)}${who})`;
  const bits: string[] = [];
  if (e.request) bits.push(`yêu cầu: «${one(e.request, 200)}»`);
  if (e.changed.length > 0) bits.push(`đã đổi: ${e.changed.slice(0, 8).map((c) => `${one(c.label, 30)} «${one(c.from, 60)}» → «${one(c.to, 90)}»`).join("; ")}`);
  if (e.added.length > 0) bits.push(`đã thêm: ${e.added.slice(0, 4).map((a) => `«${one(a, 90)}»`).join("; ")}`);
  if (e.removed.length > 0) bits.push(`đã bỏ: ${e.removed.slice(0, 4).map((a) => `«${one(a, 60)}»`).join("; ")}`);
  if (e.notes.length > 0) bits.push(`ghi chú: ${e.notes.slice(0, 3).map((n) => one(n, 90)).join("; ")}`);
  return bits.length > 0 ? `${head}: ${bits.join(" · ")}` : `${head}: bản gốc`;
}

/** FV-4: cả chuỗi v1 → vn cho model (mới nhất cuối), cắt bớt bản cũ khi quá dài nhưng LUÔN giữ v1 và các bản gần nhất */
export function historyBlock(fam: FamilyRecord, tz: string, maxChars = 4000): string {
  const lines = fam.versions.map((e) => `- ${entryLine(e, tz)}`);
  let body = lines.join("\n");
  if (body.length > maxChars && lines.length > 3) {
    const keep = [lines[0]!];
    let tail: string[] = [];
    for (let i = lines.length - 1; i > 0; i--) {
      const next = [lines[i]!, ...tail];
      if ([...keep, "- …", ...next].join("\n").length > maxChars) break;
      tail = next;
    }
    body = [...keep, `- … (${lines.length - 1 - tail.length} bản giữa đã lược)`, ...tail].join("\n");
  }
  return `LỊCH SỬ SỬA «${fam.root}» (${fam.versions.length} bản, mới nhất cuối):\n${body.slice(0, maxChars + 200)}\n${KEEP_PRIOR_EDITS_RULE}`;
}

/** FV-7: ghi chú MỘT dòng cho dòng sổ trên web (≤ 600) */
export function versionNote(e: VersionEntry, tz: string): string {
  return one(entryLine(e, tz), 600);
}

/** "lịch sử sửa" trên Zalo */
export function historyListCopy(fam: FamilyRecord, tz: string): string {
  const rows = fam.versions.slice(-12).map((e) => `• ${entryLine(e, tz).slice(0, 300)}${e.sent_to.length > 0 ? ` — đã gửi: ${e.sent_to.map((s) => s.name).join(", ")}` : ""}`);
  return `Lịch sử sửa «${fam.root}» (${fam.versions.length} bản):\n${rows.join("\n")}\n\nBoss nhắn “gửi bản v2” để nhận lại một bản, hoặc “sửa từ bản v2 …” để sửa tiếp từ bản đó.`;
}

/** câu trả lời: dòng phiên bản đứng đầu ("Bản v3 · sửa 18/10 16:24 · giữ nguyên phần còn lại") */
export function versionHeadline(e: VersionEntry, tz: string): string {
  return e.v <= 1 ? `Bản v1 · ${versionWhen(new Date(e.at), tz)}` : `Bản v${e.v} (sửa từ v${e.parent_v ?? e.v - 1}) · ${versionWhen(new Date(e.at), tz)}`;
}

/** FV-6: so đoạn của hai bản Word (đếm theo bội số, chữ đã gom khoảng trắng): đoạn thêm, đoạn bỏ, số đoạn giữ */
export function diffParagraphs(prev: readonly string[], next: readonly string[]): { added: string[]; removed: string[]; kept: number } {
  const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
  const count = new Map<string, number>();
  for (const p of prev.map(norm).filter(Boolean)) count.set(p, (count.get(p) ?? 0) + 1);
  const added: string[] = [];
  let kept = 0;
  for (const p of next.map(norm).filter(Boolean)) {
    const c = count.get(p) ?? 0;
    if (c > 0) {
      count.set(p, c - 1);
      kept++;
    } else added.push(p);
  }
  const removed = [...count.entries()].flatMap(([p, c]) => Array.from({ length: c }, () => p));
  return { added, removed, kept };
}
