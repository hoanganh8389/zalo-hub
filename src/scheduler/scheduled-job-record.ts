/**
 * Kiểu dữ liệu của 1 job lịch hẹn + chuyển đổi row DB (snake_case) <-> object
 * (camelCase). Tách khỏi `scheduled-job-store.ts` để file CRUD không vượt quá
 * ngưỡng 200 dòng - đây thuần là "hình dạng dữ liệu", không có câu SQL nào.
 */

import { onAnomalySchema, type OnAnomaly } from "./on-anomaly.js";
import type { ParsedSchedule } from "./schedule-parser.js";

export type JobKind = "message" | "agent";
/** [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — nơi sinh ra job */
export type JobOrigin = "cell" | "site";

export type ScheduledJob = {
  id: string;
  accountId: string;
  threadId: string;
  threadType: number;
  name: string;
  kind: JobKind;
  payload: string;
  scheduleKind: ParsedSchedule["kind"];
  runAt: string | null;
  everyMinutes: number | null;
  cronExpr: string | null;
  /** Rỗng = job trôi theo BOT_TIMEZONE lúc chạy, xem `scheduleOf` */
  timezone: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  runCount: number;
  maxRuns: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** PHASE-0.91 R-CLIENT-TREE: kênh của job (account) - `zalo` (số) hoặc `wp` (web home của tenant) */
  platform: string;
  channelRef: string;
  /** Chỉ khi job làm việc trên kênh khác (lịch đăng bài cho fanpage): dashboard gom theo kênh đích */
  targetPlatform: string | null;
  targetChannelRef: string | null;
  // [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — "site" = dòng Lịch của site đẩy lên (job_upsert); siteEventId/siteRev chỉ có khi origin = site
  origin: JobOrigin;
  siteEventId: number | null;
  siteRev: number | null;
  // [2026-10-09 08:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2 — dòng neo của workflow site (D95-21): tới giờ chạy như lượt job_due
  workflowId: number | null;
  /** Kịch bản đăng DUY NHẤT lượt này được gọi (một lần, không hỏi lại); null = chỉ soạn và báo */
  publishScenario: string | null;
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — điều kiện bất thường (đã parse); null = không khai
  onAnomaly?: OnAnomaly | null;
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill (đặt qua chat): tới giờ là lượt chủ ghim skill này; null = lịch thường
  skillName?: string | null;
  // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — dòng lịch của chiến dịch thông báo nhóm BC-…; null = lịch thường
  broadcastRef?: string | null;
};

/** Hình dạng row thô đọc thẳng từ SQLite (snake_case, số 0/1 cho boolean) */
export type ScheduledJobRow = {
  id: string;
  account_id: string;
  thread_id: string;
  thread_type: number;
  name: string;
  kind: string;
  payload: string;
  schedule_kind: string;
  run_at: string | null;
  every_minutes: number | null;
  cron_expr: string | null;
  timezone: string;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  run_count: number;
  max_runs: number | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  platform?: string | null;
  channel_ref?: string | null;
  target_platform?: string | null;
  target_channel_ref?: string | null;
  origin?: string | null;
  site_event_id?: number | string | null;
  site_rev?: number | null;
  workflow_id?: number | string | null;
  publish_scenario?: string | null;
  on_anomaly?: string | null;
  skill_name?: string | null;
  broadcast_ref?: string | null;
};

export function mapRow(r: ScheduledJobRow): ScheduledJob {
  return {
    id: r.id,
    accountId: r.account_id,
    threadId: r.thread_id,
    threadType: r.thread_type,
    name: r.name,
    kind: r.kind as JobKind,
    payload: r.payload,
    scheduleKind: r.schedule_kind as ParsedSchedule["kind"],
    runAt: r.run_at,
    everyMinutes: r.every_minutes,
    cronExpr: r.cron_expr,
    timezone: r.timezone,
    enabled: r.enabled === 1,
    nextRunAt: r.next_run_at,
    lastRunAt: r.last_run_at,
    lastStatus: r.last_status,
    lastError: r.last_error,
    runCount: r.run_count,
    maxRuns: r.max_runs,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    platform: r.platform || "zalo",
    channelRef: r.channel_ref || r.account_id,
    targetPlatform: r.target_platform ?? null,
    targetChannelRef: r.target_channel_ref ?? null,
    // [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — MySQL BIGINT có thể về dạng chuỗi
    origin: r.origin === "site" ? "site" : "cell",
    siteEventId: r.site_event_id === null || r.site_event_id === undefined ? null : Number(r.site_event_id),
    siteRev: r.site_rev ?? null,
    workflowId: r.workflow_id === null || r.workflow_id === undefined || Number(r.workflow_id) <= 0 ? null : Number(r.workflow_id),
    publishScenario: r.publish_scenario ? r.publish_scenario : null,
    onAnomaly: parseOnAnomaly(r.on_anomaly ?? null),
    skillName: r.skill_name ? r.skill_name : null,
    broadcastRef: r.broadcast_ref ? r.broadcast_ref : null,
  };
}

/** Cột riêng theo `schedule.kind` - đúng 1 trong 3 có giá trị, còn lại NULL */
export function scheduleColumns(
  schedule: ParsedSchedule,
): { runAt: string | null; everyMinutes: number | null; cronExpr: string | null } {
  return {
    runAt: schedule.kind === "once" ? schedule.runAtUtc : null,
    everyMinutes: schedule.kind === "every" ? schedule.minutes : null,
    cronExpr: schedule.kind === "cron" ? schedule.expr : null,
  };
}

/**
 * Dựng lại `ParsedSchedule` từ 1 row - cầu nối để phase sau (vòng tick) gọi
 * thẳng `computeNextRun`/`decideDueAction` mà không phải tự bóc cột. Cột
 * `timezone` rỗng nghĩa là job trôi theo cấu hình hiện tại nên rơi về
 * `defaultTimeZone` (BOT_TIMEZONE) do CALLER truyền vào - module này không tự
 * đọc env.
 */
export function scheduleOf(job: ScheduledJob, defaultTimeZone: string): ParsedSchedule {
  if (job.scheduleKind === "once") return { kind: "once", runAtUtc: job.runAt! };
  if (job.scheduleKind === "every") return { kind: "every", minutes: job.everyMinutes! };
  return { kind: "cron", expr: job.cronExpr!, timeZone: job.timezone || defaultTimeZone };
}

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — JSON cột on_anomaly ⇒ khối đã kiểm; hỏng/thiếu ⇒ null (không bao giờ ném)
export function parseOnAnomaly(raw: string | null): OnAnomaly | null {
  if (!raw) return null;
  try {
    const r = onAnomalySchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
