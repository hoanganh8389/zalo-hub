/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:21 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B5 (D131-7, Q131-4, doc 50 §3) — "ghi sổ là tool đơn, hỏi trước": after a document is
// understood (HIỂU) and its card carries an amount or a due date, the cell asks ONE question with a suggested answer (R-ASK-SUGGEST: option 1 = the
// suggestion, 0 = no, ≤ 4 options, "ok / ừ / 1" = option 1). The reply "1" ⇒ ONE `book_record` turn (single_tool, D128-2) — never a background job
// (case T128-0: 131k tokens, an xlsx and 0 rows). Pure functions; the agent loop and the persona rule use them, tests pin the words.

import { classifyGateReply, matchOptionLabel } from "../jobs/quest-gate.js";

export type BookOfferCard = {
  amount?: unknown;
  currency?: unknown;
  end_date?: unknown;
  due_date?: unknown;
  counterparty?: unknown;
  party?: unknown;
  title?: unknown;
};

export type BookOfferOption = { n: number; label: string; book: "debts" | "cashbook" | null };
export type BookOffer = { question: string; options: BookOfferOption[]; suggested: BookOfferOption; amount: string; due: string | null };

const AMOUNT_RE = /^\d{1,15}$/;

/** "48000000" ⇒ "48.000.000 ₫"; anything that is not a plain integer string ⇒ "" (the offer is not made) */
export function formatVnd(amount: unknown): string {
  const s = typeof amount === "number" && Number.isFinite(amount) ? String(Math.trunc(amount)) : typeof amount === "string" ? amount.trim() : "";
  if (!AMOUNT_RE.test(s) || Number(s) <= 0) return "";
  return `${s.replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ₫`;
}

const dateOf = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const dmy = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Q131-4: ask ONLY when the card has an amount or a due / end date (never after every document). Returns null otherwise.
 * Option 1 (suggested): a due date ⇒ "Sổ công nợ" (fin.debt) with the date; no date ⇒ "Sổ thu chi". Option 2 = the other book. 0 = no.
 */
export function bookOfferOf(card: BookOfferCard | null | undefined, ref: string, ctx: { declined?: boolean } = {}): BookOffer | null {
  if (!card || ctx.declined) return null;
  const amount = formatVnd(card.amount);
  const due = dateOf(card.end_date) ?? dateOf(card.due_date);
  if (!amount && !due) return null;
  const who = typeof card.counterparty === "string" && card.counterparty.trim() ? card.counterparty.trim() : typeof card.party === "string" && card.party.trim() ? card.party.trim() : "";
  const sum = amount || "số tiền chưa rõ";
  const debt: BookOfferOption = { n: 1, label: `Ghi ${sum}${who ? ` của ${who}` : ""} vào Sổ công nợ${due ? `, hạn ${dmy(due)}` : ""} (em đề xuất)`, book: "debts" };
  const cash: BookOfferOption = { n: 2, label: `Ghi ${sum} vào Sổ thu chi`, book: "cashbook" };
  const first = due ? debt : { ...cash, n: 1, label: `${cash.label} (em đề xuất)` };
  const second = due ? { ...cash, n: 2 } : { ...debt, n: 2, label: debt.label.replace(" (em đề xuất)", "") };
  const none: BookOfferOption = { n: 0, label: "Không ghi", book: null };
  const options = [first, second, none];
  const question = [`Anh có muốn em ghi vào sổ không? (${ref})`, ...options.map((o) => `${o.n}. ${o.label}`)].join("\n");
  return { question, options, suggested: first, amount, due };
}

/** The owner's reply to the offer: the option picked (1 = suggestion, "ok / ừ / được / 1"), 0 = no, null = something else (information, unrelated) */
const NO_WORDS = new Set(["không", "khong", "thôi", "thoi", "không ghi", "khong ghi", "không cần", "khong can", "bỏ qua", "bo qua", "ko", "k"]);

export function bookOfferReply(text: string, offer: BookOffer): BookOfferOption | null {
  const none = offer.options.find((o) => o.n === 0) ?? null;
  // "không / thôi / không ghi" = option 0 — the gate's cancel vocabulary is about jobs ("huỷ"), a booking offer is declined in plainer words
  if (NO_WORDS.has(text.trim().toLowerCase().replace(/[.!…]+$/, ""))) return none;
  const r = classifyGateReply(text, { options: offer.options.map((o) => ({ n: o.n, label: o.label })) } as never);
  if (r.kind === "ok" || r.kind === "go") return offer.suggested;
  if (r.kind === "cancel") return offer.options.find((o) => o.n === 0) ?? null;
  if (r.kind === "pick") return offer.options.find((o) => o.n === r.n) ?? null;
  const n = matchOptionLabel(text, offer.options.map((o) => ({ n: o.n, label: o.label })) as never);
  return n === null ? null : (offer.options.find((o) => o.n === n) ?? null);
}

/** The persona sentence that makes the model ask (not book) after HIỂU — one place, so the rule and the tests share the words */
export const BOOK_OFFER_RULE =
  "- Sau khi LƯU / ĐỌC một tài liệu (hợp đồng, hoá đơn, biên nhận…) mà thẻ có SỐ TIỀN hoặc HẠN (end_date / due_date): KHÔNG tự gọi book_record. Hỏi đúng MỘT câu có đề xuất theo mẫu: \"Anh có muốn em ghi vào sổ không? (<mã TL->)\" rồi các lựa chọn \"1. Ghi <số tiền> [của <bên>] vào Sổ công nợ, hạn <dd/mm/yyyy> (em đề xuất)\" (không có hạn ⇒ \"1. Ghi <số tiền> vào Sổ thu chi (em đề xuất)\"), \"2. <sổ còn lại>\", \"0. Không ghi\". Hỏi MỘT lần cho mỗi tài liệu. Người hỏi trả \"ok / ừ / được / 1\" ⇒ gọi book_record MỘT lần với đúng số tiền / hạn / bên đã nêu (sổ 'debts' khi có hạn, 'cashbook' khi không), KHÔNG mở việc nhiều bước, KHÔNG tạo file; trả \"0\" hoặc \"không\" ⇒ không ghi, không hỏi lại. Thẻ không có số tiền lẫn hạn ⇒ không hỏi.";
