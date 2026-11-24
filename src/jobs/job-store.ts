// @axis twin-agent-axis@1 surface channel
import { createHash, randomBytes } from "node:crypto";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { canMove } from "./job-acceptance.js";
import { evidenceProblems, evidenceSchema, jobContractSchema, type Evidence, type JobContract, type JobStatus, type StepStatus } from "./job-contracts.js";
import { linkTraceSchema, parseTrace, type LinkTrace } from "./agentic-contracts.js";
import { COMPOSE_EXECUTOR, continuationSchema, gateSchema, jobContractV11Schema, reviewSchema, stepOutputSchema, type JobContractV11, type StepCheckpoint } from "./quest-contracts.js";

const log = createLogger("job-store");

/**
 * PHASE-0.117 S117-J1 / J2 (store) — the cell's Job ledger. References only (R-JOB-6 / R-JOB-7).
 *   createJob       idempotent on (tenant, idempotency_key): the same request never makes two Jobs
 *   beginAttempt    idempotency_key = job:step:attempt_no UNIQUE (R-JOB-3): a retry of the same attempt returns the existing row, never a second call
 *   nextSeq         event seq per Job (R-JOB-9)
 *   claimLease      120 s lease (50 §3.1); waiting_approval releases it
 *   recoverLeases   restart: running Jobs whose lease expired ⇒ their running step becomes `unknown` (reconcile, never re-run blindly)
 */
// [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1

export const LEASE_MS = 120_000;
const now = () => new Date().toISOString();

export type JobRow = { job_id: string; tenant_id: number; owner_user_ref: string; idempotency_key: string; status: JobStatus; event_seq: number; lease_owner: string; lease_until: string | null; failure_code: string };
export type StepRow = { job_id: string; step_id: string; position: number; executor_id: string; side_effect: string; status: StepStatus; attempts: number; evidence_json: string; preview_hash: string; approved_by: string; error_code: string; output_json?: string | null };

/** sha256(tenant|user_ref|skill@version|source_event_id) — 50 §2 */
export function jobIdempotencyKey(tenantId: number, userRef: string, skillId: string, version: number, sourceEventId: string): string {
  return createHash("sha256").update(`${tenantId}|${userRef}|${skillId}@${version}|${sourceEventId}`).digest("hex");
}

export function newJobId(): string {
  return `job_${Date.now().toString(36)}${randomBytes(6).toString("hex")}`;
}

export type CreateOutcome = { ok: true; job: JobRow; created: boolean } | { ok: false; code: "invalid_contract"; message: string };

/** R-JOB-1: the Job row exists BEFORE any network call of the Job. Steps come from the caller's plan, in order. */
// [2026-10-20 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — also job-contract@1.1.0 (a job built from a checked plan@1); 1.0.0 keeps its exact path. A compose step (model only, no tool) carries COMPOSE_EXECUTOR and is not an executor to allow.
export async function createJob(tenantId: number, raw: unknown, steps: { step_id: string; executor_id: string; side_effect: string }[]): Promise<CreateOutcome> {
  const v11 = (raw as { contract?: unknown } | null)?.contract === "job-contract@1.1.0";
  const p = v11 ? jobContractV11Schema.safeParse(raw) : jobContractSchema.safeParse(raw);
  if (!p.success) return { ok: false, code: "invalid_contract", message: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300) };
  const c: JobContract | JobContractV11 = p.data;
  for (const s of steps) {
    if (v11 && s.executor_id === COMPOSE_EXECUTOR) continue;
    if (!c.execution_policy.allowed_executors.includes(s.executor_id)) return { ok: false, code: "invalid_contract", message: `bước ${s.step_id}: executor ${s.executor_id} không có trong allowed_executors` };
  }
  const db = getDb();
  const existing = await db.get<JobRow>("SELECT * FROM assistant_jobs WHERE tenant_id = ? AND idempotency_key = ?", [tenantId, c.idempotency_key]);
  if (existing) return { ok: true, job: existing, created: false };
  const t = now();
  await db.run(
    "INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)",
    [c.job_id, tenantId, c.owner_user_ref, c.idempotency_key, c.skill.id, c.skill.version, c.skill.hash, JSON.stringify(c), t, t],
  );
  let pos = 0;
  for (const s of steps) {
    await db.run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, '[]', ?)", [c.job_id, s.step_id, pos++, s.executor_id, s.side_effect, t]);
  }
  const job = (await getJob(tenantId, c.job_id)) as JobRow;
  return { ok: true, job, created: true };
}

export async function getJob(tenantId: number, jobId: string): Promise<JobRow | null> {
  return (await getDb().get<JobRow>("SELECT * FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId])) ?? null;
}

export async function getSteps(jobId: string): Promise<StepRow[]> {
  return getDb().all<StepRow>("SELECT * FROM assistant_job_steps WHERE job_id = ? ORDER BY position", [jobId]);
}

/** R-JOB-9: the next event number of a Job (monotonic) */
export async function nextSeq(tenantId: number, jobId: string): Promise<number> {
  await getDb().run("UPDATE assistant_jobs SET event_seq = event_seq + 1, updated_at = ? WHERE tenant_id = ? AND job_id = ?", [now(), tenantId, jobId]);
  const r = await getDb().get<{ event_seq: number }>("SELECT event_seq FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  return r?.event_seq ?? 0;
}

/** guarded transition: a final Job never moves; an illegal move is refused (false) */
export async function moveJob(tenantId: number, jobId: string, to: JobStatus, failureCode = ""): Promise<boolean> {
  const j = await getJob(tenantId, jobId);
  if (!j || !canMove(j.status, to)) return false;
  const t = now();
  const final = ["completed_verified", "completed_partial", "failed", "cancelled"].includes(to);
  const release = to !== "running"; // only a running Job holds a lease
  const r = await getDb().run(
    `UPDATE assistant_jobs SET status = ?, failure_code = ?, updated_at = ?${release ? ", lease_owner = '', lease_until = NULL" : ""}${final ? ", finished_at = ?" : ""} WHERE tenant_id = ? AND job_id = ? AND status = ?`,
    [to, failureCode, t, ...(final ? [t] : []), tenantId, jobId, j.status],
  );
  return (r?.changes ?? 1) > 0;
}

/** atomic lease: only one worker runs a Job; an expired lease can be taken over */
export async function claimLease(tenantId: number, jobId: string, worker: string, nowMs = Date.now()): Promise<boolean> {
  const until = new Date(nowMs + LEASE_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const r = await getDb().run(
    "UPDATE assistant_jobs SET status = 'running', lease_owner = ?, lease_until = ?, updated_at = ? WHERE tenant_id = ? AND job_id = ? AND status IN ('queued', 'running', 'retryable_failed') AND (lease_until IS NULL OR lease_until < ? OR lease_owner = ?)",
    [worker, until, nowIso, tenantId, jobId, nowIso, worker],
  );
  return (r?.changes ?? 0) > 0;
}

/** restart recovery: running Jobs with an expired lease ⇒ their running step is `unknown` (to reconcile), the Job goes back to `queued` */
export async function recoverLeases(nowMs = Date.now()): Promise<number> {
  const nowIso = new Date(nowMs).toISOString();
  const stale = await getDb().all<{ tenant_id: number; job_id: string }>("SELECT tenant_id, job_id FROM assistant_jobs WHERE status = 'running' AND lease_until IS NOT NULL AND lease_until < ?", [nowIso]);
  for (const j of stale) {
    await getDb().run("UPDATE assistant_job_steps SET status = 'unknown', updated_at = ? WHERE job_id = ? AND status = 'running'", [nowIso, j.job_id]);
    await getDb().run("UPDATE assistant_jobs SET status = 'queued', lease_owner = '', lease_until = NULL, updated_at = ? WHERE tenant_id = ? AND job_id = ? AND status = 'running'", [nowIso, j.tenant_id, j.job_id]);
  }
  return stale.length;
}

export type AttemptOutcome = { idempotency_key: string; attempt_no: number; fresh: boolean };

/** R-JOB-3: one executor call = one attempt row; the same (job, step, attempt_no) never makes a second row */
export async function beginAttempt(jobId: string, stepId: string, attemptNo: number): Promise<AttemptOutcome> {
  const key = `${jobId}:${stepId}:${attemptNo}`;
  const had = await getDb().get<{ idempotency_key: string }>("SELECT idempotency_key FROM assistant_job_attempts WHERE idempotency_key = ?", [key]);
  if (had) return { idempotency_key: key, attempt_no: attemptNo, fresh: false };
  const t = now();
  await getDb().run("INSERT INTO assistant_job_attempts (idempotency_key, job_id, step_id, attempt_no, status, started_at) VALUES (?, ?, ?, ?, 'started', ?)", [key, jobId, stepId, attemptNo, t]);
  await getDb().run("UPDATE assistant_job_steps SET status = 'running', attempts = ?, updated_at = ? WHERE job_id = ? AND step_id = ?", [attemptNo, t, jobId, stepId]);
  return { idempotency_key: key, attempt_no: attemptNo, fresh: true };
}

export async function finishAttempt(key: string, out: { status: "ok" | "failed" | "unknown"; result_ref?: string; receipt_ref?: string; error_code?: string }): Promise<void> {
  await getDb().run("UPDATE assistant_job_attempts SET status = ?, result_ref = ?, receipt_ref = ?, error_code = ?, finished_at = ? WHERE idempotency_key = ?", [out.status, (out.result_ref ?? "").slice(0, 191), (out.receipt_ref ?? "").slice(0, 191), out.error_code ?? "", now(), key]);
}

// ── PHASE-0.127 S127-B1 / B6 (R-AGENTIC-CELL AC-10) ──────────────────────────────────────────────────────────────────
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 — link-trace@1 per attempt (migration 058) + lease heartbeat.

/** store the link-trace of ONE attempt (+ the turn the step ran in). A bad trace is refused (false) and the row is left as it was. Never throws. */
export async function setAttemptTrace(key: string, turnId: number | null, trace: unknown): Promise<boolean> {
  try {
    const p = linkTraceSchema.safeParse(trace);
    if (!p.success) return false;
    const r = await getDb().run("UPDATE assistant_job_attempts SET trace_json = ?, turn_id = ? WHERE idempotency_key = ?", [JSON.stringify(p.data), turnId && turnId > 0 ? turnId : null, key]);
    return (r?.changes ?? 1) > 0;
  } catch {
    return false;
  }
}

export type AttemptTraceRow = { step_id: string; attempt_no: number; status: string; error_code: string; started_at: string; finished_at: string | null; turn_id: number | null; trace: LinkTrace | null };

/** every attempt of a job in order (step, attempt) with its parsed trace (null = written before 058 / unreadable) */
export async function attemptTraces(jobId: string): Promise<AttemptTraceRow[]> {
  const rows = await getDb().all<{ step_id: string; attempt_no: number; status: string; error_code: string; started_at: string; finished_at: string | null; turn_id: number | null; trace_json: string | null }>(
    "SELECT step_id, attempt_no, status, error_code, started_at, finished_at, turn_id, trace_json FROM assistant_job_attempts WHERE job_id = ? ORDER BY step_id, attempt_no",
    [jobId],
  );
  return rows.map((r) => ({ step_id: r.step_id, attempt_no: Number(r.attempt_no), status: r.status, error_code: r.error_code ?? "", started_at: r.started_at, finished_at: r.finished_at ?? null, turn_id: r.turn_id == null ? null : Number(r.turn_id), trace: parseTrace(r.trace_json) }));
}

/** S127-B6: keep the lease of a running Job while a long step runs (only the worker that holds it can renew) */
export async function renewLease(tenantId: number, jobId: string, worker: string, nowMs = Date.now()): Promise<boolean> {
  const until = new Date(nowMs + LEASE_MS).toISOString();
  const r = await getDb().run("UPDATE assistant_jobs SET lease_until = ?, updated_at = ? WHERE tenant_id = ? AND job_id = ? AND lease_owner = ? AND status = 'running'", [until, new Date(nowMs).toISOString(), tenantId, jobId, worker]);
  return (r?.changes ?? 0) > 0;
}

export type StepUpdate = { ok: true } | { ok: false; code: "bad_evidence"; problems: string[] };

/** set a step's status; evidence is validated (references + hashes only, R-JOB-6) before it is stored */
export async function setStep(jobId: string, stepId: string, status: StepStatus, evidence: unknown[] = [], extra: { error_code?: string; approved_by?: string } = {}): Promise<StepUpdate> {
  const parsed: Evidence[] = [];
  const problems: string[] = [];
  for (const e of evidence) {
    const p = evidenceSchema.safeParse(e);
    if (!p.success) { problems.push(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")); continue; }
    problems.push(...evidenceProblems(p.data));
    parsed.push(p.data);
  }
  if (problems.length) return { ok: false, code: "bad_evidence", problems };
  await getDb().run("UPDATE assistant_job_steps SET status = ?, evidence_json = ?, error_code = ?, approved_by = ?, updated_at = ? WHERE job_id = ? AND step_id = ?", [status, JSON.stringify(parsed), extra.error_code ?? "", extra.approved_by ?? "", now(), jobId, stepId]);
  return { ok: true };
}

/** the evaluator's view of the steps (kinds of evidence each one carries) */
export async function stepViews(jobId: string): Promise<{ step_id: string; status: StepStatus; evidence_kinds: string[] }[]> {
  return (await getSteps(jobId)).map((s) => ({ step_id: s.step_id, status: s.status, evidence_kinds: (JSON.parse(s.evidence_json || "[]") as Evidence[]).map((e) => e.kind) }));
}

/** [2026-10-20 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 (D125-14) — the CHECKPOINT of a step: its step-output@1 (references only) + its review@1 rounds, validated before it is stored */
export async function setStepCheckpoint(jobId: string, stepId: string, c: StepCheckpoint): Promise<boolean> {
  const o = stepOutputSchema.safeParse(c.output);
  const rs = c.reviews.map((r) => reviewSchema.safeParse(r));
  if (!o.success || rs.some((r) => !r.success)) {
    // [2026-10-21 09:48 PM Johnny Chu - Chu Hoàng Anh] case 21:43: a refused checkpoint was SILENT ⇒ step 2 "thiếu kết quả bước trước" with nothing in the log. Say where.
    const issues = [...(o.success ? [] : o.error.issues), ...rs.flatMap((r) => (r.success ? [] : r.error.issues))].slice(0, 6).map((i) => `${i.path.join(".")}: ${i.code}`);
    log.warn({ jobId, stepId, issues }, "Không lưu được checkpoint của bước (sai lược đồ)");
    return false;
  }
  // [2026-10-21 10:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — the owner gate rides in the same checkpoint; a write without `gate` keeps the stored one
  let gate = c.gate;
  if (gate === undefined) {
    const cur = await getDb().get<{ output_json: string | null }>("SELECT output_json FROM assistant_job_steps WHERE job_id = ? AND step_id = ?", [jobId, stepId]);
    gate = cur ? stepCheckpointOf(cur)?.gate : undefined;
  }
  if (gate !== undefined && !gateSchema.safeParse(gate).success) return false;
  // [2026-10-23 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB2 — the continuation rides the same way as the gate: a write without it keeps the stored one
  let continuation = c.continuation;
  if (continuation === undefined) {
    const cur = await getDb().get<{ output_json: string | null }>("SELECT output_json FROM assistant_job_steps WHERE job_id = ? AND step_id = ?", [jobId, stepId]);
    continuation = cur ? stepCheckpointOf(cur)?.continuation : undefined;
  }
  if (continuation !== undefined && !continuationSchema.safeParse(continuation).success) return false;
  const body: StepCheckpoint = { output: o.data, reviews: rs.map((r) => (r as { data: StepCheckpoint["reviews"][number] }).data), ...(gate ? { gate } : {}), ...(continuation ? { continuation } : {}) };
  await getDb().run("UPDATE assistant_job_steps SET output_json = ?, updated_at = ? WHERE job_id = ? AND step_id = ?", [JSON.stringify(body), now(), jobId, stepId]);
  return true;
}

/** the stored checkpoint of a step, or null (none / unreadable) */
export function stepCheckpointOf(row: Pick<StepRow, "output_json">): StepCheckpoint | null {
  if (!row.output_json) return null;
  try {
    const j = JSON.parse(row.output_json) as { output?: unknown; reviews?: unknown; gate?: unknown; continuation?: unknown };
    const o = stepOutputSchema.safeParse(j.output);
    if (!o.success) return null;
    const reviews = (Array.isArray(j.reviews) ? j.reviews : []).map((r) => reviewSchema.safeParse(r)).filter((r) => r.success).map((r) => (r as { data: StepCheckpoint["reviews"][number] }).data);
    const g = j.gate === undefined ? null : gateSchema.safeParse(j.gate);
    const cn = j.continuation === undefined ? null : continuationSchema.safeParse(j.continuation); // S127-FB2
    return { output: o.data, reviews, ...(g?.success ? { gate: g.data } : {}), ...(cn?.success ? { continuation: cn.data } : {}) };
  } catch {
    return null;
  }
}
