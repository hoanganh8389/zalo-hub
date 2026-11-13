// @axis twin-agent-axis@1 surface zalo_personal
import { getCellTuning } from "../config/runtime-tuning-settings.js";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { hasOpenGate, jobLiveness } from "./quest-inbox.js";
import { closeStaleQuestJob, controlOf } from "./quest-runner.js";

const log = createLogger("quest-stale-sweep");

// [2026-10-24 09:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-E2E → PHASE-0.130 W6-2 (web-76 handover; case job_mvc3… blocked_permission since 2026-10-17, still in ActiveJobs, site header "failed")
// The inbox only closes a stale job when the owner writes in the SAME chat, so a job of another chat lives for ever. This daily sweep closes jobs that are NOT live and idle ≥ QUEST_SWEEP_STALE_H
// through the SAME helper (closeStaleQuestJob ⇒ job_event ⇒ site JB- header). A live job is never touched. Bounded batch per run.
/** most jobs closed per run */
export const SWEEP_BATCH = 50;

export type SweepRow = { tenant_id: number; job_id: string; status: string; updated_at: string; lease_until: string | null };
export type SweepFacts = { openGate: boolean; paused: boolean };

/** PURE — hours of idleness after which a not-live job is swept (tuning QUEST_SWEEP_STALE_H, 1…720, default 24) */
export function questSweepStaleH(): number {
  try {
    const n = Number(getCellTuning("QUEST_SWEEP_STALE_H"));
    return Number.isFinite(n) && n >= 1 && n <= 720 ? Math.round(n) : 24;
  } catch {
    return 24;
  }
}

/** PURE — the selection rule: not live (jobLiveness) AND idle ≥ hours. A blocked_permission job counts as not live at any age; a live job (lease, open question, paused, recent) never. */
export function shouldSweep(row: SweepRow, facts: SweepFacts, nowMs: number, hours: number): boolean {
  const lv = jobLiveness(row, nowMs, { openGate: facts.openGate, paused: facts.paused });
  return !lv.live && lv.idle_min >= hours * 60;
}

/** close stale open jobs (all tenants); returns how many were closed. Never throws. */
export async function sweepStaleQuestJobs(nowMs = Date.now(), hours = questSweepStaleH(), limit = SWEEP_BATCH): Promise<number> {
  let closed = 0;
  try {
    const cutoff = new Date(nowMs - hours * 3_600_000).toISOString();
    const rows = await getDb().all<SweepRow>(
      "SELECT tenant_id, job_id, status, updated_at, lease_until FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND status IN ('queued','running','waiting_approval','retryable_failed','blocked_permission') AND updated_at < ? ORDER BY updated_at ASC LIMIT ?",
      [cutoff, limit * 2],
    );
    for (const r of rows) {
      if (closed >= limit) break;
      const openGate = r.status === "waiting_approval" ? await hasOpenGate(r.job_id) : false;
      const paused = (await controlOf(r.tenant_id, r.job_id).catch(() => null))?.paused === true;
      if (!shouldSweep(r, { openGate, paused }, nowMs, hours)) continue;
      if (await closeStaleQuestJob(r.tenant_id, r.job_id, "stale_swept").catch(() => false)) closed++;
    }
    if (closed > 0) log.info({ event: "quest_sweep", closed, hours }, "Quét việc nền treo — đã đóng (làm được một phần)");
  } catch (err) {
    log.error({ err }, "Quét việc nền treo lỗi - bỏ qua lượt này");
  }
  return closed;
}
