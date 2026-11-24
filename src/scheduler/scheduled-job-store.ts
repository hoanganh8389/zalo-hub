/**
 * CRUD bảng `scheduled_jobs` - trạng thái HIỆN TẠI của từng job lịch hẹn.
 * Lịch sử chạy nằm ở `job-run-log-store.ts` (bảng riêng, xem lý do tách ở đó).
 * Hình dạng dữ liệu (type + chuyển đổi row) nằm ở `scheduled-job-record.ts`.
 */

import { randomBytes } from "node:crypto";
import { getDb, nowIso } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { getTenant } from "../tenant/tenant-store.js";
import { isWebHomeAccountId } from "../conversation/web-home-store.js";
import type { JobRunStatus } from "./job-run-log-store.js";
import { computeNextRun } from "./next-run.js";
import { emitJobChange } from "./scheduled-job-events.js";
import type { ParsedSchedule } from "./schedule-parser.js";
import {
  mapRow,
  scheduleColumns,
  type JobKind,
  type JobOrigin,
  type ScheduledJob,
  type ScheduledJobRow,
} from "./scheduled-job-record.js";

export type { JobKind, JobOrigin, ScheduledJob } from "./scheduled-job-record.js";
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
  /** PHASE-0.91 doc 61 §1: job làm việc trên kênh khác (vd lịch đăng bài cho fanpage) - dashboard gom theo kênh này */
  target?: { platform: string; channelRef: string } | null;
  // [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — lịch Lịch site đẩy lên (job_upsert): origin "site" + dòng gốc + rev
  origin?: JobOrigin;
  siteEventId?: number | null;
  siteRev?: number | null;
};

/** Kênh của một account: web home `web-<keyId>` = kênh web của site (channel_ref = client_instance_id), còn lại = số Zalo */
async function channelOfAccount(accountId: string): Promise<{ platform: string; channelRef: string }> {
  if (!isWebHomeAccountId(accountId)) return { platform: "zalo", channelRef: accountId };
  const t = await getTenant(tenantIdOf(accountId)).catch(() => null);
  return { platform: "wp", channelRef: t?.clientInstanceId || accountId };
}

export async function createJob(input: CreateScheduledJobInput): Promise<ScheduledJob> {
  const id = randomBytes(6).toString("hex");
  const cols = scheduleColumns(input.schedule);
  const nextRunAt = computeNextRun(input.schedule, input.now ?? new Date());
  // Bất biến: 'once' LUÔN đúng 1 lần - kiểm kind TRƯỚC, bỏ qua mọi maxRuns
  // caller truyền vào (kể cả tường minh > 1).
  const maxRuns = input.schedule.kind === "once" ? 1 : (input.maxRuns !== undefined ? input.maxRuns : null);
  const now = nowIso();
  const channel = await channelOfAccount(input.accountId);
  const target = input.target && input.target.platform && input.target.channelRef ? input.target : null;

  await getDb().run(
    `INSERT INTO scheduled_jobs
       (id, tenant_id, account_id, thread_id, thread_type, name, kind, payload, schedule_kind,
        run_at, every_minutes, cron_expr, timezone, next_run_at, max_runs, created_by, created_at, updated_at,
        platform, channel_ref, target_platform, target_channel_ref, origin, site_event_id, site_rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      channel.platform,
      channel.channelRef,
      target?.platform ?? null,
      target?.channelRef ?? null,
      input.origin ?? "cell",
      input.siteEventId ?? null,
      input.siteRev ?? null,
    ],
  );
  const created = (await getJobUnscoped(id))!;
  emitJobChange({ kind: "upsert", id });
  return created;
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
  emitJobChange({ kind: "upsert", id });
  return true;
}

/**
 * [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B10 — list scope "mine": every job of THIS number the person created, in any thread
 * (existing columns, no migration). `includeOutreach` adds the number's scheduled outreach sends (`created_by` = "outreach:<draft>", recipient
 * threads) — shown read-only by the caller (Q145-4); only the number owner / a manager should ask for them.
 */
export async function listJobsForCreator(accountId: string, createdBy: string, opts: { includeOutreach?: boolean } = {}): Promise<ScheduledJob[]> {
  if (!accountId || !createdBy) return [];
  const rows = opts.includeOutreach
    ? await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE account_id = ? AND (created_by = ? OR created_by LIKE ?) ORDER BY created_at DESC", [accountId, createdBy, "outreach:%"])
    : await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE account_id = ? AND created_by = ? ORDER BY created_at DESC", [accountId, createdBy]);
  return rows.map(mapRow);
}

// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B10 — optional `nextRunAt` (resume: computeNextRun from now is written in the SAME update); omitted ⇒ unchanged as before
export async function setEnabled(accountId: string, threadId: string, id: string, enabled: boolean, nextRunAt?: string | null): Promise<boolean> {
  const r = nextRunAt === undefined
    ? await getDb().run("UPDATE scheduled_jobs SET enabled = ?, updated_at = ? WHERE id = ? AND account_id = ? AND thread_id = ?", [enabled ? 1 : 0, nowIso(), id, accountId, threadId])
    : await getDb().run("UPDATE scheduled_jobs SET enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ? AND account_id = ? AND thread_id = ?", [enabled ? 1 : 0, nextRunAt, nowIso(), id, accountId, threadId]);
  if (r.changes > 0) emitJobChange({ kind: "upsert", id });
  return r.changes > 0;
}

// Không có FK/cascade tới scheduled_job_runs - job đã xoá thì lịch sử của nó
// mồ côi VĨNH VIỄN nếu thiếu dòng xoá runs. Dashboard đã hứa "Lịch sử chạy
// của lịch hẹn này cũng sẽ bị xóa theo" - câu đó phải ĐÚNG.
export async function deleteJob(accountId: string, threadId: string, id: string, reason: "user" | "purged" = "user"): Promise<boolean> {
  // bản chụp cuối cho lịch website (D-SCH-CELL-1) - sau DELETE không còn row để đọc
  const before = await getJob(accountId, threadId, id);
  const deleted =
    (await getDb().run("DELETE FROM scheduled_jobs WHERE id = ? AND account_id = ? AND thread_id = ?", [
      id,
      accountId,
      threadId,
    ])).changes > 0;
  if (deleted) await getDb().run("DELETE FROM scheduled_job_runs WHERE job_id = ?", [id]);
  if (deleted && before) emitJobChange({ kind: "deleted", job: before, reason });
  return deleted;
}

/**
 * PHASE-0.91 Q91-17 (doc 61 SP-C): xoá lịch "một lần" ĐÃ XONG (enabled = 0, không còn lần chạy, đã chạy ít nhất 1 lần)
 * mà lần cập nhật cuối cũ hơn `olderThanIso`. Lịch lặp và lịch bị tắt tay (còn next_run_at) không bao giờ bị đụng.
 * Đi qua `deleteJob` (xoá kèm lịch sử chạy, phát sự kiện `purged`). Trần `limit` mỗi lần để vòng tick luôn ngắn.
 */
export async function purgeFinishedOnceJobs(olderThanIso: string, limit = 500): Promise<number> {
  const rows = await getDb().all<{ id: string; account_id: string; thread_id: string }>(
    `SELECT id, account_id, thread_id FROM scheduled_jobs
      WHERE schedule_kind = 'once' AND enabled = 0 AND next_run_at IS NULL AND run_count > 0 AND updated_at < ?
      ORDER BY updated_at ASC LIMIT ?`,
    [olderThanIso, limit],
  );
  let n = 0;
  for (const r of rows) if (await deleteJob(r.account_id, r.thread_id, r.id, "purged")) n++;
  return n;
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
  emitJobChange({ kind: "upsert", id });
}

/** Ghi lý do chặn PRE-FLIGHT lên chính row job - `scheduler-loop.ts` dùng */
export async function markJobBlocked(id: string, reason: string): Promise<void> {
  await getDb().run(
    "UPDATE scheduled_jobs SET last_status = 'blocked', last_error = ?, updated_at = ? WHERE id = ?",
    [reason, nowIso(), id],
  );
}

// [2026-10-06 10:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-10 — lịch Lịch site đẩy lên (job_upsert, doc 71 §4.3): tìm/sửa/huỷ theo dòng gốc của site.
// Không kiểm (account, thread) như updateJob: thư đã qua khoá tenant ở route và người nhận được giải lại mỗi lần (chủ có thể đổi số).

/** Job của một dòng Lịch site trong tenant (unique `(tenant_id, site_event_id)`, migration 020) */
export async function bizcityGetJobBySiteEvent(tenantId: number, siteEventId: number): Promise<ScheduledJob | undefined> {
  const row = await getDb().get<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE tenant_id = ? AND site_event_id = ?", [tenantId, siteEventId]);
  return row ? mapRow(row) : undefined;
}

export type BizCitySiteJobPatch = {
  accountId: string;
  threadId: string;
  threadType: number;
  createdBy: string;
  name: string;
  kind: JobKind;
  payload: string;
  schedule: ParsedSchedule;
  timezone: string;
  siteRev: number;
  now?: Date;
};

/** Ghi đè một job origin=site bằng bản mới của dòng Lịch: tính lại next_run_at, bật lại, đếm lần chạy lại từ 0 (là một lời nhắc mới) */
export async function bizcityUpdateSiteJob(id: string, patch: BizCitySiteJobPatch): Promise<ScheduledJob | undefined> {
  const cols = scheduleColumns(patch.schedule);
  const nextRunAt = computeNextRun(patch.schedule, patch.now ?? new Date());
  const channel = await channelOfAccount(patch.accountId);
  await getDb().run(
    `UPDATE scheduled_jobs
     SET account_id = ?, tenant_id = ?, thread_id = ?, thread_type = ?, created_by = ?, name = ?, kind = ?, payload = ?,
         schedule_kind = ?, run_at = ?, every_minutes = ?, cron_expr = ?, timezone = ?, next_run_at = ?, max_runs = ?,
         enabled = 1, run_count = 0, site_rev = ?, platform = ?, channel_ref = ?, updated_at = ?
     WHERE id = ? AND origin = 'site'`,
    [
      patch.accountId,
      tenantIdOf(patch.accountId),
      patch.threadId,
      patch.threadType,
      patch.createdBy,
      patch.name,
      patch.kind,
      patch.payload,
      patch.schedule.kind,
      cols.runAt,
      cols.everyMinutes,
      cols.cronExpr,
      patch.timezone,
      nextRunAt,
      patch.schedule.kind === "once" ? 1 : null,
      patch.siteRev,
      channel.platform,
      channel.channelRef,
      nowIso(),
      id,
    ],
  );
  emitJobChange({ kind: "upsert", id });
  return getJobUnscoped(id);
}

/**
 * Dòng Lịch bị xoá/huỷ ở site: TẮT job (giữ row để `site_rev` còn chặn thư cũ tới muộn) và báo mirror là `deleted`
 * (site thấy "cancelled", không phải "paused").
 */
export async function bizcityCancelSiteJob(id: string, siteRev: number): Promise<ScheduledJob | undefined> {
  await getDb().run("UPDATE scheduled_jobs SET enabled = 0, next_run_at = NULL, site_rev = ?, updated_at = ? WHERE id = ? AND origin = 'site'", [
    siteRev,
    nowIso(),
    id,
  ]);
  const job = await getJobUnscoped(id);
  if (job) emitJobChange({ kind: "deleted", job, reason: "user" });
  return job;
}
