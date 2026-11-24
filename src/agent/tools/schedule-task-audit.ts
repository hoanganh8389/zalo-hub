/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B11 (doc 20 H10, doc 90 §5, D145-10) — new file.
//
// One site Journal row `schedule.changed` per change made from the CHAT path (cancel: BEFORE the delete, so the history survives the hard delete of
// scheduled_job_runs — Q145-3; update / pause / resume: after the read-back). Written through the existing system MCP `journal.record` (brain-api
// record, same door check as outreach journalDelivery). A ledger failure is logged as a warning and never blocks the owner's action.
// The row carries codes, times and the job's own label only (no payload text): {schedule_ref, action, before, after, actor{principal, role}, channel,
// thread_ref, backend_receipt{ok, read_back}}.
import { createHash } from "node:crypto";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { turnSiteScopeOf } from "../../brain-core/mcp/site-tools.js";
import { brainApi, doorOf, JOURNAL_TOOL } from "../../brain-api/index.js";
import type { ScheduledJob } from "../../scheduler/scheduled-job-store.js";
import { getDateTimeParts } from "../../shared/current-datetime.js";
import { createLogger } from "../../shared/logger.js";
import type { ScheduleCaller } from "./schedule-task-guard.js";
import { sourceOf } from "./schedule-task-guard.js";
import type { ToolContext } from "./tool-catalog-types.js";

const log = createLogger("schedule-task");

export const SCHEDULE_CHANGED_KIND = "schedule.changed";
export type ScheduleChangeAction = "create" | "update" | "cancel" | "pause" | "resume";

export type ScheduleSnapshot = { name: string; kind: string; schedule_kind: string; schedule: string; timezone: string; enabled: boolean; next_run_at: string | null; source: string; payload_chars: number };

/** PURE — the part of a job a ledger row may carry (no payload text) */
export function snapshotOf(job: ScheduledJob): ScheduleSnapshot {
  const schedule = job.scheduleKind === "once" ? (job.runAt ?? "") : job.scheduleKind === "every" ? `every ${job.everyMinutes}m` : (job.cronExpr ?? "");
  return { name: job.name.slice(0, 100), kind: job.kind, schedule_kind: job.scheduleKind, schedule, timezone: job.timezone || botTimeZone(), enabled: job.enabled, next_run_at: job.nextRunAt, source: sourceOf(job), payload_chars: job.payload.length };
}

export type ScheduleChange = {
  job: ScheduledJob;
  action: ScheduleChangeAction;
  before: ScheduleSnapshot | null;
  after: ScheduleSnapshot | null;
  caller: ScheduleCaller;
  channel: string;
  receipt: { ok: boolean | null; read_back: boolean | null };
  at: string;
};

const short = (s: string, n = 12): string => createHash("sha256").update(s).digest("hex").slice(0, n);

const ACTION_VI: Record<ScheduleChangeAction, string> = { create: "tạo", update: "sửa", cancel: "huỷ", pause: "tạm dừng", resume: "bật lại" };

/** PURE — the journal.record entry of one change */
export function scheduleChangedEntry(c: ScheduleChange): Record<string, unknown> {
  const p = getDateTimeParts(botTimeZone(), new Date(c.at));
  const card = {
    schedule_ref: `sch:${c.job.id}`,
    action: c.action,
    before: c.before,
    after: c.after,
    actor: { principal: c.caller.principal, role: c.caller.role },
    channel: c.channel,
    thread_ref: `th:${short(`${c.job.accountId}|${c.job.threadId}`, 10)}`,
    backend_receipt: c.receipt,
  };
  return {
    kind: SCHEDULE_CHANGED_KIND,
    title: `Lịch ${c.job.id.slice(0, 6)} — ${ACTION_VI[c.action]}: ${c.job.name}`.slice(0, 200),
    summary: `Đã ${ACTION_VI[c.action]} lịch "${c.job.name.slice(0, 80)}" (id ${c.job.id}) lúc ${p.time} ngày ${p.date} từ chat.`.slice(0, 600),
    card,
    tags: ["schedule"],
    idempotency_key: `chat:${short(`${c.job.id}|${c.action}|${c.at}`, 24)}`,
    source_ref: `schedule:${c.job.id}`,
    origin: { ref: `schedule:${c.job.id}` },
  };
}

/** best effort: true = the site took the row. Never throws, never blocks the change (warning on failure). */
export async function recordScheduleChange(ctx: Pick<ToolContext, "axis" | "isolated">, c: ScheduleChange): Promise<boolean> {
  try {
    const axis = ctx.axis;
    if (!axis) {
      log.warn({ event: "schedule", step: "journal_skipped", reason: "no_axis", action: c.action }, "Không ghi dòng sổ schedule.changed (lượt không có axis)");
      return false;
    }
    if (doorOf(axis.siteTools, null, JOURNAL_TOOL.record).state !== "ready") {
      log.warn({ event: "schedule", step: "journal_skipped", reason: "door_closed", action: c.action }, "Không ghi dòng sổ schedule.changed (cửa journal.record chưa mở)");
      return false;
    }
    const scope = turnSiteScopeOf(axis, ctx.isolated === true, JOURNAL_TOOL.record);
    if (!scope) {
      log.warn({ event: "schedule", step: "journal_skipped", reason: "no_scope", action: c.action }, "Không ghi dòng sổ schedule.changed (không có phạm vi site)");
      return false;
    }
    const r = await brainApi.record(scope, { entries: [scheduleChangedEntry(c)] }, { axis });
    if (!r.ok) log.warn({ event: "schedule", step: "journal_failed", code: r.code, action: c.action }, "Ghi dòng sổ schedule.changed thất bại — vẫn làm tiếp");
    return r.ok;
  } catch (err) {
    log.warn({ event: "schedule", step: "journal_failed", err: err instanceof Error ? err.message : String(err), action: c.action }, "Ghi dòng sổ schedule.changed lỗi — vẫn làm tiếp");
    return false;
  }
}
