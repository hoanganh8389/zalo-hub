// @axis twin-agent-axis@1 seam SEAM-3
import { getDb } from "../db/index.js";
import type { JobEvent, JobEventGate } from "../hub-sink/events.js";
import { drainOutbox, hubSinkEnabled } from "../hub-sink/hub-sink.js";
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { createLogger } from "../shared/logger.js";
import type { JobResult } from "./job-contracts.js";
import type { QuestView } from "./quest-contracts.js";

const log = createLogger("job-events");

/**
 * PHASE-0.117 S117-J3 — a Job tells the site what happened, one `job-event@1` per seq, through the SAME outbox → Hub → site road as
 * `cell-output-ready@1` (48 h retry, 4xx dead-letter, the outbox dedupes on idempotency_key). The Hub routes by the Zalo number the
 * Job came from; a Job with no number (web) is not sent yet — the site reads it back with `GET /wp/jobs/:id`.
 * Never throws: an event that cannot be queued never breaks the Job.
 */
// [2026-10-17 02:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3

export function jobEventKey(tenantId: number, jobId: string, seq: number): string {
  return `job:${tenantId}:${jobId}:${seq}`;
}

export function buildJobEvent(tenantId: number, j: { job_id: string; owner_user_ref: string; account_id: string; status: string; failure_code?: string; skill_id?: string }, seq: number, kind: JobEvent["kind"], extra: { step_id?: string; result?: JobResult; draft_id?: string; quest?: QuestView; gate?: JobEventGate } = {}): JobEvent {
  return {
    event: "job_event",
    contract: extra.gate ? "job-event@1.2.0" : extra.quest ? "job-event@1.1.0" : "job-event@1.0.0", // [2026-10-20 02:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 · [2026-10-21 11:00 AM] Q1.7 gate ⇒ 1.2.0
    idempotency_key: jobEventKey(tenantId, j.job_id, seq),
    trace_id: j.job_id,
    account_id: j.account_id,
    role: "owner",
    owner_user_ref: j.owner_user_ref,
    job_id: j.job_id,
    seq,
    kind,
    status: j.status,
    ...(extra.step_id ? { step_id: extra.step_id } : {}),
    ...(j.failure_code && /^[a-z0-9_]{1,40}$/.test(j.failure_code) ? { failure_code: j.failure_code } : {}), // [2026-10-17 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J5
    ...(j.skill_id && /^[a-z]{2,20}\.[a-z]{2,20}$/.test(j.skill_id) ? { skill: j.skill_id } : {}), // [2026-10-17 05:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J6
    ...(kind === "approval_requested" && extra.draft_id && /^act_[A-Za-z0-9_-]{8,40}$/.test(extra.draft_id) ? { draft_id: extra.draft_id } : {}), // [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2h
    ...(extra.result ? { result: extra.result } : {}),
    ...(extra.quest ? { quest: extra.quest } : {}),
    ...(extra.gate ? { gate: extra.gate } : {}),
  };
}

/** queue one event; false when there is no Hub / no number to route by (not an error) */
export async function emitJobEvent(tenantId: number, jobId: string, seq: number, kind: JobEvent["kind"], extra: { step_id?: string; result?: JobResult; draft_id?: string; quest?: QuestView; gate?: JobEventGate } = {}): Promise<boolean> {
  if (!hubSinkEnabled() || tenantId <= 0) return false;
  try {
    const row = await getDb().get<{ owner_user_ref: string; status: string; contract_json: string; failure_code: string; skill_id: string }>("SELECT owner_user_ref, status, contract_json, failure_code, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
    if (!row) return false;
    const accountId = String((JSON.parse(row.contract_json) as { origin?: { account_id?: string } }).origin?.account_id ?? "");
    if (!/^\d{1,20}$/.test(accountId)) return false; // the Hub routes by the number's bridge id
    const ev = buildJobEvent(tenantId, { job_id: jobId, owner_user_ref: row.owner_user_ref, account_id: accountId, status: row.status, failure_code: row.failure_code, skill_id: row.skill_id }, seq, kind, extra);
    const id = await enqueueOutboxOnce(tenantId, accountId, ev);
    if (id !== null) void drainOutbox();
    return id !== null;
  } catch (err) {
    log.error({ tenantId, jobId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được job-event vào outbox");
    return false;
  }
}
