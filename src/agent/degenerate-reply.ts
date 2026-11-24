/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 03:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W4 — live Zalo 15:44 (the turn that built an Excel draft for "thu khách A 3 triệu"): after the file the
 * assistant sent a SECOND message of "첫DE" + 17 lines of "DE" — a degenerate model output (one token repeated). It must never reach a person: when almost every line of the
 * final text is the same short line, the text is replaced by a plain apology. Pure module; ordinary lists / tables (distinct lines) are never touched.
 */

export const DEGENERATE_REPLY_NOTICE = "Em xin lỗi, tin vừa rồi của em bị lỗi hiển thị nên không đọc được. Anh nhắn lại giúp em nhé.";

/** true when the text has ≥ 8 non-empty lines and ONE short line makes up ≥ 70 % of them */
export function isDegenerateReply(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l)); // separator lines (---, ***) are not words
  if (lines.length < 8) return false;
  const count = new Map<string, number>();
  for (const l of lines) count.set(l, (count.get(l) ?? 0) + 1);
  const [line, n] = [...count].sort((a, b) => b[1] - a[1])[0] as [string, number];
  return line.length <= 24 && n / lines.length >= 0.7;
}

export function guardDegenerateReply(text: string): { text: string; replaced: boolean } {
  return isDegenerateReply(text) ? { text: DEGENERATE_REPLY_NOTICE, replaced: true } : { text, replaced: false };
}
