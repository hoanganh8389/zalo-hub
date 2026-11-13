/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B4 (TC-7, lời chủ (3): "20 tin chỉ là chào hỏi nhưng Job chạy nhiều ngày ⇒ cell vẫn phải biết") — the open
// jobs of a principal on ONE number, read from the cell's Job Ledger (assistant_jobs), never guessed from the last 20 messages: tenant + owner_user_ref + open status,
// filtered by the contract's origin account (NOT by thread — a job of several days may have been opened in another chat of the same number). A DB error ⇒ complete=false.
import { createHash } from "node:crypto";
import { getDb } from "../../db/index.js";
import { TURN_CONTEXT_OPEN_STATUSES, type TcExpiredAsk, type TcJob } from "./types.js";

export type ActiveJobsQuery = {
  tenantId: number;
  /** owner_user_ref of the jobs = the principal's user_hash */
  userRef: string;
  accountId: string;
  limit: number;
  /** the person's doc_index@3 job rows (JB- header ref + goal) — the JB- code when the goal matches; absent ⇒ journal_ref null */
  packJobs?: readonly { ref: string; goal: string }[];
  now?: Date;
  /** R-ONE-ASK revive window (hours, default 24) */
  reviveWindowH?: number;
};
export type ActiveJobsRead = { jobs: TcJob[]; hasMore: boolean; complete: boolean; lastCheckedAt: string; error?: string; expired?: TcExpiredAsk[] };

type JobRow = { job_id: string; status: string; contract_json: string; updated_at: string; lease_until?: string | null };
type StepRow = { job_id: string; step_id: string; status: string; output_json?: string | null };

const hash8 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 8);
const fold = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/** THUẦN: account / thread / goal out of a job contract (quest v1.1 and older contracts alike); unreadable ⇒ null */
export function jobFacts(contractJson: string): { accountId: string; threadId: string; goal: string } | null {
  try {
    const c = JSON.parse(contractJson) as { origin?: { account_id?: unknown }; inputs?: { thread_id?: unknown; account_id?: unknown; plan?: { goal?: unknown }; goal?: unknown }; skill?: { id?: unknown } };
    const accountId = String(c.origin?.account_id ?? c.inputs?.account_id ?? "");
    const goal = String(c.inputs?.plan?.goal ?? c.inputs?.goal ?? c.skill?.id ?? "").slice(0, 160);
    return { accountId, threadId: String(c.inputs?.thread_id ?? ""), goal };
  } catch {
    return null;
  }
}

/** THUẦN: what the job waits for next — an open owner question (`awaiting_owner:<ask_id>`) wins, else the first unfinished step (`<step>:<status>`) */
export function nextActionOf(steps: readonly StepRow[]): string | null {
  for (const s of steps) {
    if (s.status !== "waiting_approval" || !s.output_json) continue;
    try {
      const g = (JSON.parse(s.output_json) as { gate?: { ask_id?: unknown; resolved?: unknown } }).gate;
      if (g && !g.resolved) return `awaiting_owner:${String(g.ask_id ?? s.step_id).slice(0, 40)}`;
    } catch {
      /* unreadable checkpoint: fall through */
    }
  }
  const open = steps.find((s) => !["completed_verified", "submitted_unverified", "skipped"].includes(s.status));
  return open ? `${open.step_id}:${open.status}` : null;
}

/** THUẦN: the owner paused this job (contract inputs.control.paused — the same field quest-runner controlOf reads) */
export function pausedOf(contractJson: string): boolean {
  try {
    return (JSON.parse(contractJson) as { inputs?: { control?: { paused?: unknown } } }).inputs?.control?.paused === true;
  } catch {
    return false;
  }
}

// [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
/** THUẦN: the open (unresolved) owner gate of a job's steps — its id, kind ("start" · "approve" · "continue" …) and deadline */
export function openGateOf(steps: readonly StepRow[]): { ask_id: string; kind: string; expires_at: string } | null {
  for (const s of steps) {
    if (s.status !== "waiting_approval" || !s.output_json) continue;
    try {
      const g = (JSON.parse(s.output_json) as { gate?: { ask_id?: unknown; kind?: unknown; expires_at?: unknown; resolved?: unknown } }).gate;
      if (g && !g.resolved) return { ask_id: String(g.ask_id ?? s.step_id).slice(0, 40), kind: String(g.kind ?? ""), expires_at: String(g.expires_at ?? "") };
    } catch {
      /* unreadable checkpoint */
    }
  }
  return null;
}

type ExpiredRow = { job_id: string; contract_json: string; finished_at: string | null; updated_at: string };
/** R-ONE-ASK: jobs of this principal + number stopped because the "start" card expired (cancelled · confirm_expired) within the window, newest first, ≤ 5. Never throws. */
export async function listExpiredAsks(q: Pick<ActiveJobsQuery, "tenantId" | "userRef" | "accountId" | "packJobs" | "now" | "reviveWindowH">): Promise<TcExpiredAsk[]> {
  if (q.tenantId <= 0 || !q.userRef) return [];
  const since = new Date((q.now ?? new Date()).getTime() - Math.max(1, Math.min(72, q.reviveWindowH ?? 24)) * 3_600_000).toISOString();
  try {
    const rows = await getDb().all<ExpiredRow>(
      "SELECT job_id, contract_json, finished_at, updated_at FROM assistant_jobs WHERE tenant_id = ? AND owner_user_ref = ? AND status = 'cancelled' AND failure_code = 'confirm_expired' AND COALESCE(finished_at, updated_at) >= ? ORDER BY COALESCE(finished_at, updated_at) DESC LIMIT 20",
      [q.tenantId, q.userRef, since],
    );
    const out: TcExpiredAsk[] = [];
    for (const r of rows) {
      const f = jobFacts(r.contract_json);
      if (!f || f.accountId !== q.accountId) continue;
      out.push({ id: r.job_id, journal_ref: jbRefOf(f.goal, q.packJobs), title: f.goal, expired_at: String(r.finished_at ?? r.updated_at ?? ""), revivable: true });
      if (out.length >= 5) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** THUẦN: the JB- header of a job — the pack job row whose goal is this job's goal (exact, case / spaces aside) */
export function jbRefOf(goal: string, packJobs: readonly { ref: string; goal: string }[] | undefined): string | null {
  if (!goal || !packJobs?.length) return null;
  const want = fold(goal);
  const hit = packJobs.find((j) => /^JB-\d{1,12}$/.test(j.ref) && fold(j.goal) === want);
  return hit ? hit.ref : null;
}

/**
 * The open jobs of `userRef` on `accountId` (newest update first), ≤ limit, has_more when there are more. Never throws:
 * a DB error ⇒ `{ jobs: [], complete: false }` — the turn says "chưa kiểm được việc", never "không có việc".
 */
export async function listActiveJobs(q: ActiveJobsQuery): Promise<ActiveJobsRead> {
  const lastCheckedAt = (q.now ?? new Date()).toISOString();
  const limit = Math.max(1, Math.min(50, Math.trunc(q.limit)));
  if (q.tenantId <= 0 || !q.userRef) return { jobs: [], hasMore: false, complete: true, lastCheckedAt };
  try {
    const marks = TURN_CONTEXT_OPEN_STATUSES.map(() => "?").join(", ");
    // the contract carries the origin account: fetch a few more rows than the limit, filter in code, keep limit + 1 to know has_more
    const rows = await getDb().all<JobRow>(
      `SELECT job_id, status, contract_json, updated_at, lease_until FROM assistant_jobs WHERE tenant_id = ? AND owner_user_ref = ? AND status IN (${marks}) ORDER BY updated_at DESC LIMIT ?`,
      [q.tenantId, q.userRef, ...TURN_CONTEXT_OPEN_STATUSES, Math.min(200, (limit + 1) * 4)],
    );
    const mine: (JobRow & { facts: NonNullable<ReturnType<typeof jobFacts>> })[] = [];
    for (const r of rows) {
      const facts = jobFacts(r.contract_json);
      if (facts && facts.accountId === q.accountId) mine.push({ ...r, facts });
      if (mine.length > limit) break;
    }
    const hasMore = mine.length > limit;
    const page = mine.slice(0, limit);
    const steps = new Map<string, StepRow[]>();
    if (page.length) {
      const ids = page.map((r) => r.job_id);
      const stepRows = await getDb().all<StepRow>(
        `SELECT job_id, step_id, status, CASE WHEN status = 'waiting_approval' THEN output_json ELSE NULL END AS output_json FROM assistant_job_steps WHERE job_id IN (${ids.map(() => "?").join(", ")}) ORDER BY job_id, position`,
        ids,
      );
      for (const s of stepRows) steps.set(s.job_id, [...(steps.get(s.job_id) ?? []), s]);
    }
    // [2026-10-24 09:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B4b (phối hợp PHASE-0.130 W6-1, ca 2026-10-23 22:31 số 100006) — the ONE liveness rule of quest-inbox (jobLiveness), fed from what this read already has: the open gate = next_action
    // awaiting_owner:… (step checkpoints), paused = contract inputs.control.paused. Dynamic import: quest-inbox pulls the runner chain, which must not load with turn-context.
    const { jobLiveness, questLiveMin } = await import("../../jobs/quest-inbox.js");
    const liveMin = questLiveMin(q.accountId); // [2026-10-24 09:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B10/B4b (TC-13/TC-14, D132-13/14) — per-number QUEST_LIVE_MIN
    const nowMs = (q.now ?? new Date()).getTime();
    const jobs: TcJob[] = page.map((r) => {
      const next_action = nextActionOf(steps.get(r.job_id) ?? []);
      const lv = jobLiveness({ status: r.status, updated_at: String(r.updated_at ?? ""), lease_until: r.lease_until ?? null }, nowMs, { openGate: next_action?.startsWith("awaiting_owner:") ?? false, paused: pausedOf(r.contract_json), liveMin });
      const gate = openGateOf(steps.get(r.job_id) ?? []);
      return {
      id: r.job_id,
      journal_ref: jbRefOf(r.facts.goal, q.packJobs),
      status: r.status,
      updated_at: String(r.updated_at ?? ""),
      title: r.facts.goal,
      next_action,
      ...(r.facts.threadId ? { thread_ref: `th-${hash8(`${q.accountId}:${r.facts.threadId}`)}` } : {}),
      ...(lv.live ? { live: true } : { live: false, stale_why: lv.why, idle_min: lv.idle_min }),
      ...(gate ? { ask_id: gate.ask_id, ask_kind: gate.kind, ...(gate.expires_at ? { ask_expires_at: gate.expires_at } : {}) } : {}),
      };
    });
    const expired = await listExpiredAsks(q);
    return { jobs, hasMore, complete: true, lastCheckedAt, expired };
  } catch (err) {
    return { jobs: [], hasMore: false, complete: false, lastCheckedAt, error: err instanceof Error ? err.message.slice(0, 80) : "db_error" };
  }
}
