/**
 * Bizcity Central Brain - lời nói của việc "video từ ảnh" (PHASE-0.110 doc 30 §5, R-AF-13, R-ERROR-UX) - THUẦN.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md; LICENSE.
 *
 * Mọi câu gửi người dùng nằm ở đây để test từng câu: nói thật (không hứa khi chưa chắc), không lộ mã lỗi kỹ thuật/đường dẫn,
 * lỗi nói rõ có trừ lượt hay không (không trừ khi chưa giao video).
 */
// [2026-10-14 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4/B7 — new file.

import { MIN_SHORT_SIDE } from "./photo-video-plan.js";
import type { PhotoVideoJob } from "./photo-video-store.js";

/**
 * [2026-10-15 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B3: khoảng chờ (phút) theo số ảnh — đo 2026-10-14: ~2,7–4 phút/ảnh với ảnh 1920×2560 (3 ảnh ≈ 8–12 phút). Chưa đo với 10 ảnh (ngoại suy tuyến tính). Thuần.
 */
export function waitMinutes(imageCount: number): [number, number] {
  const n = Math.max(1, imageCount);
  return [Math.max(2, Math.round(n * 2.7)), Math.max(4, Math.round(n * 4))];
}

/** Tin trả lời NGAY trong lượt chat (tool kết thúc lượt, nhả khoá thread): đã nhận gì, đang làm gì, bao lâu */
export function acceptedText(i: { imageCount: number; scriptCount: number; note: string; truncated: boolean; queuedAhead: number; motion?: boolean }): string {
  const [baseLo, baseHi] = waitMinutes(i.imageCount);
  // chuyển động AI: + đợi PiAPI (≤ 3 đoạn song song, ~3–5 phút/đoạn)
  const extra = i.motion ? Math.ceil(i.imageCount / 3) : 0;
  const lo = baseLo + extra * 3;
  const hi = baseHi + extra * 5;
  const lines = [`Em nhận ${i.imageCount} ảnh rồi ạ. Em đang dựng video dọc từ đúng các ảnh này theo thứ tự Boss gửi (khoảng ${lo}–${hi} phút), mỗi ảnh một lời thoại riêng${i.motion ? ", ảnh nào cũng được AI làm chuyển động" : ""}; xong em gửi ngay vào đây.`];
  lines.push(`① gom ${i.imageCount} ảnh ✓ ② kịch bản ${i.scriptCount} câu ✓ ③ dựng video …`);
  if (i.note) lines.push(`Lưu ý: ${i.note}.`);
  if (i.truncated) lines.push("Kịch bản hơi dài so với số ảnh nên em đã rút gọn phần cuối.");
  if (i.queuedAhead > 0) lines.push(`Đang có ${i.queuedAhead} video dựng trước, em sẽ làm tiếp ngay sau đó.`);
  return lines.join("\n");
}

const MB = 1024 * 1024;
export const sizeLabel = (bytes: number): string => `${Math.max(1, Math.round(bytes / MB))} MB`;

/** Chú thích gửi kèm file video (≤ 1 dòng giá trị: tên + số cảnh + cỡ + ảnh bị bỏ) */
export function fileCaption(job: Pick<PhotoVideoJob, "subject" | "mpFiles" | "outputBytes" | "params">, savedToWeb: boolean): string {
  const parts = [`Video «${job.subject}» — ${job.mpFiles.length} cảnh, ${sizeLabel(job.outputBytes)}.`];
  if (job.params.skippedNote) parts.push(job.params.skippedNote + ".");
  if (savedToWeb) parts.push("Đã lưu vào thư viện trên web.");
  return parts.join(" ");
}

/** Tin chữ khi video quá cỡ gửi Zalo ⇒ gửi LINK web media (D110-11) */
export function linkText(job: Pick<PhotoVideoJob, "subject" | "mpFiles" | "outputBytes" | "params">, link: string): string {
  const parts = [`Video «${job.subject}» đã xong (${job.mpFiles.length} cảnh, ${sizeLabel(job.outputBytes)}) nhưng hơi lớn để gửi thẳng qua Zalo.`, `Xem/tải tại: ${link}`];
  if (job.params.skippedNote) parts.push(job.params.skippedNote + ".");
  parts.push("(Nếu mở thấy \"đang lưu\", chờ khoảng 1 phút rồi mở lại.)");
  return parts.join("\n");
}

/** Tin khi quá cỡ mà không có link (số cell-local, hoặc web tắt): nói thật, không hứa */
export function tooBigNoLinkText(job: Pick<PhotoVideoJob, "subject" | "outputBytes">): string {
  return `Video «${job.subject}» đã dựng xong (${sizeLabel(job.outputBytes)}) nhưng quá lớn để gửi qua Zalo và em chưa có chỗ lưu để gửi link. Boss thử nhờ lại với ít ảnh hơn hoặc kịch bản ngắn hơn nhé.`;
}

export type FailureKind = "no_images" | "materials" | "busy" | "timeout" | "lost" | "too_large" | "config" | "unknown";

/** Phân loại lỗi kỹ thuật ⇒ nhóm nói với người dùng (thuần) */
export function failureKindOf(stage: string, code: string): FailureKind {
  if (code === "not_enough_images") return "no_images";
  if (stage === "materials" || code === "materials") return "materials";
  if (code === "unauthorized" || code === "config") return "config";
  if (code === "timeout") return "timeout";
  if (code === "task_lost") return "lost";
  if (code === "too_large") return "too_large";
  if (code === "unreachable" || code === "queue_full" || code === "server") return "busy";
  return "unknown";
}

/** Lời báo lỗi thân thiện; luôn nói "chưa trừ lượt" vì chỉ tính khi đã giao video */
export function failureText(kind: FailureKind): string {
  const noCharge = "Em chưa trừ lượt tạo video của Boss.";
  switch (kind) {
    case "no_images":
      return `Em cần ít nhất 2 ảnh (cạnh ngắn từ ${MIN_SHORT_SIDE}px, định dạng jpg/png) để dựng video. ${noCharge} Boss gửi lại ảnh gốc rồi nhắn "làm video" nhé.`;
    case "materials":
      return `Em không dùng được các ảnh vừa rồi (có thể quá nhỏ hoặc hỏng). ${noCharge} Boss gửi lại ảnh gốc (không nén) rồi nhắn "làm video" nhé.`;
    case "busy":
      return `Máy dựng video đang bận hoặc tạm lỗi nên em chưa dựng được. ${noCharge} Boss thử lại sau ít phút nhé.`;
    case "timeout":
      return `Dựng video lâu hơn dự kiến nên em dừng lại. ${noCharge} Boss thử lại với ít ảnh hơn hoặc kịch bản ngắn hơn nhé.`;
    case "lost":
      return `Máy dựng video vừa khởi động lại giữa chừng nên bị mất việc. ${noCharge} Boss nhắn "làm video" lần nữa nhé.`;
    case "too_large":
      return `Video dựng ra quá lớn nên em không giữ được. ${noCharge} Boss thử lại với ít ảnh hơn hoặc kịch bản ngắn hơn nhé.`;
    case "config":
      return `Tính năng dựng video chưa được cấu hình đầy đủ trên hệ thống. ${noCharge} Em đã ghi lại để người quản trị xử lý.`;
    default:
      return `Em chưa dựng được video lúc này. ${noCharge} Boss thử lại sau ít phút nhé.`;
  }
}
