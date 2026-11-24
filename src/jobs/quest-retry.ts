/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — new file. "Chạy lại từ bước…" for a FINISHED background job (case job_mvjp…a9: budget_exceeded
// at step 2, the owner never got the Word file).
//
// A final job status never moves (job-acceptance NEXT, 50 §3.1), so a retry is a NEW job with the same contract: the steps that were accepted before the chosen
// step are copied as they are (status + checkpoint + evidence — no model call, no token, files keep their family); the chosen step and every step that uses
// it run again. The new job carries `control.retry_of` (the old job) and may carry its own `control.budget`. Same owner, same chat (the contract's origin).
// Write / send / money steps are never copied as "to redo" blindly: a copied R2 step stays done (GE-5); one that was NOT done runs through its approval again.

import { getDb } from "../db/index.js";
import { createJob, getJob, getSteps, jobIdempotencyKey, newJobId } from "./job-store.js";
import { loadQuest, runQuestJob, type QuestDeps } from "./quest-runner.js";

export const RETRY_FROM_STATUSES = ["completed_partial", "failed", "cancelled"] as const;
export type RetryResult = { ok: true; job_id: string; kept: string[]; rerun: string[] } | { ok: false; code: string; message: string };

/** pure: which steps of the plan run again — the chosen one (default: the first step not accepted) and every step that uses it, directly or not */
export function stepsToRerun(plan: { steps: readonly { id: string; depends_on: readonly string[] }[] }, accepted: ReadonlySet<string>, fromStep: string | null): string[] {
  const start = fromStep ?? plan.steps.find((s) => !accepted.has(s.id))?.id ?? null;
  if (!start || !plan.steps.some((s) => s.id === start)) return plan.steps.filter((s) => !accepted.has(s.id)).map((s) => s.id);
  const hit = new Set([start]);
  for (const s of plan.steps) if (s.depends_on.some((d) => hit.has(d))) hit.add(s.id);
  for (const s of plan.steps) if (!accepted.has(s.id)) hit.add(s.id); // a step that never passed always runs
  return plan.steps.filter((s) => hit.has(s.id)).map((s) => s.id);
}

export async function retryQuestJob(tenantId: number, oldJobId: string, o: { fromStep?: string | null; budget?: number | null; notify?: boolean }, deps: QuestDeps): Promise<RetryResult> {
  const old = await getJob(tenantId, oldJobId);
  if (!old) return { ok: false, code: "job_not_found", message: "Không có việc này." };
  if (!(RETRY_FROM_STATUSES as readonly string[]).includes(old.status)) return { ok: false, code: "job_not_finished", message: "Việc đang chạy hoặc đã xong trọn — không cần chạy lại." };
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, oldJobId]);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (!raw || !q) return { ok: false, code: "contract_unreadable", message: "Không đọc được hợp đồng của việc cũ." };
  if (o.fromStep && !q.plan.steps.some((s) => s.id === o.fromStep)) return { ok: false, code: "step_unknown", message: "Không có bước này." };

  const oldRows = await getSteps(oldJobId);
  const accepted = new Set(oldRows.filter((r) => r.status === "completed_verified" || (r.status === "skipped" && r.error_code === "owner_skip")).map((r) => r.step_id));
  const rerun = new Set(stepsToRerun(q.plan, accepted, o.fromStep ?? null));
  const kept = q.plan.steps.filter((s) => accepted.has(s.id) && !rerun.has(s.id)).map((s) => s.id);

  const jobId = newJobId();
  const c = JSON.parse(raw.contract_json) as Record<string, unknown> & { inputs?: Record<string, unknown> };
  c.job_id = jobId;
  c.idempotency_key = jobIdempotencyKey(tenantId, old.owner_user_ref, "plan", 0, `retry:${oldJobId}:${jobId}`);
  const budget = o.budget && o.budget >= 50_000 && o.budget <= 5_000_000 ? Math.round(o.budget) : undefined;
  c.inputs = { ...(c.inputs ?? {}), control: { retry_of: oldJobId, ...(budget ? { budget } : {}) }, notes: [] };
  const made = await createJob(tenantId, c, oldRows.map((r) => ({ step_id: r.step_id, executor_id: r.executor_id, side_effect: r.side_effect })));
  if (!made.ok) return { ok: false, code: made.code, message: made.message };

  // the kept steps: copied as they are (status, attempts, evidence, checkpoint) — nothing is re-run, nothing is re-paid
  for (const id of kept) {
    const r = oldRows.find((x) => x.step_id === id)!;
    await getDb().run("UPDATE assistant_job_steps SET status = ?, attempts = ?, evidence_json = ?, output_json = ?, updated_at = ? WHERE job_id = ? AND step_id = ?", [r.status, r.attempts, r.evidence_json, r.output_json ?? null, new Date(deps.now()).toISOString(), jobId, id]);
  }
  if (o.notify !== false) {
    const which = [...rerun].map((id) => q.plan.steps.find((s) => s.id === id)?.n).filter(Boolean).join(", ");
    await deps.send(q.seed, `↻ Dạ em làm tiếp việc «${q.plan.goal.slice(0, 90)}» từ bước ${which}${kept.length ? ` — giữ nguyên ${kept.length} bước đã xong` : ""}. Em báo từng bước trong chat này.`).catch(() => false);
    await deps.sendLink(q.seed, jobId).catch(() => false);
  }
  void runQuestJob(tenantId, jobId, deps);
  return { ok: true, job_id: jobId, kept, rerun: [...rerun] };
}
