/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B14 (doc 55 §6, doc 56 D145-15) — new file.
//
// The Zalo quick ask after a task with a definite result (a schedule cancelled, N files sent, a batch receipt): ONE choice line (R-ASK-SUGGEST:
// option 1 = the suggestion, "ok" = 1) + the link to the Gateway "Hướng dẫn" page. Only where CASE_FEEDBACK_ASK is on (pilot tenants, default off),
// once per person · case · day, never after an error (the caller only calls it on success). The pending answer lives 15 minutes (R-ONE-ASK); a
// reply "1 / 2 / 3 / ok" maps to a case-feedback@1 row WITHOUT a model call (`answerCaseFeedbackAsk`); anything else drops the pending ask.
// Exported for send_documents / the batch receipt (other lanes call it; this file never imports them).
// NOTE: the turn path must call `answerCaseFeedbackAsk` before the model for the "1/2/3" reply to be caught (one line in the turn loop — hand-off).
import { botTimeZone, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { getDb } from "../db/index.js";
import { hostOf } from "../server/client-ref.js";
import { todayKey } from "../shared/zone-time.js";
import { recordCaseFeedback } from "./case-feedback.js";

export const CASE_ASK_TTL_MS = 15 * 60_000;
const MAX_ENTRIES = 2000;

export type CaseAskWho = { accountId: string; tenantId: number; threadId: string; senderId: string; principal: string; role: string };
type Pending = CaseAskWho & { caseId: string; expiresAtMs: number };

const asked = new Set<string>();
const pending = new Map<string, Pending>();
const keyOf = (w: Pick<CaseAskWho, "accountId" | "threadId" | "senderId">): string => `${w.accountId}|${w.threadId}|${w.senderId}`;

function prune(now: number): void {
  for (const [k, v] of pending) if (v.expiresAtMs <= now) pending.delete(k);
  while (pending.size > MAX_ENTRIES) {
    const first = pending.keys().next().value;
    if (first === undefined) break;
    pending.delete(first);
  }
  if (asked.size > MAX_ENTRIES * 5) asked.clear();
}

/** PURE — the one-line choice card (+ guide link when the site host is known) */
export function caseAskText(guideUrl: string | null): string {
  const link = guideUrl ? ` Trả lời đầy đủ ở trang Hướng dẫn: ${guideUrl}` : " Trả lời đầy đủ ở trang Hướng dẫn trong Channel Gateway.";
  return `Việc này em làm đã ổn chưa ạ? 1 · Đủ và đúng / 2 · Thiếu / 3 · Có cái sai (nhắn "ok" = 1).${link}`;
}

/** the Gateway /guide page of the tenant's site (HashRouter route of the public Gateway page `/gateway/`), or null when the cell has no site URL */
export async function guideUrlOf(tenantId: number): Promise<string | null> {
  if (!(tenantId > 0)) return null;
  const row = await getDb().get<{ callback_url: string }>("SELECT callback_url FROM tenants WHERE key_id = ?", [tenantId]).catch(() => undefined);
  const host = hostOf(row?.callback_url);
  return host ? `https://${host}/gateway/#/guide` : null;
}

/**
 * The line to append to a successful reply, or null (flag off for this number, already asked today, no person). Registers the pending answer.
 */
export async function maybeAskCaseFeedback(who: CaseAskWho, caseId: string, now = Date.now()): Promise<string | null> {
  try {
    if (!who.accountId || !who.senderId || !who.principal) return null;
    if (!getTuningForAccount(who.accountId, "CASE_FEEDBACK_ASK")) return null;
    const day = todayKey(botTimeZone(), new Date(now));
    const k = `${who.accountId}|${who.principal}|${caseId}|${day}`;
    if (asked.has(k)) return null;
    prune(now);
    asked.add(k);
    pending.set(keyOf(who), { ...who, caseId, expiresAtMs: now + CASE_ASK_TTL_MS });
    return caseAskText(await guideUrlOf(who.tenantId));
  } catch {
    return null;
  }
}

const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const ONE = new Set(["1", "ok", "oke", "okay", "okie", "oki", "du", "du va dung", "dung roi", "on", "on roi"]);

/** PURE — "1 / ok" ⇒ up · "2" ⇒ fix (thiếu) · "3" ⇒ down (sai); anything else ⇒ null */
export function caseAnswerOf(text: string): { verdict: "up" | "fix" | "down"; reasons: string[] } | null {
  const f = fold(text ?? "");
  if (ONE.has(f)) return { verdict: "up", reasons: [] };
  if (f === "2" || f === "thieu") return { verdict: "fix", reasons: ["thieu_ket_qua"] };
  if (f === "3" || f === "sai" || f === "co cai sai") return { verdict: "down", reasons: ["sai_ket_qua"] };
  return null;
}

/** is a quick ask waiting for this person in this chat? (no side effect) */
export function hasPendingCaseAsk(w: Pick<CaseAskWho, "accountId" | "threadId" | "senderId">, now = Date.now()): boolean {
  const p = pending.get(keyOf(w));
  return !!p && p.expiresAtMs > now;
}

/**
 * The reply to a pending quick ask, answered by CODE (no model): a mapped answer ⇒ one case-feedback@1 row + a short thanks; any other message ⇒ the
 * pending ask is dropped and null is returned (the message is a new message). Expired ⇒ null.
 */
export async function answerCaseFeedbackAsk(w: Pick<CaseAskWho, "accountId" | "threadId" | "senderId">, text: string, now = Date.now()): Promise<{ reply: string; id: number } | null> {
  const k = keyOf(w);
  const p = pending.get(k);
  if (!p) return null;
  pending.delete(k);
  if (p.expiresAtMs <= now) return null;
  const a = caseAnswerOf(text);
  if (!a) return null;
  const role = p.role === "owner" ? "number_owner" : p.role === "manager" ? "admin" : p.role === "staff" ? "staff" : undefined;
  const r = await recordCaseFeedback({
    tenantId: p.tenantId,
    accountIds: [p.accountId],
    nowMs: now,
    defaultChannel: "zalo_ask",
    raw: { case: p.caseId, verdict: a.verdict, reasons: a.reasons, principal: p.principal, account_id: p.accountId, channel: "zalo_ask", run_kind: "user", ...(role ? { survey: { respondent_role: role, tested_on: { channel: "zalo_personal" } } } : {}) },
  }).catch(() => null);
  if (!r || !r.ok) return null;
  return { reply: a.verdict === "up" ? "Dạ em ghi nhận, cảm ơn ạ." : "Dạ em ghi nhận để sửa, cảm ơn ạ.", id: r.id };
}

/** test helper */
export function resetCaseAskForTest(): void {
  asked.clear();
  pending.clear();
}
