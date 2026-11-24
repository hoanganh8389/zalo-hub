// @axis twin-agent-axis@1 surface channel
import type { JobContract, JobStatus, StepStatus } from "./job-contracts.js";

/**
 * PHASE-0.117 S117-J2 (pure part) — R-JOB-5: a Job is `completed_verified` ONLY when every acceptance line has its step verified AND carrying
 * evidence of the needed kind. The model never declares a Job done; this table does. Truth table (first match wins):
 *
 *   any step running / pending / unknown                  ⇒ running        (not final; `unknown` must be reconciled first)
 *   any step waiting_approval                             ⇒ waiting_approval
 *   any step blocked_permission (nothing waits / runs)    ⇒ blocked_permission
 *   any step retryable_failed                             ⇒ retryable_failed
 *   every acceptance line met                             ⇒ completed_verified
 *   some real side effect happened (a verified or a submitted-but-unverified step), acceptance not met ⇒ completed_partial
 *   otherwise                                             ⇒ failed
 */
// [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J2

export type StepView = { step_id: string; status: StepStatus; evidence_kinds: readonly string[] };
export type Verdict = { status: JobStatus; unmet: { step: string; need: string; why: "step_not_verified" | "evidence_missing" }[] };

export function evaluateJob(acceptance: JobContract["acceptance"], steps: readonly StepView[]): Verdict {
  const has = (s: StepStatus) => steps.some((x) => x.status === s);
  const unmet: Verdict["unmet"] = [];
  for (const a of acceptance) {
    const st = steps.find((x) => x.step_id === a.step);
    if (!st || st.status !== "completed_verified") unmet.push({ step: a.step, need: a.need, why: "step_not_verified" });
    else if (!st.evidence_kinds.includes(a.need)) unmet.push({ step: a.step, need: a.need, why: "evidence_missing" });
  }
  if (has("running") || has("pending") || has("unknown")) return { status: "running", unmet };
  if (has("waiting_approval")) return { status: "waiting_approval", unmet };
  if (has("blocked_permission")) return { status: "blocked_permission", unmet };
  if (has("retryable_failed")) return { status: "retryable_failed", unmet };
  if (unmet.length === 0 && acceptance.length > 0) return { status: "completed_verified", unmet };
  if (has("completed_verified") || has("submitted_unverified")) return { status: "completed_partial", unmet };
  return { status: "failed", unmet };
}

/** Allowed Job transitions (50 §3.1). A final status never moves. */
const NEXT: Record<JobStatus, readonly JobStatus[]> = {
  queued: ["running", "cancelled"],
  running: ["waiting_approval", "blocked_permission", "retryable_failed", "completed_verified", "completed_partial", "failed", "cancelled", "queued"],
  waiting_approval: ["queued", "running", "completed_partial", "cancelled", "failed"],
  blocked_permission: ["queued", "cancelled", "completed_partial", "failed"],
  retryable_failed: ["queued", "running", "failed", "cancelled", "completed_partial"],
  completed_verified: [],
  completed_partial: [],
  failed: [],
  cancelled: [],
};

export function canMove(from: JobStatus, to: JobStatus): boolean {
  return NEXT[from].includes(to);
}
