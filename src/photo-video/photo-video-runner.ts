/**
 * Bizcity Central Brain - bộ chạy nền việc "video từ ảnh Zalo": máy trạng thái upload → dựng → tải → giao → dọn (PHASE-0.110 S110-B6, doc 30 §1, §7).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * MỘT bước mỗi lần gọi `stepPhotoVideoJob` (ghi trạng thái TRƯỚC khi sang bước kế) ⇒ cell khởi động lại ở bất kỳ đâu vẫn chạy tiếp từ dòng DB.
 * Một việc chiếm máy dựng mỗi lần (MoneyPrinter `max_concurrent_tasks=1`, máy dùng chung với site). Mọi phụ thuộc mạng/Zalo/đĩa được TIÊM (`PhotoVideoDeps`)
 * để test không cần MoneyPrinter, không gửi Zalo thật. Không ném lỗi ra ngoài `photoVideoTick`.
 *
 * Lỗi: thử lại 2 lần (60 s, 180 s) với lỗi thử lại được (máy dựng tắt/bận/5xx); `queue_full` chỉ đợi 60 s, không tính lần; 404 ở bước dựng (MoneyPrinter
 * khởi động lại ⇒ task ở bộ nhớ mất) ⇒ upload + tạo lại MỘT lần. Lỗi không thử lại được (sai khoá, ảnh không dùng được) ⇒ failed + báo người dùng, KHÔNG trừ lượt.
 */
// [2026-10-14 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B6 — new file.

import { MoneyPrinterError, type MoneyPrinterClient } from "../video/moneyprinter-client.js";
import { createLogger } from "../shared/logger.js";
import { CLIP_MAX_S, MIN_IMAGES, buildMoneyPrinterBody, withTail } from "./photo-video-plan.js";
import {
  countRenderingPhotoVideoJobs,
  getPhotoVideoJob,
  nextRunnablePhotoVideoJob,
  updatePhotoVideoJob,
  type PhotoVideoJob,
  type PhotoVideoPatch,
} from "./photo-video-store.js";
import { failureKindOf, failureText, fileCaption, linkText, tooBigNoLinkText } from "./photo-video-text.js";
import type { WebSyncResult } from "./photo-video-event.js";
import { withMark } from "./photo-video-measure.js";
import { MOTION_POLL_MS, motionFileOf, motionFilesOf, stepMotion, type MotionDeps } from "./photo-video-motion.js";

const log = createLogger("photo-video");

export type PhotoVideoRunnerConfig = {
  /** trần cả một việc (tạo → giao), ms */
  timeoutMs: number;
  /** quá cỡ này ⇒ gửi LINK thay vì file (D110-11) */
  zaloMaxBytes: number;
  /** quá cỡ này ⇒ không tải về (bảo vệ đĩa cell) */
  downloadMaxBytes: number;
  /** nhịp hỏi MoneyPrinter, ms */
  pollMs: number;
  /** số lần thử trước khi failed */
  maxAttempts: number;
};

export const DEFAULT_RUNNER_CONFIG: PhotoVideoRunnerConfig = { timeoutMs: 2_400_000, zaloMaxBytes: 25_000_000, downloadMaxBytes: 200_000_000, pollMs: 5_000, maxAttempts: 3 };

/** Độ trễ giữa các lần thử lại (giây) theo số lần đã thử */
export const RETRY_DELAYS_S = [60, 180] as const;

export type PhotoVideoDeps = {
  client: MoneyPrinterClient;
  now: () => number;
  cfg: PhotoVideoRunnerConfig;
  /** đường dẫn tuyệt đối an toàn của ảnh (null nếu ngoài `DATA_DIR/media`) */
  resolveImage: (relPath: string) => string | null;
  tmpPath: (jobId: string) => string;
  rmFile: (p: string) => Promise<void>;
  /** lưu bản sao vào kho cell-chat-media + xếp event lên web (có thể bỏ qua theo cờ/tenant) */
  sync: (job: PhotoVideoJob, filePath: string) => Promise<WebSyncResult>;
  /** link web ổn định của video đã lưu (null khi site chưa có/không hợp lệ) */
  siteLink: (job: PhotoVideoJob, mediaId: string) => Promise<string | null>;
  /** gửi file MP4 vào chat chủ; NÉM khi lỗi. Idempotent theo job (claimOutbound) ở bản thật. */
  sendFile: (job: PhotoVideoJob, filePath: string, caption: string) => Promise<void>;
  /** gửi tin chữ cho chủ (best-effort, không ném) */
  sendText: (job: PhotoVideoJob, text: string) => Promise<void>;
  /** ghi `tool_usage` khi đã GIAO (không ném) */
  meter: (job: PhotoVideoJob) => Promise<void>;
  /** chế độ chuyển động AI (PHASE-0.111 S111-B6); vắng ⇒ việc có `params.motion` chạy như slide thường */
  motion?: MotionDeps;
};

const iso = (ms: number): string => new Date(ms).toISOString();
const retryable = (err: unknown): boolean => !(err instanceof MoneyPrinterError) || err.retryable;
const codeOf = (err: unknown): string => (err instanceof MoneyPrinterError ? err.code : "unknown");

/** Zalo từ chối vì cỡ tệp? (nhận diện theo lời lỗi; sai thì hậu quả chỉ là thử lại thay vì gửi link) */
export function looksLikeSizeRefusal(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err);
  return /(size|too big|too large|exceed|limit|lớn|dung lượng|file_size|max_size)/i.test(m);
}

async function patch(job: PhotoVideoJob, p: PhotoVideoPatch): Promise<void> {
  await updatePhotoVideoJob(job.jobId, p);
}

async function cleanupArtifacts(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  if (job.mpTaskId) await deps.client.deleteTask(job.mpTaskId).catch(() => undefined);
  if (job.outputPath) await deps.rmFile(job.outputPath).catch(() => undefined);
  for (const f of motionFilesOf(job)) await deps.rmFile(f).catch(() => undefined);
}

/** Kết thúc hỏng: ghi trạng thái, dọn, nói với chủ MỘT lần (trừ khi đã nói rồi `silent`). Không ném. */
async function failJob(job: PhotoVideoJob, deps: PhotoVideoDeps, stage: string, code: string, detail = "", silent = false): Promise<void> {
  try {
    await patch(job, { status: "failed", failedStage: stage, lastError: detail ? `${code}: ${detail}` : code, finishedAt: iso(deps.now()), outputPath: "" });
    await cleanupArtifacts(job, deps);
    if (!silent) await deps.sendText(job, failureText(failureKindOf(stage, code)));
    log.warn({ jobId: job.jobId, tenantId: job.tenantId, stage, code }, "việc video từ ảnh thất bại");
  } catch (err) {
    log.warn({ jobId: job.jobId, err: String((err as Error)?.message ?? err).slice(0, 100) }, "ghi việc hỏng lỗi");
  }
}

/** Xử lý lỗi của một bước: không thử lại được ⇒ failed; thử lại được ⇒ hẹn lần sau hoặc failed khi hết lượt. */
async function onStepError(job: PhotoVideoJob, deps: PhotoVideoDeps, stage: string, err: unknown): Promise<void> {
  const code = codeOf(err);
  const detail = String((err as Error)?.message ?? err).slice(0, 120);
  if (err instanceof MoneyPrinterError && err.code === "queue_full") {
    await patch(job, { nextRunAt: iso(deps.now() + 60_000), lastError: "queue_full" });
    return;
  }
  if (!retryable(err)) {
    await failJob(job, deps, stage, code === "unauthorized" ? "config" : code, detail);
    return;
  }
  const attempts = job.attempts + 1;
  if (attempts >= deps.cfg.maxAttempts) {
    await failJob(job, deps, stage, code, detail);
    return;
  }
  const delayS = RETRY_DELAYS_S[Math.min(attempts - 1, RETRY_DELAYS_S.length - 1)]!;
  await patch(job, { attempts, lastError: detail, nextRunAt: iso(deps.now() + delayS * 1000) });
  log.info({ jobId: job.jobId, stage, attempts, delayS }, "việc video từ ảnh sẽ thử lại");
}

/**
 * Chạy MỘT bước của việc theo `status`. Mọi chuyển trạng thái được GHI trước khi trả về. Không ném.
 */
/**
 * [2026-10-15 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B2: trần thời gian của MỘT việc = max(trần cấu hình, 10 phút + 4 phút × số ảnh). Đo 2026-10-14: ~3–4 phút/ảnh (ảnh 1920×2560) ⇒ 10 ảnh ≈ 25–40 phút;
 * trần cố định 40 phút sát nút với 10 ảnh. Công thức cho 10 ảnh = 50 phút; 3 ảnh = 22 phút (nhưng không thấp hơn trần cấu hình).
 */
export function jobTimeoutMs(job: Pick<PhotoVideoJob, "images"> & Partial<Pick<PhotoVideoJob, "params">>, cfg: Pick<PhotoVideoRunnerConfig, "timeoutMs">): number {
  // chế độ chuyển động AI: + đợi PiAPI (≤ 3 đoạn song song, mỗi đoạn tới 12 phút) ⇒ cộng 30 phút
  const motionMs = "params" in job && (job as Pick<PhotoVideoJob, "params">).params?.motion ? 30 * 60_000 : 0;
  return Math.max(cfg.timeoutMs, 600_000 + 240_000 * Math.max(1, job.images.length)) + motionMs;
}

export async function stepPhotoVideoJob(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  const age = deps.now() - Date.parse(job.createdAt);
  const beforeDelivery = job.status === "queued" || job.status === "uploaded" || job.status === "rendering" || job.status === "rendered" || job.status === "fetched";
  const limitMs = jobTimeoutMs(job, deps.cfg);
  if (beforeDelivery && Number.isFinite(age) && age > limitMs) {
    await failJob(job, deps, "timeout", "timeout", `quá ${Math.round(limitMs / 1000)}s`);
    return;
  }
  try {
    switch (job.status) {
      case "queued":
        return await stepQueued(job, deps);
      case "uploaded":
        return await stepUploaded(job, deps);
      case "rendering":
        return await stepRendering(job, deps);
      case "rendered":
        return await stepRendered(job, deps);
      case "fetched":
        return await stepFetched(job, deps);
      case "delivered":
      case "synced":
        return await stepDelivered(job, deps);
      default:
        return;
    }
  } catch (err) {
    await onStepError(job, deps, job.status, err);
  }
}

async function stepQueued(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  // [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6: chế độ chuyển động AI — làm xong các đoạn PiAPI TRƯỚC (không chiếm máy dựng), rồi mới sang upload như thường
  const motion = job.params.motion;
  if (motion && !motion.done) {
    if (!deps.motion) {
      await patch(job, { params: { ...job.params, motion: { ...motion, done: true } }, warnings: [...job.warnings, "chuyen_dong_ai_tat"] });
      return;
    }
    const r = await stepMotion(job, deps.motion);
    const warnings = r.finished ? [...job.warnings, `chuyen_dong_ai_${r.done}/${r.motion.clips.length}`] : job.warnings;
    await patch(job, { params: r.finished ? withMark({ ...job.params, motion: r.motion }, "motion_done", deps.now()) : { ...job.params, motion: r.motion }, warnings, nextRunAt: iso(deps.now() + (r.finished ? 0 : MOTION_POLL_MS)) });
    return;
  }
  // một việc chiếm máy dựng mỗi lần: có việc khác đang dựng ⇒ chờ (không tính lần thử)
  if ((await countRenderingPhotoVideoJobs(job.jobId)) > 0) {
    await patch(job, { nextRunAt: iso(deps.now() + 15_000) });
    return;
  }
  const files: string[] = [];
  const kept: number[] = [];
  const warnings = [...job.warnings];
  for (const [i, img] of job.images.entries()) {
    const abs = deps.resolveImage(img.relPath);
    if (!abs) {
      warnings.push(`anh_${i + 1}_khong_hop_le`);
      continue;
    }
    try {
      // ảnh có đoạn chuyển động AI dùng được ⇒ đưa ĐOẠN lên làm cảnh; đoạn bị MoneyPrinter từ chối ⇒ rơi về ảnh tĩnh
      const clip = motionFileOf(job, i);
      let name = "";
      if (clip) {
        try {
          name = await deps.client.uploadMaterial(clip);
        } catch (e) {
          if (!(e instanceof MoneyPrinterError && e.code === "bad_request")) throw e;
          warnings.push(`doan_${i + 1}_bi_tu_choi`);
        }
      }
      files.push(name || (await deps.client.uploadMaterial(abs)));
      kept.push(i);
    } catch (err) {
      // một ảnh MoneyPrinter từ chối (sai định dạng/nội dung) ⇒ bỏ ảnh đó; còn lại (máy tắt, sai khoá…) ⇒ để onStepError quyết
      if (err instanceof MoneyPrinterError && err.code === "bad_request") {
        warnings.push(`anh_${i + 1}_bi_tu_choi`);
        continue;
      }
      throw err;
    }
  }
  if (files.length < MIN_IMAGES) {
    await failJob(job, deps, "upload", "not_enough_images", `${files.length}/${job.images.length} ảnh dùng được`);
    return;
  }
  await patch(job, { status: "uploaded", mpFiles: files, params: withMark({ ...job.params, keptIdx: kept }, "uploaded", deps.now()), warnings, attempts: 0, nextRunAt: "", startedAt: iso(deps.now()) });
}

/**
 * [2026-10-15 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B2 (D111-1/D111-2): việc có `lines` + `durations` ⇒ chỉ giữ dòng/thời lượng của các ảnh ĐÃ upload (`keptIdx`), kịch bản = các dòng đó, `video_clip_duration` = thời lượng lớn nhất
 * (trần mỗi cảnh của MoneyPrinter, để không cắt cảnh nào). Việc cũ (0.110: một kịch bản) ⇒ như trước. Thuần.
 */
export function bodyInputOf(job: PhotoVideoJob): Parameters<typeof buildMoneyPrinterBody>[0] {
  const { lines, durations, keptIdx } = job.params;
  if (lines && durations && lines.length === job.images.length && durations.length === job.images.length) {
    const idx = keptIdx && keptIdx.length === job.mpFiles.length ? keptIdx : job.mpFiles.map((_f, i) => i);
    const keptLines = idx.map((i) => lines[i]!);
    const keptDur = idx.map((i) => durations[i]!);
    const withTailDur = withTail(keptDur);
    return { subject: job.subject, script: keptLines.join("\n"), files: job.mpFiles, clipDuration: Math.min(CLIP_MAX_S, Math.max(...withTailDur)), durations: withTailDur, voice: job.params.voice, aspect: job.params.aspect };
  }
  return { subject: job.subject, script: job.script, files: job.mpFiles, clipDuration: job.params.clipDuration, voice: job.params.voice, aspect: job.params.aspect };
}

async function stepUploaded(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  const body = buildMoneyPrinterBody(bodyInputOf(job));
  const taskId = await deps.client.createTask(body);
  await patch(job, { status: "rendering", params: withMark(job.params, "render_start", deps.now()), mpTaskId: taskId, attempts: 0, nextRunAt: iso(deps.now() + deps.cfg.pollMs) });
}

/** [2026-10-15 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110: số lần hỏi trạng thái hỏng LIÊN TIẾP chịu được trước khi huỷ việc (mỗi lần cách 15 s ≈ 4 phút). Máy dựng bận CPU trả lời chậm là chuyện thường. */
export const MAX_POLL_FAILURES = 16;

async function stepRendering(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  let t: Awaited<ReturnType<MoneyPrinterClient["getTask"]>>;
  try {
    t = await deps.client.getTask(job.mpTaskId);
  } catch (err) {
    // lỗi hỏi thoáng qua (timeout/máy bận/5xx): KHÔNG phải việc hỏng — hẹn lại 15 s; chỉ huỷ khi hỏng liên tiếp MAX_POLL_FAILURES lần
    if (err instanceof MoneyPrinterError && !err.retryable) throw err;
    const attempts = job.attempts + 1;
    if (attempts >= MAX_POLL_FAILURES) {
      await failJob(job, deps, "render", codeOf(err), `hỏi trạng thái hỏng ${attempts} lần liên tiếp`);
      return;
    }
    await patch(job, { attempts, lastError: String((err as Error)?.message ?? err).slice(0, 120), nextRunAt: iso(deps.now() + 15_000) });
    return;
  }
  // hỏi được ⇒ xoá bộ đếm lỗi hỏi (không để lỗi cũ cộng dồn)
  if (job.attempts > 0) await patch(job, { attempts: 0 });
  if (t === null) {
    // MoneyPrinter không còn biết task (khởi động lại ⇒ bộ nhớ mất): làm lại MỘT lần, ảnh upload cũ có thể mất ⇒ upload lại từ kho ảnh của cell
    if (job.requeues >= 1) {
      await failJob(job, deps, "render", "task_lost", "MoneyPrinter mất task hai lần");
      return;
    }
    await patch(job, { status: "queued", requeues: job.requeues + 1, mpTaskId: "", mpFiles: [], attempts: 0, nextRunAt: "" });
    log.warn({ jobId: job.jobId }, "MoneyPrinter mất task — dựng lại một lần");
    return;
  }
  if (t.state === 1) {
    if (!t.hasVideo) {
      await failJob(job, deps, "render", "server", "task xong nhưng không có video");
      return;
    }
    await patch(job, { status: "rendered", params: withMark(job.params, "rendered", deps.now()), warnings: [...job.warnings, ...t.warnings].slice(0, 20), attempts: 0, nextRunAt: "" });
    return;
  }
  if (t.state === -1) {
    await failJob(job, deps, t.failedStage || "render", t.failedStage === "materials" ? "materials" : "render_failed", t.error);
    return;
  }
  await patch(job, { nextRunAt: iso(deps.now() + deps.cfg.pollMs) });
}

async function stepRendered(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  const dest = deps.tmpPath(job.jobId);
  const bytes = await deps.client.download(job.mpTaskId, dest, deps.cfg.downloadMaxBytes);
  await patch(job, { status: "fetched", params: withMark(job.params, "fetched", deps.now()), outputPath: dest, outputBytes: bytes, attempts: 0, nextRunAt: "" });
}

async function stepFetched(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  // 1. đưa lên web TRƯỚC khi gửi: link ổn định cần media id, và lỗi gửi Zalo không làm mất bản đã lưu (idempotent theo job ở event)
  let mediaId = job.cellMediaId;
  if (!mediaId) {
    const s = await deps.sync(job, job.outputPath);
    if (s.ok) {
      mediaId = s.mediaId;
      await patch(job, { cellMediaId: mediaId });
    }
  }
  // 2. đường giao: file nếu vừa cỡ; link khi quá cỡ hoặc Zalo từ chối vì cỡ
  let via: "file" | "link" | "" = "";
  if (job.outputBytes <= deps.cfg.zaloMaxBytes) {
    try {
      await deps.sendFile(job, job.outputPath, fileCaption(job, mediaId !== ""));
      via = "file";
    } catch (err) {
      if (!(looksLikeSizeRefusal(err) && mediaId)) throw err;
    }
  }
  if (via === "") {
    const link = mediaId ? await deps.siteLink(job, mediaId) : null;
    if (link) {
      await deps.sendText(job, linkText(job, link));
      via = "link";
    } else {
      // đã dựng xong nhưng không có đường giao: nói thật rồi kết thúc (không hứa gửi sau)
      await deps.sendText(job, tooBigNoLinkText(job));
      await failJob(job, deps, "deliver", "too_large", "quá cỡ Zalo và không có link web", true);
      return;
    }
  }
  await patch(job, { status: "delivered", params: withMark(job.params, "delivered", deps.now()), deliveredVia: via, attempts: 0, nextRunAt: "" });
}

async function stepDelivered(job: PhotoVideoJob, deps: PhotoVideoDeps): Promise<void> {
  await deps.meter(job).catch(() => undefined);
  await cleanupArtifacts(job, deps);
  await patch(job, { status: "done", outputPath: "", finishedAt: iso(deps.now()) });
}

let ticking = false;

/** Một nhịp: lấy việc đến hạn cũ nhất, chạy một bước. Trả true nếu đã chạy một bước. Không bao giờ ném; không chạy chồng. */
export async function photoVideoTick(deps: PhotoVideoDeps): Promise<boolean> {
  if (ticking) return false;
  ticking = true;
  try {
    const job = await nextRunnablePhotoVideoJob(iso(deps.now()));
    if (!job) return false;
    await stepPhotoVideoJob(job, deps);
    return true;
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhịp photo-video lỗi");
    return false;
  } finally {
    ticking = false;
  }
}

/** Đọc lại trạng thái của một việc (tiện cho test/tool) */
export async function reloadPhotoVideoJob(jobId: string): Promise<PhotoVideoJob | null> {
  return getPhotoVideoJob(jobId);
}
