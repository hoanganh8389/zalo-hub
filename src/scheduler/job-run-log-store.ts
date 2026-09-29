/**
 * Sổ ghi ĐÃ XẢY RA GÌ ở từng lần job lịch hẹn chạy (bảng `scheduled_job_runs`).
 *
 * Khác `scheduled_jobs.last_status` (chỉ nói lần CUỐI): job hỏng 5 lần rồi lần
 * 6 chạy được sẽ trông khoẻ mạnh hoàn hảo nếu không có log riêng kể lại từng
 * lần. `turn_id` nối sang `agent_turns` cho job kind='agent'.
 */

import { getTuning } from "../config/runtime-tuning-settings.js";
import { getDb, nowIso } from "../db/index.js";
import { intParam } from "../db/sql.js";

export type JobRunStatus = "running" | "ok" | "silent" | "skipped" | "error" | "interrupted";

export type JobRun = {
  id: number;
  jobId: string;
  turnId: number | null;
  status: JobRunStatus;
  detail: string;
  deliveredChars: number;
  startedAt: string;
  finishedAt: string | null;
};

type Row = {
  id: number;
  job_id: string;
  turn_id: number | null;
  status: JobRunStatus;
  detail: string;
  delivered_chars: number;
  started_at: string;
  finished_at: string | null;
};

function mapRow(r: Row): JobRun {
  return {
    id: Number(r.id),
    jobId: r.job_id,
    turnId: r.turn_id === null ? null : Number(r.turn_id),
    status: r.status,
    detail: r.detail,
    deliveredChars: Number(r.delivered_chars),
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

/** Mở 1 lượt chạy (status='running') và lấy id NGAY - trước khi job thực sự chạy */
export async function openRun(jobId: string, keep = getTuning("SCHEDULER_RUN_LOG_KEEP")): Promise<number> {
  const db = getDb();
  // tenant_id/account_id chép từ job qua INSERT…SELECT (caller chỉ có jobId)
  const r = await db.run(
    `INSERT INTO scheduled_job_runs (tenant_id, account_id, job_id, status, detail, started_at)
     SELECT COALESCE(j.tenant_id, 0), COALESCE(j.account_id, ''), ?, 'running', '', ?
     FROM (SELECT 1) AS x LEFT JOIN scheduled_jobs j ON j.id = ?`,
    [jobId, nowIso(), jobId],
  );
  const id = r.lastInsertId;
  // Giữ KEEP lượt gần nhất mỗi job - dọn NGAY sau khi ghi. Tính mốc trước vì
  // MySQL không cho subquery trên chính bảng đang DELETE.
  const moc = await db.get<{ id: number }>(
    "SELECT id FROM scheduled_job_runs WHERE job_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?",
    [jobId, intParam(keep, 50)],
  );
  if (moc) await db.run("DELETE FROM scheduled_job_runs WHERE job_id = ? AND id <= ?", [jobId, moc.id]);
  return id;
}

export type FinishRunParams = {
  status: Exclude<JobRunStatus, "running">;
  detail?: string;
  deliveredChars?: number;
  turnId?: number | null;
};

/** Chốt 1 lượt đã mở bằng `openRun` - gọi cả khi lỗi (detail là thông báo lỗi) */
export async function finishRun(runId: number, params: FinishRunParams): Promise<void> {
  await getDb().run(
    "UPDATE scheduled_job_runs SET status = ?, detail = ?, delivered_chars = ?, turn_id = ?, finished_at = ? WHERE id = ?",
    [params.status, params.detail ?? "", params.deliveredChars ?? 0, params.turnId ?? null, nowIso(), runId],
  );
}

/** Lịch sử chạy của 1 job, mới nhất trước - cho drawer lịch sử trên dashboard */
export async function listRuns(jobId: string, limit = 50): Promise<JobRun[]> {
  const rows = await getDb().all<Row>(
    `SELECT id, job_id, turn_id, status, detail, delivered_chars, started_at, finished_at
     FROM scheduled_job_runs WHERE job_id = ? ORDER BY id DESC LIMIT ?`,
    [jobId, intParam(limit, 50)],
  );
  return rows.map(mapRow);
}

/** Job còn 1 lượt CHƯA CHỐT SỔ (status='running') - chặn "Chạy thử ngay" đụng lượt thật */
export async function hasRunningRun(jobId: string): Promise<boolean> {
  const row = await getDb().get("SELECT 1 AS x FROM scheduled_job_runs WHERE job_id = ? AND status = 'running' LIMIT 1", [
    jobId,
  ]);
  return row !== undefined;
}

/** Boot: mọi row còn 'running' là process CŨ bị giết giữa chừng ⇒ 'interrupted'. Trả số dòng đổi. */
export async function interruptStaleRuns(): Promise<number> {
  return (
    await getDb().run("UPDATE scheduled_job_runs SET status = 'interrupted', finished_at = ? WHERE status = 'running'", [
      nowIso(),
    ])
  ).changes;
}
