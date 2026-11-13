/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — `GET /wp/llm/v1/capabilities` mở rộng W-R2 (CỘNG THÊM, không đổi khoá wave 1)
//
// Thêm vào `areas` / `ready` / `limits` của capabilities wave 1: rerank, vision, ocr, transcribe, images. `ready.<vùng>` = cell có khoá + model / cấu hình tool
// cho vùng đó NGAY BÂY GIỜ (không gọi nhà cung cấp). Không lộ khoá, hậu tố khoá, base URL.
import { IMAGES_MAX_INPUT_IMAGES, IMAGES_MAX_N, IMAGES_MAX_PROMPT_CHARS, imagesReady } from "./images.js";
import { RERANK_MAX_CANDIDATES, RERANK_MAX_TEXT_CHARS, rerankReady } from "./rerank.js";
import { MAX_IMAGE_BYTES, MAX_MEDIA_BYTES } from "./shared.js";
import { transcribeReady } from "./transcribe.js";
import { VISION_MAX_IMAGES, ocrReady, visionReady } from "./vision.js";

export const R2_AREAS = ["rerank", "vision", "ocr", "transcribe", "images"] as const;
export type R2Area = (typeof R2_AREAS)[number];

export function r2Readiness(): Record<R2Area, boolean> {
  return { rerank: rerankReady(), vision: visionReady(), ocr: ocrReady(), transcribe: transcribeReady(), images: imagesReady() };
}

export function r2Limits() {
  return {
    rerank_max_candidates: RERANK_MAX_CANDIDATES,
    rerank_max_text_chars: RERANK_MAX_TEXT_CHARS,
    vision_max_images: VISION_MAX_IMAGES,
    image_max_bytes: MAX_IMAGE_BYTES,
    media_max_bytes: MAX_MEDIA_BYTES,
    images_max_n: IMAGES_MAX_N,
    images_max_prompt_chars: IMAGES_MAX_PROMPT_CHARS,
    images_max_input_images: IMAGES_MAX_INPUT_IMAGES,
  };
}

/** Gộp phần W-R2 vào thân capabilities wave 1 (khoá cũ giữ nguyên) */
export function withR2Capabilities<T extends { areas: object; ready: object; limits: object }>(base: T): T {
  return {
    ...base,
    areas: { ...base.areas, rerank: true, vision: true, ocr: true, transcribe: true, images: true },
    ready: { ...base.ready, ...r2Readiness() },
    limits: { ...base.limits, ...r2Limits() },
  };
}
