/**
 * CRUD bảng `scheduled_jobs` - trạng thái HIỆN TẠI của từng job lịch hẹn.
 * Lịch sử chạy nằm ở `job-run-log-store.ts` (bảng riêng, xem lý do tách ở đó).
 * Hình dạng dữ liệu (type + chuyển đổi row) nằm ở `scheduled-job-record.ts`.
 */

import { randomBytes } from "node:crypto";
import { getDb, nowIso } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import type { JobRunStatus } from "./job-run-log-store.js";
import { computeNextRun } from "./next-run.js";
import type { ParsedSchedule } from "./schedule-parser.js";
import {
  mapRow,
  scheduleColumns,
  type JobKind,
  type ScheduledJob,
  type ScheduledJobRow,
} from "./scheduled-job-record.js";

export type { JobKind, ScheduledJob } from "./scheduled-job-record.js";
export { scheduleOf } from "./scheduled-job-record.js";

export type CreateScheduledJobInput = {
  accountId: string;
  threadId: string;
  threadType: number;
  name: string;
  kind: JobKind;
  payload: string;
  schedule: ParsedSchedule;
  /** Rỗng/bỏ trống = job trôi theo BOT_TIMEZONE lúc chạy */
  timezone?: string;
  /** Bỏ trống: `once` mặc định 1 lần, `every`/`cron` mặc định vô hạn (NULL) */
  maxRuns?: number | null;
  createdBy: string;
  /** Mốc "bây giờ" dùng để tính next_run_at đầu tiên - mặc định giờ hệ thống */
  now?: Date;
};

export async function createJob(input: CreateScheduledJobInput): Promise<ScheduledJob> {
  const id = randomBytes(6).toString("hex");
  const cols = scheduleColumns(input.schedule);
  const nextRunAt = computeNextRun(input.schedule, input.now ?? new Date());
  // Bất biến: 'once' LUÔN đúng 1 lần - kiểm kind TRƯỚC, bỏ qua mọi maxRuns
  // caller truyền vào (kể cả tường minh > 1).
  const maxRuns = input.schedule.kind === "once" ? 1 : (input.maxRuns !== undefined ? input.maxRuns : null);
  const now = nowIso();

  await getDb().run(
    `INSERT INTO scheduled_jobs
       (id, tenant_id, account_id, thread_id, thread_type, name, kind, payload, schedule_kind,
        run_at, every_minutes, cron_expr, timezone, next_run_at, max_runs, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tenantIdOf(input.accountId),
      input.accountId,
      input.threadId,
      input.threadType,
      input.name,
      input.kind,
      input.payload,
      input.schedule.kind,
      cols.runAt,
      cols.everyMinutes,
      cols.cronExpr,
      input.timezone ?? "",
      nextRunAt,
      maxRuns,
      input.createdBy,
      now,
      now,
    ],
  );
  return (await getJobUnscoped(id))!;
}

/**
 * Đọc job KHÔNG kiểm phạm vi - CHỈ dùng nội bộ cho vòng tick và cho
 * `markRun`/`createJob`. TUYỆT ĐỐI không gọi hàm này với id do người dùng/LLM
 * cung cấp - đó là đường IDOR (id chỉ là 12 ký tự hex, đoán hoặc dò được).
 */
export async function getJobUnscoped(id: string): Promise<ScheduledJob | undefined> {
  const row = await getDb().get<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE id = ?", [id]);
  return row ? mapRow(row) : undefined;
}

/**
 * Đọc job CÓ kiểm phạm vi - đường dùng cho tool/API dashboard. Kiểm ở đây
 * (tầng store) chứ không chỉ ở tool: mọi caller đều tự động dính cùng luật.
 */
export async function getJob(accountId: string, threadId: string, id: string): Promise<ScheduledJob | undefined> {
  const row = await getDb().get<ScheduledJobRow>(
    "SELECT * FROM scheduled_jobs WHERE id = ? AND account_id = ? AND thread_id = ?",
    [id, accountId, threadId],
  );
  return row ? mapRow(row) : undefined;
}

export async function listJobsForThread(accountId: string, threadId: string): Promise<ScheduledJob[]> {
  const rows = await getDb().all<ScheduledJobRow>(
    "SELECT * FROM scheduled_jobs WHERE account_id = ? AND thread_id = ? ORDER BY created_at DESC",
    [accountId, threadId],
  );
  return rows.map(mapRow);
}

export type UpdateScheduledJobInput = {
  name?: string;
  payload?: string;
  schedule?: ParsedSchedule;
  timezone?: string;
  maxRuns?: number | null;
  /** Mốc "bây giờ" để tính lại next_run_at khi đổi schedule - mặc định giờ hệ thống */
  now?: Date;
};

/**
 * Cập nhật một phần; ô không truyền giữ nguyên giá trị cũ. Chỉ tính lại
 * `next_run_at` khi `schedule` thực sự đổi.
 *
 * `(accountId, threadId)` bắt buộc và đưa thẳng vào WHERE - job của thread
 * khác thì coi như không tồn tại (trả `false`), không lộ cả sự tồn tại của nó.
 */
export async function updateJob(
  accountId: string,
  threadId: string,
  id: string,
  patch: UpdateScheduledJobInput,
): Promise<boolean> {
  const job = await getJob(accountId, threadId, id);
  if (!job) return false;

  const cols = patch.schedule
    ? scheduleColumns(patch.schedule)
    : { runAt: job.runAt, everyMinutes: job.everyMinutes, cronExpr: job.cronExpr };
  const nextRunAt = patch.schedule ? computeNextRun(patch.schedule, patch.now ?? new Date()) : job.nextRunAt;
  const effectiveKind = patch.schedule?.kind ?? job.scheduleKind;
  // Kind THỰC SỰ đổi - không phải chỉ "có patch.schedule": đổi every 30m ->
  // every 45m (kind vẫn "every") không được xoá maxRuns=5 đặt tường minh lúc tạo.
  const kindChanged = patch.schedule !== undefined && patch.schedule.kind !== job.scheduleKind;

  let maxRuns: number | null;
  if (effectiveKind === "once") {
    maxRuns = 1;
  } else if (patch.maxRuns !== undefined) {
    maxRuns = patch.maxRuns;
  } else if (kindChanged) {
    maxRuns = null;
  } else {
    maxRuns = job.maxRuns;
  }

  await getDb().run(
    `UPDATE scheduled_jobs
     SET name = ?, payload = ?, schedule_kind = ?, run_at = ?, every_minutes = ?, cron_expr = ?,
         timezone = ?, next_run_at = ?, max_runs = ?, updated_at = ?
     WHERE id = ? AND account_id = ? AND thread_id = ?`,
    [
      patch.name ?? job.name,
      patch.payload ?? job.payload,
      patch.schedule?.kind ?? job.scheduleKind,
      cols.runAt,
      cols.everyMinutes,
      cols.cronExpr,
      patch.timezone ?? job.timezone,
      nextRunAt,
      maxRuns,
      nowIso(),
      id,
      accountId,
      threadId,
    ],
  );
  return true;
}

export async function setEnabled(accountId: string, threadId: string, id: string, enabled: boolean): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE scheduled_jobs SET enabled = ?, updated_at = ? WHERE id = ? AND account_id = ? AND thread_id = ?",
    [enabled ? 1 : 0, nowIso(), id, accountId, threadId],
  );
  return r.changes > 0;
}

// Không có FK/cascade tới scheduled_job_runs - job đã xoá thì lịch sử của nó
// mồ côi VĨNH VIỄN nếu thiếu dòng xoá runs. Dashboard đã hứa "Lịch sử chạy
// của lịch hẹn này cũng sẽ bị xóa theo" - câu đó phải ĐÚNG.
export async function deleteJob(accountId: string, threadId: string, id: string): Promise<boolean> {
  const deleted =
    (await getDb().run("DELETE FROM scheduled_jobs WHERE id = ? AND account_id = ? AND thread_id = ?", [
      id,
      accountId,
      threadId,
    ])).changes > 0;
  if (deleted) await getDb().run("DELETE FROM scheduled_job_runs WHERE job_id = ?", [id]);
  return deleted;
}

/**
 * Job đến hạn tính tới `nowUtc` (ISO) - nguồn cho vòng tick. CỐ Ý không nhận
 * `(accountId, threadId)`: vòng tick quét TOÀN CỤC mọi account.
 */
export async function listDueJobs(nowUtc: string): Promise<ScheduledJob[]> {
  const rows = await getDb().all<ScheduledJobRow>(
    "SELECT * FROM scheduled_jobs WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC",
    [nowUtc],
  );
  return rows.map(mapRow);
}

/**
 * Ghi mốc chạy kế tiếp - vòng tick gọi hàm này TRƯỚC khi dispatch
 * (clear-before-dispatch). Không kiểm phạm vi: id luôn đến từ `listDueJobs`.
 */
export async function setNextRun(id: string, nextRunAtUtc: string | null): Promise<void> {
  await getDb().run("UPDATE scheduled_jobs SET next_run_at = ?, updated_at = ? WHERE id = ?", [
    nextRunAtUtc,
    nowIso(),
    id,
  ]);
}

/**
 * Ghi nhận 1 lần job đã chạy xong (tăng run_count + cập nhật tóm tắt). Chạm
 * `max_runs` thì tự `enabled = 0` và `next_run_at = NULL` nhưng GIỮ NGUYÊN row.
 */
export async function markRun(
  id: string,
  status: Exclude<JobRunStatus, "running">,
  error: string | null = null,
): Promise<void> {
  const job = await getJobUnscoped(id);
  if (!job) return;

  const runCount = job.runCount + 1;
  const hitMax = job.maxRuns !== null && runCount >= job.maxRuns;
  const now = nowIso();

  await getDb().run(
    `UPDATE scheduled_jobs
     SET run_count = ?, last_run_at = ?, last_status = ?, last_error = ?, enabled = ?, next_run_at = ?, updated_at = ?
     WHERE id = ?`,
    [runCount, now, status, error, hitMax ? 0 : job.enabled ? 1 : 0, hitMax ? null : job.nextRunAt, now, id],
  );
}

/** Ghi lý do chặn PRE-FLIGHT lên chính row job - `scheduler-loop.ts` dùng */
export async function markJobBlocked(id: string, reason: string): Promise<void> {
  await getDb().run(
    "UPDATE scheduled_jobs SET last_status = 'blocked', last_error = ?, updated_at = ? WHERE id = ?",
    [reason, nowIso(), id],
  );
}
