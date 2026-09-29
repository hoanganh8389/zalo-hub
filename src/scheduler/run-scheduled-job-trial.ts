/**
 * "Chạy thử ngay" (dashboard) - chạy 1 lượt job qua ĐÚNG đường ống
 * `runScheduledJob` (guard/gửi/trace y hệt lượt thật do vòng tick kích hoạt),
 * nhưng KHÔNG được làm lệch LỊCH THẬT của job.
 *
 * Cơ chế: snapshot cột sổ sách → GIÀNH job (next_run_at = NULL, đúng bài
 * clear-before-dispatch của `scheduler-loop.ts` để tick tương lai không dispatch
 * thêm) → chạy → phục hồi snapshot trong `finally`. Route `POST /schedule/:id/run`
 * đã chặn 409 khi job còn lượt 'running' để đóng cửa sổ với lượt ĐÃ dispatch
 * trước lúc bấm. Cột phục hồi chỉ gồm cột `runScheduledJob` có thể đổi
 * (`run_count`, `next_run_at`, `last_*`, `delivery_attempts`, `enabled`).
 */

import { getDb } from "../db/index.js";
import { listRuns, type JobRun } from "./job-run-log-store.js";
import { runScheduledJob } from "./run-scheduled-job.js";
import type { ScheduledJob } from "./scheduled-job-store.js";

type BookkeepingRow = {
  run_count: number;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  delivery_attempts: number;
};

/**
 * Chạy thử 1 job NGAY - gửi thật, tính vào trần ngày, để lại run log thật,
 * nhưng KHÔNG đổi bất kỳ cột "lịch thật" nào trên `scheduled_jobs`. Trả về
 * dòng lịch sử vừa ghi (nếu có) để route trả kết quả cho web.
 */
export async function runScheduledJobTrial(job: ScheduledJob): Promise<JobRun | undefined> {
  const db = getDb();
  const before = await db.get<BookkeepingRow>(
    "SELECT run_count, enabled, next_run_at, last_run_at, last_status, last_error, delivery_attempts FROM scheduled_jobs WHERE id = ?",
    [job.id],
  );
  // Job đã bị xoá ngay trước lúc snapshot (cực hiếm) - không có gì để giành
  // hay phục hồi, cứ chạy thẳng qua runScheduledJob (nó tự no-op an toàn).
  if (!before) {
    await runScheduledJob(job, { late: false, scheduledFor: job.nextRunAt ?? new Date().toISOString(), now: new Date() });
    return (await listRuns(job.id, 1))[0];
  }

  await db.run("UPDATE scheduled_jobs SET next_run_at = NULL WHERE id = ?", [job.id]);
  try {
    await runScheduledJob(job, {
      late: false,
      scheduledFor: job.nextRunAt ?? new Date().toISOString(),
      now: new Date(),
    });
  } finally {
    // finally, không phải sau await: job vẫn phải được TRẢ LẠI, không kẹt vĩnh
    // viễn ở next_run_at=NULL kể cả khi có lỗi bất ngờ.
    await db.run(
      `UPDATE scheduled_jobs
       SET run_count = ?, enabled = ?, next_run_at = ?, last_run_at = ?, last_status = ?, last_error = ?,
           delivery_attempts = ?
       WHERE id = ?`,
      [
        before.run_count,
        before.enabled,
        before.next_run_at,
        before.last_run_at,
        before.last_status,
        before.last_error,
        before.delivery_attempts,
        job.id,
      ],
    );
  }

  return (await listRuns(job.id, 1))[0];
}
