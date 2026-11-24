/**
 * Bizcity Central Brain - sổ việc "video từ ảnh Zalo": bảng `photo_video_jobs` (PHASE-0.110 S110-B3, doc 30 §3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Luật L1 (như harness): dòng `queued` ghi TRƯỚC mọi lời gọi mạng. Không nội dung ảnh, không UID, không số điện thoại.
 * Một việc đang chạy mỗi thread; một việc dựng mỗi cell (MoneyPrinter `max_concurrent_tasks=1`).
 */
// [2026-10-14 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — new file.

import { randomBytes } from "node:crypto";
import { getDb, nowIso } from "../db/index.js";

/**
 * queued    → vừa nhận, chưa upload
 * uploaded  → ảnh đã lên MoneyPrinter (`mp_files_json`)
 * rendering → đã tạo task (`mp_task_id`), đang thăm dò
 * rendered  → MoneyPrinter báo xong, chưa tải
 * fetched   → MP4 đã tải về đĩa cell (`output_path`)
 * delivered → đã gửi Zalo (file hoặc link)
 * synced    → đã báo web (hoặc bỏ qua theo cờ)  — trạng thái cuối khi dọn
 * done      → đã dọn task + file tạm
 * failed    → hết thử lại / lỗi không thể thử lại (đã báo người dùng)
 */
export type PhotoVideoStatus = "queued" | "uploaded" | "rendering" | "rendered" | "fetched" | "delivered" | "synced" | "done" | "failed";
export const PHOTO_VIDEO_TERMINAL: readonly PhotoVideoStatus[] = ["done", "failed"];
export const PHOTO_VIDEO_ACTIVE: readonly PhotoVideoStatus[] = ["queued", "uploaded", "rendering", "rendered", "fetched", "delivered", "synced"];

/** [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6: một đoạn chuyển động AI (PiAPI i2v) của MỘT ảnh. `file` = MP4 đã tải về đĩa cell (xoá khi dọn việc). */
export type MotionClip = { idx: number; seconds: 5 | 10; state: "pending" | "running" | "done" | "failed"; taskId?: string; startedAt?: number; billed?: boolean; pollFails?: number; file?: string; err?: string };
export type MotionState = { model: string; clips: MotionClip[]; done?: boolean };

export type PhotoVideoImage = { relPath: string; width: number; height: number };

export type PhotoVideoJob = {
  jobId: string;
  tenantId: number;
  accountId: string;
  userHash: string;
  traceId: string;
  status: PhotoVideoStatus;
  images: PhotoVideoImage[];
  mpFiles: string[];
  script: string;
  subject: string;
  /**
   * `lines`/`durations` ([2026-10-15 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B2): lời thoại MỖI ẢNH MỘT DÒNG và thời lượng (giây) riêng từng ảnh, cùng thứ tự `images`. Vắng (việc cũ của 0.110) ⇒ dựng một kịch bản + `clipDuration` chung.
   * `keptIdx`: chỉ số các ảnh đã upload được lên MoneyPrinter (ảnh hỏng/bị từ chối bị bỏ ⇒ dòng + thời lượng của nó cũng bỏ theo), ghi sau bước upload.
   */
  params: { clipDuration: number; voice: "female" | "male"; aspect: "9:16" | "16:9" | "1:1"; skippedNote: string; lines?: string[]; durations?: number[]; keptIdx?: number[]; motion?: MotionState; marks?: Partial<Record<"motion_done" | "uploaded" | "render_start" | "rendered" | "fetched" | "delivered", number>> };
  mpTaskId: string;
  attempts: number;
  requeues: number;
  failedStage: string;
  lastError: string;
  warnings: string[];
  outputPath: string;
  outputBytes: number;
  cellMediaId: string;
  deliveredVia: "" | "file" | "link";
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

type Row = {
  job_id: string; tenant_id: number; account_id: string; user_hash: string; trace_id: string; status: PhotoVideoStatus; images_json: string; mp_files_json: string;
  script: string; subject: string; params_json: string; mp_task_id: string; attempts: number; requeues: number; failed_stage: string; last_error: string;
  warnings_json: string; output_path: string; output_bytes: number; cell_media_id: string; delivered_via: string; next_run_at: string;
  created_at: string; updated_at: string; started_at: string | null; finished_at: string | null;
};

function parse<T>(s: string, fallback: T): T {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
}

function map(r: Row): PhotoVideoJob {
  const p = parse<Partial<PhotoVideoJob["params"]>>(r.params_json, {});
  return {
    jobId: r.job_id,
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    userHash: r.user_hash,
    traceId: r.trace_id,
    status: r.status,
    images: parse<PhotoVideoImage[]>(r.images_json, []),
    mpFiles: parse<string[]>(r.mp_files_json, []),
    script: r.script,
    subject: r.subject,
    params: {
      clipDuration: Number(p.clipDuration ?? 5),
      voice: p.voice === "male" ? "male" : "female",
      aspect: p.aspect === "16:9" || p.aspect === "1:1" ? p.aspect : "9:16",
      skippedNote: String(p.skippedNote ?? ""),
      ...(Array.isArray(p.lines) ? { lines: p.lines.map(String) } : {}),
      ...(Array.isArray(p.durations) ? { durations: p.durations.map(Number) } : {}),
      ...(Array.isArray(p.keptIdx) ? { keptIdx: p.keptIdx.map(Number) } : {}),
      ...(p.motion && typeof p.motion === "object" && Array.isArray(p.motion.clips) ? { motion: p.motion } : {}),
      ...(p.marks && typeof p.marks === "object" ? { marks: p.marks } : {}),
    },
    mpTaskId: r.mp_task_id,
    attempts: Number(r.attempts),
    requeues: Number(r.requeues),
    failedStage: r.failed_stage,
    lastError: r.last_error,
    warnings: parse<string[]>(r.warnings_json, []),
    outputPath: r.output_path,
    outputBytes: Number(r.output_bytes),
    cellMediaId: r.cell_media_id,
    deliveredVia: r.delivered_via === "file" ? "file" : r.delivered_via === "link" ? "link" : "",
    nextRunAt: r.next_run_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

export function newPhotoVideoJobId(now = Date.now()): string {
  return `pv_${now.toString(36)}${randomBytes(5).toString("hex")}`;
}

export type NewPhotoVideoJob = {
  tenantId: number;
  accountId: string;
  userHash?: string;
  traceId?: string;
  images: PhotoVideoImage[];
  script: string;
  subject: string;
  params: PhotoVideoJob["params"];
};

/** L1: ghi dòng việc TRƯỚC mọi lời gọi mạng */
export async function createPhotoVideoJob(input: NewPhotoVideoJob, at: string = nowIso()): Promise<PhotoVideoJob> {
  const jobId = newPhotoVideoJobId();
  await getDb().run(
    `INSERT INTO photo_video_jobs (job_id, tenant_id, account_id, user_hash, trace_id, status, images_json, mp_files_json, script, subject, params_json, warnings_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, '[]', ?, ?, ?, '[]', ?, ?)`,
    [jobId, input.tenantId, input.accountId, input.userHash ?? "", (input.traceId ?? "").slice(0, 64), JSON.stringify(input.images), input.script, input.subject.slice(0, 255), JSON.stringify(input.params), at, at],
  );
  return (await getPhotoVideoJob(jobId)) as PhotoVideoJob;
}

export async function getPhotoVideoJob(jobId: string): Promise<PhotoVideoJob | null> {
  const r = await getDb().get<Row>("SELECT * FROM photo_video_jobs WHERE job_id = ?", [jobId]);
  return r ? map(r) : null;
}

/** Việc còn sống của một thread (≤ 1 theo luật tool): để tool không tạo việc thứ hai và để báo "đang dựng" */
export async function activePhotoVideoJobOf(tenantId: number, accountId: string): Promise<PhotoVideoJob | null> {
  const r = await getDb().get<Row>(
    `SELECT * FROM photo_video_jobs WHERE tenant_id = ? AND account_id = ? AND status IN ('queued','uploaded','rendering','rendered','fetched','delivered','synced') ORDER BY created_at DESC LIMIT 1`,
    [tenantId, accountId],
  );
  return r ? map(r) : null;
}

/** Mốc "ảnh trước mốc này đã dùng rồi": thời điểm tạo việc gần nhất (kể cả việc đã xong/hỏng) của account — ms epoch, 0 nếu chưa có */
export async function lastPhotoVideoJobMs(tenantId: number, accountId: string): Promise<number> {
  const r = await getDb().get<{ created_at: string }>("SELECT created_at FROM photo_video_jobs WHERE tenant_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT 1", [tenantId, accountId]);
  const t = r ? Date.parse(r.created_at) : 0;
  return Number.isFinite(t) ? t : 0;
}

/** Việc cần chạy bước tiếp (đến hạn, chưa kết thúc); cũ nhất trước. Một cell dựng một việc mỗi lần ⇒ runner lấy 1 việc. */
export async function nextRunnablePhotoVideoJob(now: string = nowIso()): Promise<PhotoVideoJob | null> {
  const r = await getDb().get<Row>(
    `SELECT * FROM photo_video_jobs WHERE status IN ('queued','uploaded','rendering','rendered','fetched','delivered','synced') AND (next_run_at = '' OR next_run_at <= ?) ORDER BY created_at ASC LIMIT 1`,
    [now],
  );
  return r ? map(r) : null;
}

export type PhotoVideoPatch = Partial<{
  /** [2026-10-15 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B2: ghi lại `params` (vd `keptIdx` sau upload) — đọc-sửa-ghi do người gọi lo */
  params: PhotoVideoJob["params"];
  status: PhotoVideoStatus;
  mpFiles: string[];
  mpTaskId: string;
  attempts: number;
  requeues: number;
  failedStage: string;
  lastError: string;
  warnings: string[];
  outputPath: string;
  outputBytes: number;
  cellMediaId: string;
  deliveredVia: "" | "file" | "link";
  nextRunAt: string;
  startedAt: string;
  finishedAt: string;
}>;

const COLS: Record<keyof PhotoVideoPatch, string> = {
  params: "params_json", status: "status", mpFiles: "mp_files_json", mpTaskId: "mp_task_id", attempts: "attempts", requeues: "requeues", failedStage: "failed_stage", lastError: "last_error",
  warnings: "warnings_json", outputPath: "output_path", outputBytes: "output_bytes", cellMediaId: "cell_media_id", deliveredVia: "delivered_via", nextRunAt: "next_run_at",
  startedAt: "started_at", finishedAt: "finished_at",
};

export async function updatePhotoVideoJob(jobId: string, patch: PhotoVideoPatch, at: string = nowIso()): Promise<void> {
  const sets: string[] = ["updated_at = ?"];
  const vals: unknown[] = [at];
  for (const key of Object.keys(patch) as (keyof PhotoVideoPatch)[]) {
    const v = patch[key];
    if (v === undefined) continue;
    sets.push(`${COLS[key]} = ?`);
    vals.push(key === "mpFiles" || key === "warnings" || key === "params" ? JSON.stringify(v) : key === "lastError" ? String(v).slice(0, 255) : v);
  }
  vals.push(jobId);
  await getDb().run(`UPDATE photo_video_jobs SET ${sets.join(", ")} WHERE job_id = ?`, vals as never[]);
}

/** Số việc đang chiếm MÁY DỰNG (đã upload / đang dựng / chờ tải) ngoài `excludeJobId`: runner chỉ cho MỘT việc dựng mỗi lần (MoneyPrinter `max_concurrent_tasks=1`, máy dùng chung) */
export async function countRenderingPhotoVideoJobs(excludeJobId = ""): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM photo_video_jobs WHERE status IN ('uploaded','rendering','rendered') AND job_id <> ?", [excludeJobId]);
  return Number(r?.n ?? 0);
}

/** Số việc còn sống ĐÃ tạo trước `job` (cũ hơn) - để tin nhận việc nói "đang có N video dựng trước" */
export async function countActiveBefore(createdAt: string): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM photo_video_jobs WHERE status IN ('queued','uploaded','rendering','rendered') AND created_at < ?", [createdAt]);
  return Number(r?.n ?? 0);
}

/** Dọn dòng việc đã kết thúc quá `keepDays` ngày. Trả số dòng đã xoá. */
export async function pruneOldPhotoVideoJobs(keepDays: number, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - keepDays * 86_400_000).toISOString();
  const r = await getDb().run("DELETE FROM photo_video_jobs WHERE status IN ('done','failed') AND updated_at < ?", [cutoff]);
  return r.changes;
}

/** Sau khi cell khởi động lại: việc `rendering` giữ nguyên (MoneyPrinter còn task hay đã mất sẽ lộ ở lần hỏi sau); chỉ đặt lại `next_run_at` để chạy ngay. */
export async function wakePhotoVideoJobsAfterRestart(): Promise<number> {
  const r = await getDb().run("UPDATE photo_video_jobs SET next_run_at = '' WHERE status IN ('queued','uploaded','rendering','rendered','fetched','delivered','synced')");
  return r.changes;
}
