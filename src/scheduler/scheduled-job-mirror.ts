// @mcp bizcity-mcp-standard@1 cell-client
import { ThreadType } from "zca-js";
import { getAccount, type AccountConfig } from "../config/account-store.js";
import { brainLogger } from "../brain-core/log.js";
import { hubMcpConfigured, type HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { callSiteTool, CELL_SYSTEM_MCP_TOOLS, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { ownerModeAllowedForTenant } from "../agent/tools/tenant-tool-policy.js";
import { isAgentRole, resolveTurnRole } from "../agent/turn-role.js";
import { onJobChange, type JobChange } from "./scheduled-job-events.js";
import { getJobUnscoped, type ScheduledJob } from "./scheduled-job-store.js";

const log = brainLogger("scheduled-job-mirror");

/**
 * D-SCH-CELL-1 (owner 2026-10-03): the cell OWNS chat reminders (`schedule_task` - stores, fires, delivers); the site
 * calendar (`bizcity_crm_events`, Lịch/CRM) only shows them, written over MCP `booking.sync_job` through the same Hub pipe
 * and delegation as every other cell→site call (D88-MCP-SUPREME). The site never fires or re-sends a mirrored job.
 *
 * Who is mirrored: jobs created in a 1-1 thread by the owner or a staff member whose modes include `booking` (same
 * principal resolution as a live turn - `resolveTurnRole` on the creator UID); never customer or group jobs (D-MCP-5,
 * D-TAA-5). Fire-and-forget, serialized per job so the site sees changes in order; failures only log - the job itself
 * runs on the cell either way. Every change gets its own idempotency key (`sched-<id>-<updatedAt>`) so a retry of the
 * SAME change replays and a new change writes.
 */

export const MIRROR_TOOL = "booking.sync_job";
export const MIRROR_MODE = "booking";
const HEX64 = /^[0-9a-f]{64}$/;

export type MirrorState = "active" | "paused" | "done" | "cancelled" | "failed";

/** Cell job → site state (pure). A finished job (`enabled=0`, no next run, ran at least once) is done or failed. */
export function mirrorState(job: ScheduledJob, deleted = false): MirrorState {
  if (deleted) return "cancelled";
  if (job.enabled) return "active";
  if (job.nextRunAt === null && job.runCount > 0) return job.lastStatus === "error" ? "failed" : "done";
  return "paused";
}

/** Site principal of the job creator, or null when this job is not mirrored (pure apart from the plan snapshot) */
export function mirrorScope(account: Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent">, job: ScheduledJob): SiteToolScope | null {
  if (!(account.tenantId > 0)) return null;
  // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — dòng lịch thông báo nhóm do site giữ ở trang "Lịch thông báo", không phải dòng Lịch/CRM
  if (job.broadcastRef) return null;
  const r = resolveTurnRole({
    account: { ownerUserId: account.ownerUserId, ownerAgent: account.ownerAgent ?? null },
    latest: { senderId: job.createdBy, isGroup: job.threadType === ThreadType.Group, isSelf: false },
  });
  if (!r.turn || !isAgentRole(r.role) || !HEX64.test(r.userHash)) return null;
  // [2026-10-06 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-12 — lịch đến từ Lịch site: site đã có dòng gốc nên không đòi mode booking (vẫn đòi agent + hash 64 hex + tenant)
  const fromSite = job.origin === "site";
  if (!fromSite && (!(r.modes as readonly string[]).includes(MIRROR_MODE) || !ownerModeAllowedForTenant(MIRROR_MODE, account.tenantId))) return null;
  return { keyId: account.tenantId, accountId: account.id, principalHash: r.userHash, turnId: `sched-${job.id}-${job.updatedAt}` };
}

/** Short machine-ish schedule label for the site row ("once", "every 30m", "cron 0 8 * * *") */
export function scheduleLabel(job: ScheduledJob): string {
  if (job.scheduleKind === "every") return `every ${job.everyMinutes ?? "?"}m`;
  if (job.scheduleKind === "cron") return `cron ${job.cronExpr ?? ""}`.trim();
  return "once";
}

/** [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3) — the register code a reminder is about, written by schedule_task as "(TL-123)" at the end of the name. "" when none. Pure. */
export function jobSourceRef(name: string): string {
  const m = /\((TL|JE)-(\d{1,12})\)\s*$/.exec(name);
  return m ? `${m[1]}-${m[2]}` : "";
}

/** `booking.sync_job` arguments (pure) */
export function mirrorArgs(job: ScheduledJob, state: MirrorState): Record<string, unknown> {
  return {
    job_id: job.id,
    state,
    name: job.name.slice(0, 180) || "Lịch hẹn",
    kind: job.kind,
    schedule: scheduleLabel(job),
    next_run_at: job.nextRunAt ?? "",
    last_run_at: job.lastRunAt ?? "",
    last_status: job.lastStatus ?? "",
    run_count: job.runCount,
    number_ref: job.accountId,
    // [2026-10-06 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-12 — booking.sync_job tìm đúng dòng gốc của site (S92-SC-7)
    ...(job.siteEventId ? { site_event_id: job.siteEventId } : {}),
    ...(jobSourceRef(job.name) ? { source_ref: jobSourceRef(job.name) } : {}), // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3)
  };
}

export type MirrorDeps = {
  account?: (id: string) => Promise<Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> | null>;
  load?: (id: string) => Promise<ScheduledJob | undefined>;
  call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

/** One change → at most one site call. Never throws. */
export async function mirrorJobChange(c: JobChange, deps: MirrorDeps = {}): Promise<"synced" | "skipped" | "failed"> {
  try {
    const job = c.kind === "deleted" ? c.job : await (deps.load ?? getJobUnscoped)(c.id);
    if (!job) return "skipped";
    const account = await (deps.account ?? getAccount)(job.accountId);
    if (!account) return "skipped";
    const scope = mirrorScope(account, job);
    if (!scope) return "skipped";
    const deleted = c.kind === "deleted";
    // SP-C: lịch đã xong bị dọn ở cell - bản ghi website giữ "đã xong", không đổi sang huỷ
    if (deleted && c.reason === "purged") return "skipped";
    if (deleted) scope.turnId = `sched-${job.id}-deleted`;
    const call = deps.call ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: false }));
    const r = await call(scope, MIRROR_TOOL, mirrorArgs(job, mirrorState(job, deleted)));
    if (!r.ok) {
      log.info({ keyId: scope.keyId, kind: r.kind, code: r.code }, "Chưa ghi được lịch hẹn của bot vào lịch website - bot vẫn nhắc bình thường");
      return "failed";
    }
    return "synced";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Soi lịch hẹn sang website lỗi - bỏ qua");
    return "failed";
  }
}

const chains = new Map<string, Promise<unknown>>();
const keyOfChange = (c: JobChange) => (c.kind === "deleted" ? c.job.id : c.id);

/** Wire the store events (index.ts). No Hub ⇒ nothing is wired (stand-alone bot). */
export function startScheduledJobMirror(): boolean {
  if (!hubMcpConfigured() || !CELL_SYSTEM_MCP_TOOLS.has(MIRROR_TOOL)) return false;
  onJobChange((c) => {
    const k = keyOfChange(c);
    const next = (chains.get(k) ?? Promise.resolve())
      .then(() => mirrorJobChange(c))
      .finally(() => {
        if (chains.get(k) === next) chains.delete(k);
      });
    chains.set(k, next);
  });
  return true;
}

export function stopScheduledJobMirror(): void {
  onJobChange(null);
}
