/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-17 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W3 — a spoken "đã ghi sổ" is NEVER evidence. Live Zalo 17:43 and 19:24: the assistant said
 * "Đã ghi sổ thành công" (with an invented Gửi / Sửa / Huỷ flow, an invented payment method and even a "total today" it added up from its own made-up record)
 * without calling any tool — nothing was written to Google Sheets. A prompt rule asks the model not to; THIS is the net under it: when the final text
 * CLAIMS that money / debts / progress / tasks / plans were written to a book and no approved write happened in the turn, the claim is replaced by a plain correction.
 * Pure module.
 */

/** "đã ghi … vào sổ thu chi", "vừa ghi bổ sung khoản thu … vào sổ", "ghi sổ thành công", "đã ghi vào Google Sheets" */
const CLAIM = /(?:\b(?:đã|vừa)\s+ghi\b[^.\n]{0,100}?(?:\bsổ\b|google\s*sheets?|bảng\s*tính)|ghi\s+sổ\s+thành\s+công|đã\s+lưu\s+vào\s+(?:sổ|google\s*sheets?))/iu;

export const UNBACKED_LEDGER_NOTICE =
  'Em xin đính chính: em CHƯA ghi gì vào sổ / Google Sheets cả — tin vừa rồi của em là sai, anh đừng dựa vào nó. Anh nhắn lại khoản cần ghi; khi em soạn xong sẽ có mã duyệt, anh gõ "duyệt <mã>" thì em mới ghi thật và đọc lại để chắc chắn.';

type ToolStep = { toolCalls?: { toolName?: string }[]; toolResults?: { toolName?: string; output?: unknown }[] };

/** true when a book-writing tool really ran in this turn: the HUMAN-approved write (`connected_apps_approve`) returned something other than an error text */
export function turnHasApprovedBookWrite(steps: readonly ToolStep[] | undefined): boolean {
  for (const s of steps ?? []) {
    for (const r of s.toolResults ?? []) {
      // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a — a journal write that really ran (book_record answered "Đã ghi …") backs the claim too
      if (r.toolName !== "connected_apps_approve" && r.toolName !== "book_record") continue;
      const o = r.output as { value?: unknown } | string | undefined;
      const out = typeof o === "string" ? o : typeof o?.value === "string" ? o.value : JSON.stringify(o ?? "");
      if (/^(?:Đã (?:gửi|TẠO)|Đã ghi)/u.test(out.trim())) return true;
    }
  }
  return false;
}

export function claimsBookWrite(text: string): boolean {
  return CLAIM.test(text.normalize("NFC"));
}

/** the text to send: unchanged unless it claims a write nothing backed */
export function guardUnbackedLedgerClaim(text: string, steps: readonly ToolStep[] | undefined): { text: string; replaced: boolean } {
  if (!claimsBookWrite(text) || turnHasApprovedBookWrite(steps)) return { text, replaced: false };
  return { text: UNBACKED_LEDGER_NOTICE, replaced: true };
}
