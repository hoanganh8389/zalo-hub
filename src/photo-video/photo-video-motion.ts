/**
 * Bizcity Central Brain - chế độ "chuyển động AI" của video từ ảnh: mỗi ảnh → một đoạn PiAPI image-to-video (PHASE-0.111 S111-B6, doc 00 §4).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md; LICENSE.
 *
 * MỘT lượt gọi `stepMotion` = một nhịp: hỏi các đoạn đang chạy, tải đoạn xong, mở thêm đoạn mới (tối đa MOTION_PARALLEL cùng lúc). Trạng thái nằm trong `params.motion`
 * (DB) ⇒ cell khởi động lại vẫn chạy tiếp, không tạo lại đoạn đã có `taskId`. Mọi phụ thuộc mạng/đĩa được TIÊM (`MotionDeps`).
 *
 * Tiền (quyết định chủ 2026-10-15): sổ cái token của cell ghi theo từng đoạn NGAY KHI PiAPI nhận việc (như cổng cell: nhà cung cấp không hoàn khi hỏng ⇒ cell không ghi hoàn,
 * Hub quyết theo chính sách ví); Hub đã "mở" trước đó bằng hạn mức `create_video` ở bước gọi tool. Đoạn nào hỏng ⇒ ảnh đó rơi về zoom, việc vẫn ra video.
 */
// [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6 — new file.

import type { NormalizedStatus, PiapiTaskBody } from "../llm-gateway/ops/piapi-client.js";
import type { MotionClip, MotionState, PhotoVideoJob } from "./photo-video-store.js";

export const MOTION_MODEL = "kling/v1-5/i2v-standard";
export const MOTION_PARALLEL = 3;
/** một đoạn quá thời gian này kể từ lúc gửi ⇒ bỏ (rơi về zoom) */
export const MOTION_CLIP_TIMEOUT_MS = 12 * 60_000;
export const MOTION_MAX_POLL_FAILS = 8;
export const MOTION_MAX_CLIP_BYTES = 100_000_000;
/** trần số đoạn 5 s tính tiền cho MỘT việc (10 ảnh × 10 s = 20) */
export const MOTION_MAX_SEGMENTS = 20;
/** nhịp hỏi lại (ms) */
export const MOTION_POLL_MS = 8_000;

/** Lời nhắc chuyển động chung (tiếng Anh, không chứa lời người dùng ⇒ không lộ nội dung riêng cho nhà cung cấp ngoài ảnh) */
export const MOTION_PROMPT = "Subtle natural motion, gentle slow camera movement, cinematic and realistic; keep the people, objects and composition unchanged.";

export type MotionDeps = {
  ready: () => boolean;
  now: () => number;
  /** đường dẫn tuyệt đối an toàn của ảnh (null nếu ngoài kho media) */
  resolveImage: (relPath: string) => string | null;
  /** đưa ảnh lên URL công khai (PiAPI ephemeral) */
  uploadImage: (absPath: string) => Promise<string>;
  create: (body: PiapiTaskBody) => Promise<{ task_id: string }>;
  get: (taskId: string) => Promise<NormalizedStatus>;
  /** tải MP4 về `dest`, trả số byte; NÉM khi lỗi / quá cỡ */
  download: (url: string, dest: string, maxBytes: number) => Promise<number>;
  clipPath: (jobId: string, idx: number) => string;
  /** ghi sổ cái: 1 đơn vị `segment` = 5 s. Không ném. */
  meter: (job: PhotoVideoJob, clip: MotionClip) => Promise<void>;
  buildBody: (model: string, imageUrl: string, seconds: 5 | 10) => PiapiTaskBody;
};

/** 5 s nếu lời ≤ 5 s, ngược lại 10 s (Kling chỉ nhận 5 hoặc 10) */
export const clipSecondsOf = (lineSeconds: number): 5 | 10 => (lineSeconds <= 5.4 ? 5 : 10);

export function newMotionState(durations: readonly number[], model = MOTION_MODEL): MotionState {
  return { model, clips: durations.map((d, idx) => ({ idx, seconds: clipSecondsOf(d), state: "pending" as const })) };
}

/** Số đoạn 5 s sẽ tính tiền nếu mọi đoạn thành công */
export const motionSegments = (state: Pick<MotionState, "clips">): number => state.clips.reduce((a, c) => a + c.seconds / 5, 0);

const settled = (c: MotionClip): boolean => c.state === "done" || c.state === "failed";
const errCode = (err: unknown): string => String((err as { code?: string })?.code ?? "error").slice(0, 40);

export type MotionStepResult = { motion: MotionState; /** true khi mọi đoạn đã xong hoặc đã bỏ */ finished: boolean; done: number; failed: number };

/** Một nhịp. Không ném. Trả trạng thái mới (chưa ghi DB — runner ghi). */
export async function stepMotion(job: PhotoVideoJob, md: MotionDeps): Promise<MotionStepResult> {
  const prev = job.params.motion;
  if (!prev) return { motion: { model: MOTION_MODEL, clips: [], done: true }, finished: true, done: 0, failed: 0 };
  const clips: MotionClip[] = prev.clips.map((c) => ({ ...c }));
  const now = md.now();

  if (!md.ready()) {
    for (const c of clips) if (!settled(c) && !c.taskId) Object.assign(c, { state: "failed", err: "not_ready" });
  }

  // 1. đoạn đang chạy: hỏi trạng thái
  for (const c of clips) {
    if (c.state !== "running" || !c.taskId) continue;
    if (c.startedAt && now - c.startedAt > MOTION_CLIP_TIMEOUT_MS) {
      Object.assign(c, { state: "failed", err: "timeout" });
      continue;
    }
    try {
      const s = await md.get(c.taskId);
      c.pollFails = 0;
      if (s.status === "completed") {
        if (!s.video_url) {
          Object.assign(c, { state: "failed", err: "no_video_url" });
          continue;
        }
        try {
          const dest = md.clipPath(job.jobId, c.idx);
          await md.download(s.video_url, dest, MOTION_MAX_CLIP_BYTES);
          Object.assign(c, { state: "done", file: dest });
        } catch (err) {
          Object.assign(c, { state: "failed", err: `download_${errCode(err)}` });
        }
      } else if (s.status === "failed") {
        Object.assign(c, { state: "failed", err: "provider_failed" });
      }
    } catch (err) {
      c.pollFails = (c.pollFails ?? 0) + 1;
      if (c.pollFails >= MOTION_MAX_POLL_FAILS) Object.assign(c, { state: "failed", err: `poll_${errCode(err)}` });
    }
  }

  // 2. mở thêm đoạn mới, tối đa MOTION_PARALLEL đang chạy
  let running = clips.filter((c) => c.state === "running").length;
  for (const c of clips) {
    if (running >= MOTION_PARALLEL) break;
    if (c.state !== "pending") continue;
    const img = job.images[c.idx];
    const abs = img ? md.resolveImage(img.relPath) : null;
    if (!abs) {
      Object.assign(c, { state: "failed", err: "image_missing" });
      continue;
    }
    try {
      const url = await md.uploadImage(abs);
      const created = await md.create(md.buildBody(prev.model, url, c.seconds));
      Object.assign(c, { state: "running", taskId: created.task_id, startedAt: now });
      running += 1;
      // PiAPI đã nhận việc ⇒ ghi sổ ngay (callId theo job+đoạn ⇒ INSERT trùng bị bỏ)
      await md.meter(job, c).catch(() => undefined);
      c.billed = true;
    } catch (err) {
      Object.assign(c, { state: "failed", err: `create_${errCode(err)}` });
    }
  }

  const finished = clips.every(settled);
  return {
    motion: { model: prev.model, clips, ...(finished ? { done: true } : {}) },
    finished,
    done: clips.filter((c) => c.state === "done").length,
    failed: clips.filter((c) => c.state === "failed").length,
  };
}

/** Tên file đoạn chuyển động đã tải của ảnh `idx` (null nếu ảnh đó không có đoạn dùng được) */
export function motionFileOf(job: Pick<PhotoVideoJob, "params">, idx: number): string | null {
  const c = job.params.motion?.clips.find((x) => x.idx === idx);
  return c && c.state === "done" && c.file ? c.file : null;
}

/** Mọi đường dẫn đoạn đã tải của việc (để dọn) */
export const motionFilesOf = (job: Pick<PhotoVideoJob, "params">): string[] => (job.params.motion?.clips ?? []).flatMap((c) => (c.file ? [c.file] : []));
