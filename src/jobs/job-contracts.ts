// @axis twin-agent-axis@1 surface channel
import { z } from "zod";

/**
 * PHASE-0.117 S117-J0 — `job-contract@1` (the cell creates it with `job.requested`) and `job-result@1` (sent with `job.completed`).
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../50-JOB-LEDGER-EVIDENCE.md §2 / §4.
 * Evidence is a REFERENCE + HASH only (R-JOB-6): no mail body, no whole sheet, no raw e-mail / phone, no token — `evidenceProblems` enforces it.
 */
// [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J0

export const JOB_CONTRACT = "job-contract@1.0.0";
export const JOB_RESULT_CONTRACT = "job-result@1.0.0";

export const JOB_STATUSES = ["queued", "running", "waiting_approval", "blocked_permission", "retryable_failed", "completed_verified", "completed_partial", "failed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_FINAL: readonly JobStatus[] = ["completed_verified", "completed_partial", "failed", "cancelled"];

/** `unknown` = the cell restarted while the step was running (lease expired): reconcile, never re-run blindly (50 §3.1) */
export const STEP_STATUSES = ["pending", "running", "waiting_approval", "completed_verified", "submitted_unverified", "skipped", "blocked_permission", "retryable_failed", "failed", "unknown"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

const ref64 = z.string().regex(/^[0-9a-f]{64}$/);
const stepId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const executorId = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}$/);

export const jobContractSchema = z
  .object({
    contract: z.literal(JOB_CONTRACT),
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    idempotency_key: z.string().regex(/^[0-9a-f]{64}$/),
    tenant_ref: z.string().max(40),
    owner_user_ref: ref64,
    actor: z.object({ type: z.enum(["user", "system"]), ref: z.string().max(64) }),
    origin: z.object({ surface: z.enum(["zalo_1_1", "web_editor", "schedule", "chat"]), account_id: z.string().max(64).default(""), turn_id: z.string().max(120).default("") }),
    skill: z.object({ id: z.string().min(1).max(80), version: z.number().int().min(0), hash: z.string().max(80) }),
    inputs: z.record(z.string().max(40), z.unknown()).default({}),
    execution_policy: z.object({
      allowed_executors: z.array(executorId).min(1).max(40),
      approvals: z.array(stepId).max(20).default([]),
      deadline_s: z.number().int().min(10).max(86_400).default(900),
    }),
    /** pure evaluation — the model never declares a job done (50 §2) */
    acceptance: z.array(z.object({ step: stepId, need: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/) })).max(20),
  })
  .strict();
export type JobContract = z.infer<typeof jobContractSchema>;

export const evidenceSchema = z
  .object({
    id: z.string().regex(/^evi_[0-9A-Za-z_]{1,40}$/),
    kind: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
    ref: z.string().min(1).max(300),
    record_ids: z.array(z.string().max(80)).max(200).optional(),
    hash: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
    method: z.enum(["read_back", "provider_ack", "provider_lookup", "computed"]).optional(),
    verified_at: z.string().max(32).optional(),
  })
  .strict();
export type Evidence = z.infer<typeof evidenceSchema>;

export const jobResultSchema = z
  .object({
    contract: z.literal(JOB_RESULT_CONTRACT),
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    status: z.enum(JOB_STATUSES),
    skill: z.object({ id: z.string().max(80), version: z.number().int().min(0) }),
    steps: z.array(z.object({ step_id: stepId, executor: executorId, status: z.enum(STEP_STATUSES), attempts: z.number().int().min(0), evidence: z.array(z.string()).default([]), approved_by: ref64.optional() })).max(40),
    evidence: z.array(evidenceSchema).max(100),
    artifacts: z.array(z.object({ id: z.string().max(80), kind: z.string().max(40), ref: z.string().max(300) })).max(20).default([]),
    ledger: z.object({ rows: z.number().int().min(0), llm_rows: z.number().int().min(0) }),
    outcome: z.object({ job_points_key: z.string().max(40), points: z.number().int().min(0), rev: z.string().max(40) }).nullable(),
    started_at: z.string().max(32),
    completed_at: z.string().max(32).nullable(),
  })
  .strict();
export type JobResult = z.infer<typeof jobResultSchema>;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
/** a reference with a known typed prefix and id characters only (PHASE-0.125) */
export const TYPED_ID_RE = /^(?:fb_post|journal|fv|apv|media|tool|sources|rvw|receipt|out):[A-Za-z0-9_.:-]{1,120}$/;
const TOKEN_RE = /\b(?:EAA[A-Za-z0-9]{20,}|ya29\.[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20,}|Bearer\s+\S{16,})/;

/** R-JOB-6: what is wrong with a piece of evidence ("" = fine). The ref is an id, never content. */
export function evidenceProblems(e: Evidence): string[] {
  const out: string[] = [];
  for (const [field, v] of [["ref", e.ref], ...(e.record_ids ?? []).map((r) => ["record_ids", r] as const)] as const) {
    if (EMAIL_RE.test(v)) out.push(`${field}: chứa email thô`);
    // [2026-10-20 01:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — a TYPED id (fb_post:<page>_<post>, journal:<id>, fv:…) is a number by nature: a 10-digit run in a Facebook post id is not a phone
    if (PHONE_RE.test(v) && !TYPED_ID_RE.test(v)) out.push(`${field}: chứa số điện thoại thô`);
    if (TOKEN_RE.test(v)) out.push(`${field}: chứa token`);
  }
  if (/\s{2,}|\n/.test(e.ref) || e.ref.split(/\s+/).length > 6) out.push("ref: trông như nội dung, không phải tham chiếu");
  return out;
}
