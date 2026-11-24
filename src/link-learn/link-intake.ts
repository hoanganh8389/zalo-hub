/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (Q153-L1, owner 22/11 02:08 PM: "tin chỉ có link ⇒ hỏi có nghiên cứu để lưu vào Kho tri thức không?") — new file.
// CODE asks and CODE reads the answer (AF-12: no model before the turn); R-ASK-SUGGEST: 1 = the suggestion, 0 = cancel, "ok" = 1, 15 minutes.
// Unanswered in 15 minutes ⇒ nothing is done (reading costs credits the owner did not ask for — same as the job start gate with no default).
// The open question lives in memory per number + chat: a restart forgets only the question, the link stays in the chat history.
import { hostOf, linkOnlyText } from "./link-url.js";

export const LINK_ASK_TTL_MS = 15 * 60_000;
export type LinkDepth = 0 | 1 | 2;
export type LinkStep =
  | { kind: "ask"; url: string; reply: string }
  | { kind: "start"; url: string; depth: LinkDepth; reply: string }
  | { kind: "cancel"; url: string; reply: string }
  // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 (doc 21 §4.4) — "học cả website …": the same question door, option 1 = the whole site (≤ 200 pages)
  | { kind: "site_ask"; url: string; reply: string }
  | { kind: "site_start"; url: string; reply: string };

const open = new Map<string, { url: string; at: number; site?: boolean }>();

/** Vietnamese without marks, lower case: "Học cả Website" ⇒ "hoc ca website". Pure. */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Mn}+/gu, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
}

/**
 * A message that asks to learn a WHOLE website ("học cả website super-mro.com", "crawl super-mro.com", "lưu toàn bộ web https://x.vn") ⇒ the site root
 * "https://<host>/"; null otherwise. Code reads it (AF-12: no model before the turn). Pure.
 */
export function siteRequestOf(text: string): string | null {
  const t = fold(text.trim());
  if (t.length > 300) return null;
  const asks = /(^|\s)(hoc|luu|doc|crawl|cao|quet|nghien cuu)\s+((het|ca|toan bo|tat ca|full|het ca)\s+)+(cac\s+trang\s+(cua\s+)?)?(web|website|trang web|trang|site)(\s|$|:)/.test(t) || /^(crawl|cao)\s+\S/.test(t);
  if (!asks) return null;
  const m = /((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#]\S*)?/i.exec(text);
  if (!m) return null;
  const host = hostOf(/^https?:\/\//i.test(m[1]!) ? m[1]! : `https://${m[1]}`);
  return host ? `https://${host}/` : null;
}

/** the question for a whole website (option 1 = the suggestion). Pure. */
export function siteAskText(url: string): string {
  const host = hostOf(url) || url;
  return [
    `Boss muốn em học cả website ${host} vào Kho tri thức không?`,
    "1. Có — tối đa 200 trang, lưu vào 05 Ghi chú ← em đề xuất",
    "2. Chỉ trang chủ + link liên quan (tối đa 8 trang)",
    "0. Không, bỏ qua",
  ].join("\n");
}

/** the receipt of an accepted website job (≤ 2 messages: this one now, the result when it is done). Pure. */
export function siteAckText(url: string): string {
  return `📥 Em đã nhận việc học website ${hostOf(url) || url} (tối đa 200 trang, khoảng 25–40 phút). Tiến trình hiện ở Kho tri thức › 05 Ghi chú; xong em báo kết quả.`;
}

/** "ok" / "ừ" / "1" ⇒ 1 · "2" / "chỉ trang này" ⇒ 2 · "0" / "không" / "bỏ qua" ⇒ 0 · anything else ⇒ null. Pure. */
export function answerOf(text: string): 0 | 1 | 2 | null {
  const t = text.normalize("NFC").trim().toLowerCase().replace(/[.!?。…\s]+$/u, "");
  if (!t || t.length > 40) return null;
  if (/^(1|ok|oke|okay|okie|ừ|ừm|uh|ờ|vâng|dạ|có|được|đc|duoc|đồng ý|dong y|yes|y|làm đi|nghiên cứu đi|lưu đi)$/u.test(t)) return 1;
  if (/^(2|chỉ trang này|chi trang nay|trang này thôi|chỉ lưu trang này)$/u.test(t)) return 2;
  if (/^(0|không|ko|khong|no|thôi|bỏ qua|bo qua|bỏ|huỷ|hủy|khỏi)$/u.test(t)) return 0;
  return null;
}

/** the question (option 1 = the suggestion). Pure. */
export function linkAskText(url: string): string {
  return [
    `Boss muốn em nghiên cứu link «${hostOf(url) || url}» để lưu vào Kho tri thức không?`,
    "1. Có — đọc trang này + các link liên quan cùng site (tối đa 8 trang) ← em đề xuất",
    "2. Chỉ lưu trang này",
    "0. Không, bỏ qua",
  ].join("\n");
}

/** the receipt of an accepted link (≤ 2 messages per link: this one now, the result later). Pure. */
export function linkAckText(url: string, depth: LinkDepth): string {
  const how = depth === 0 ? "trang này" : depth === 1 ? "trang này + các link liên quan (tối đa 8 trang)" : "trang này + 2 tầng link liên quan (tối đa 20 trang)";
  return `📥 Đã nhận link «${hostOf(url) || url}». Em đang đọc ${how} để đưa vào Kho tri thức — Ghi sổ ✓ · Đọc · Vào kho. Xong em báo kết quả kèm danh sách link.`;
}

/**
 * One owner / staff 1-1 message ⇒ the link step, or null (the turn goes on as usual). `key` = "<account>|<thread>".
 * An open question + an answer ⇒ start / cancel; an open question + anything else ⇒ the question closes and the message is a normal turn.
 */
export function linkIntake(key: string, text: string, now: number): LinkStep | null {
  const q = open.get(key);
  if (q && now - q.at <= LINK_ASK_TTL_MS) {
    const a = answerOf(text);
    if (a !== null) {
      open.delete(key);
      if (a === 0) return { kind: "cancel", url: q.url, reply: q.site ? "Dạ, em không học website này, không lưu gì vào Kho." : "Dạ, em bỏ qua link này, không lưu gì vào Kho." };
      if (q.site && a === 1) return { kind: "site_start", url: q.url, reply: siteAckText(q.url) };
      const depth: LinkDepth = a === 1 || q.site ? 1 : 0; // website option 2 = the home page + its links (1 level)
      return { kind: "start", url: q.url, depth, reply: linkAckText(q.url, depth) };
    }
    open.delete(key);
  } else if (q) {
    open.delete(key);
  }
  const site = siteRequestOf(text); // PHASE-0.153 S153-C4 — checked before "only a link": "crawl x.vn" is a site request
  if (site) {
    open.set(key, { url: site, at: now, site: true });
    return { kind: "site_ask", url: site, reply: siteAskText(site) };
  }
  const url = linkOnlyText(text);
  if (!url) return null;
  open.set(key, { url, at: now });
  return { kind: "ask", url, reply: linkAskText(url) };
}

/** test seam */
export function resetLinkIntakeForTest(): void {
  open.clear();
}
