/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9/B10 (doc 20 §5 H9, doc 90 §4, D145-09/10, Q145-2/4) — new file.
//
// The safety layer of `schedule_task` cancel / update / pause / resume, PURE except the in-process token map:
//   - who calls (role from the authenticated axis + the account's owner UID — never from the message text);
//   - who may change a job: its creator ∨ the number owner ∨ a manager (WP cap `manage_options` projected by the site);
//   - where a job comes from (cell · site · outreach · meeting) — site rows are locked (edit in the web Lịch tab), outreach sends read-only;
//   - resolving what the person named: full 12-hex id, a unique ≥ 6-char prefix (D145-09), or a name / "HH:mm" match (≥ 2 ⇒ ambiguous, never the first one);
//   - the one-time confirm token of turn 1 (R-ONE-ASK: 15 minutes, bound to number · chat · person · action · job · arguments).
import { createHash, randomBytes } from "node:crypto";
import { getDateTimeParts } from "../../shared/current-datetime.js";
import type { ScheduledJob } from "../../scheduler/scheduled-job-store.js";
import { isOwnerSender } from "../owner-sender.js";
import { isAgentRole } from "../turn-role.js";
import type { ToolContext } from "./tool-catalog-types.js";

/** `created_by` prefix of a job made by an outreach draft (same value as `OUTREACH_JOB_CREATOR` in outreach-dispatch.ts — not imported: that module pulls zca-js) */
export const OUTREACH_CREATOR_PREFIX = "outreach:";
/** WP caps that make a staff principal a manager of the number's schedules (same meaning as the site `can_manage()` of class-zalo-schedule-rest.php) */
export const MANAGE_CAPS: readonly string[] = ["manage_options"];
export const CONFIRM_TTL_MS = 15 * 60_000;
export const MIN_ID_PREFIX = 6;

export type ScheduleSource = "cell" | "site" | "outreach" | "meeting";
export type CallerRole = "owner" | "manager" | "staff" | "customer";
export type ScheduleCaller = { senderId: string; role: CallerRole; isOwner: boolean; isManager: boolean; principal: string };

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/** the caller of this turn, from server facts only */
export function callerOf(ctx: Pick<ToolContext, "account" | "message" | "axis">): ScheduleCaller {
  const senderId = ctx.message.senderId ?? "";
  const isOwner = isOwnerSender(ctx.account.ownerUserId, senderId);
  const axis = ctx.axis;
  const isManager = !isOwner && !!axis && isAgentRole(axis.role) && (axis.caps ?? []).some((c) => MANAGE_CAPS.includes(c));
  const role: CallerRole = isOwner ? "owner" : isManager ? "manager" : axis && isAgentRole(axis.role) ? "staff" : "customer";
  const principal = axis?.userHash ? `u:${axis.userHash.slice(0, 8)}` : `z:${sha(`${ctx.account.id}|${senderId}`).slice(0, 8)}`;
  return { senderId, role, isOwner, isManager, principal };
}

const MEETING_SUFFIX_RE = /\s#[0-9a-z]{1,8}$/;
export function sourceOf(job: Pick<ScheduledJob, "origin" | "createdBy" | "name" | "kind">): ScheduleSource {
  if (job.origin === "site") return "site";
  if (job.createdBy.startsWith(OUTREACH_CREATOR_PREFIX)) return "outreach";
  if (job.kind === "message" && MEETING_SUFFIX_RE.test(job.name) && /họp/i.test(job.name)) return "meeting";
  return "cell";
}

/** creator ∨ number owner ∨ manager (Q145-2) */
export function mayChange(job: Pick<ScheduledJob, "createdBy">, caller: ScheduleCaller): boolean {
  return caller.isOwner || caller.isManager || (caller.senderId !== "" && job.createdBy === caller.senderId);
}

/** what blocks a change even for a permitted caller: site rows (web Lịch tab) and outreach sends (Q145-4 read-only) */
export function lockOf(job: Pick<ScheduledJob, "origin" | "createdBy" | "name" | "kind">): "site" | "outreach" | null {
  const s = sourceOf(job);
  return s === "site" ? "site" : s === "outreach" ? "outreach" : null;
}

const fold = (s: string): string =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9: ]+/g, " ").replace(/\s+/g, " ").trim();

/** "10h" / "10:00" / "10g30" ⇒ "10:00" / "10:30"; null when the text is not just a time */
export function timeOfQuery(q: string): string | null {
  const m = /^(\d{1,2})\s*(?:h|g|:|giờ)\s*(\d{2})?$/i.exec(q.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = m[2] ? Number(m[2]) : 0;
  return h < 24 && mi < 60 ? `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}` : null;
}

export type Resolved = { kind: "one"; job: ScheduledJob } | { kind: "ambiguous"; candidates: ScheduledJob[] } | { kind: "none" };

/**
 * PURE — the job the person named among `jobs` (already scoped: this chat ∪ the caller's own). Order: exact id ⇒ unique hex prefix (≥ 6) ⇒
 * name contains / "HH:mm" of the next run. Two or more matches ⇒ ambiguous (the caller lists them; never acts on the first one).
 */
export function resolveJob(jobs: readonly ScheduledJob[], query: string, timeZone: string): Resolved {
  const q = (query ?? "").trim();
  if (!q) return { kind: "none" };
  const exact = jobs.find((j) => j.id === q);
  if (exact) return { kind: "one", job: exact };
  const lower = q.toLowerCase();
  if (/^[0-9a-f]+$/.test(lower)) {
    if (lower.length < MIN_ID_PREFIX) return { kind: "none" };
    const hits = jobs.filter((j) => j.id.startsWith(lower));
    return hits.length === 1 ? { kind: "one", job: hits[0]! } : hits.length > 1 ? { kind: "ambiguous", candidates: hits } : { kind: "none" };
  }
  const t = timeOfQuery(q);
  const fq = fold(q);
  const hits = jobs.filter((j) => {
    if (t) return j.nextRunAt !== null && getDateTimeParts(timeZone, new Date(j.nextRunAt)).time === t;
    return fq.length >= 2 && fold(j.name).includes(fq);
  });
  return hits.length === 1 ? { kind: "one", job: hits[0]! } : hits.length > 1 ? { kind: "ambiguous", candidates: hits } : { kind: "none" };
}

/* ───────── confirm token (turn 1 ⇒ turn 2) ───────── */

export type ConfirmAction = "cancel" | "update";
export type ConfirmRecord = { accountId: string; threadId: string; senderId: string; action: ConfirmAction; jobIds: string[]; args: Record<string, unknown>; expiresAtMs: number };

const tokens = new Map<string, ConfirmRecord>();
const MAX_TOKENS = 500;

/** a new token for turn 1; one pending per (number, chat, person): the new one replaces the old (R-ONE-ASK) */
export function issueConfirmToken(rec: Omit<ConfirmRecord, "expiresAtMs">, now = Date.now()): string {
  for (const [k, v] of tokens) if (v.expiresAtMs <= now || (v.accountId === rec.accountId && v.threadId === rec.threadId && v.senderId === rec.senderId)) tokens.delete(k);
  while (tokens.size >= MAX_TOKENS) {
    const first = tokens.keys().next().value;
    if (first === undefined) break;
    tokens.delete(first);
  }
  const token = `sch-${randomBytes(5).toString("hex")}`;
  tokens.set(token, { ...rec, expiresAtMs: now + CONFIRM_TTL_MS });
  return token;
}

/** turn 2: the record when the token is live AND bound to this number · chat · person · action (one-time: removed on read); null otherwise */
export function takeConfirmToken(token: string | undefined, who: { accountId: string; threadId: string; senderId: string; action: ConfirmAction }, now = Date.now()): ConfirmRecord | null {
  if (!token) return null;
  const r = tokens.get(token);
  if (!r) return null;
  if (r.expiresAtMs <= now) {
    tokens.delete(token);
    return null;
  }
  if (r.accountId !== who.accountId || r.threadId !== who.threadId || r.senderId !== who.senderId || r.action !== who.action) return null;
  tokens.delete(token);
  return r;
}

/** test helper */
export function clearConfirmTokens(): void {
  tokens.clear();
}
