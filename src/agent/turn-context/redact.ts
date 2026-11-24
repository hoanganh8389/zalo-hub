/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 (TC-11) — the redacted copy of a TurnContext for the Inspector / preview: every text body (message text,
// the owner's words inside <Request>, the session summary) becomes "[đã che]", filenames / titles / goals too; phone-like digit runs and 64-hex hashes are masked anywhere.
// Codes (TL-…, JB-…), ids, counts, statuses and times stay — that is what the operator needs to see the context went the right way.

export const REDACTED = "[đã che]";

const SENSITIVE_ATTRS = /\b(filename|title|goal|name)="[^"]*"/g;
const PHONE = /(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g;
const HEX64 = /\b[0-9a-fA-F]{64}\b/g;
/** a raw provider uid / long id (Zalo uids are 15–20 digits) — codes keep their 1–12 digit tail */
const LONG_DIGITS = /(?<![\w-])\d{13,}(?!\d)/g;

/** THUẦN: same structure, no person's words. Safe to show to an operator with the dashboard cookie (never to a model). */
export function redactTurnContextXml(xml: string): string {
  return xml
    .replace(/>([^<]+)</g, (m, body: string) => (body.trim() === "" ? m : `>${REDACTED}<`))
    .replace(SENSITIVE_ATTRS, (_m, k: string) => `${k}="${REDACTED}"`)
    .replace(HEX64, "[hash]")
    .replace(PHONE, "***")
    .replace(LONG_DIGITS, "***");
}
