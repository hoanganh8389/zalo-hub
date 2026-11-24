/**
 * Bizcity Central Brain - bộ đo từng bước của việc "video từ ảnh" (PHASE-0.111, kiểm sổ cái 2026-10-15) - THUẦN.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md; LICENSE for terms.
 *
 * Runner đóng dấu thời điểm (ms) vào `params.marks` ở mỗi chuyển trạng thái; khi giao xong, `measureOf` đổi các dấu thành giây từng bước + vài số đếm
 * và đi theo event `tool_usage` (trường `measure`) về Hub ⇒ Hub/client thấy MỘT việc tốn bao lâu ở đâu (ghép đoạn AI, upload, dựng, tải, giao), cho từng số Zalo / kênh.
 * Chỉ số và chữ ngắn; KHÔNG kèm nội dung, đường dẫn, tên người.
 */
// [2026-10-15 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 — new file.

import type { PhotoVideoJob } from "./photo-video-store.js";

export type MarkName = "motion_done" | "uploaded" | "render_start" | "rendered" | "fetched" | "delivered";

/** `params` mới có thêm dấu `name` = `now` (không ghi đè dấu đã có: đường thử lại không làm sai số đo) */
export function withMark(params: PhotoVideoJob["params"], name: MarkName, now: number): PhotoVideoJob["params"] {
  const marks = params.marks ?? {};
  return marks[name] ? params : { ...params, marks: { ...marks, [name]: now } };
}

const secs = (from: number | undefined, to: number | undefined): number | undefined =>
  from && to && Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, Math.round((to - from) / 1000)) : undefined;

/**
 * Giây từng bước (khoảng giữa hai dấu liên tiếp có mặt) + đếm. Bước vắng (không có chuyển động AI) thì không có khoá.
 * - motion_s: tạo → hết đợi đoạn AI (gồm cả thời gian xếp hàng trước đó) - chỉ khi có chuyển động
 * - prep_s: (tạo | hết chuyển động) → ảnh đã lên máy dựng (gồm chờ máy dựng rảnh + upload)
 * - render_s: gửi lệnh dựng → dựng xong · fetch_s: tải về cell · deliver_s: gửi/ lưu web · total_s: tạo → giao
 */
export function measureOf(job: Pick<PhotoVideoJob, "createdAt" | "images" | "mpFiles" | "outputBytes" | "params">): Record<string, number | string> {
  const m = job.params.marks ?? {};
  const created = Date.parse(job.createdAt);
  const out: Record<string, number | string> = {};
  const put = (k: string, v: number | string | undefined): void => {
    if (v !== undefined) out[k] = v;
  };
  const motion = job.params.motion;
  if (motion) put("motion_s", secs(created, m.motion_done));
  put("prep_s", secs(motion ? m.motion_done : created, m.uploaded));
  put("render_s", secs(m.render_start, m.rendered));
  put("fetch_s", secs(m.rendered, m.fetched));
  put("deliver_s", secs(m.fetched, m.delivered));
  put("total_s", secs(created, m.delivered));
  put("images", job.images.length);
  put("scenes", job.mpFiles.length);
  if (motion) {
    put("clips_total", motion.clips.length);
    put("clips_ok", motion.clips.filter((c) => c.state === "done").length);
  }
  if (job.outputBytes > 0) put("out_kb", Math.round(job.outputBytes / 1024));
  put("mode", motion ? "motion" : "slide");
  return out;
}
