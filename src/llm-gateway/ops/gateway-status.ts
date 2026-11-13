/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C11 — bảng "Cổng cell: trạng thái các công cụ" (chỉ đọc): mỗi vùng của GET /wp/llm/v1/capabilities + sẵn sàng có/không
// + MỤC NÀO cần điền khi chưa sẵn sàng. Tính từ ĐÚNG các hàm mà route capabilities dùng (readiness · r2Readiness · r3Capabilities) nên không lệch. Không có bí mật.
import { readiness } from "../gateway.js";
import { r2Readiness } from "./capabilities.js";
import { r3Capabilities } from "./r3-capabilities.js";
import { r5Capabilities } from "./r5-capabilities.js"; // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3
import { astrologyReady } from "./astro/config.js"; // [2026-10-13 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13b

export type GatewayAreaStatus = { area: string; label: string; ready: boolean; fill: string };

/** Mục cần điền (Tiếng Việt) khi vùng chưa sẵn sàng */
const FILL: Record<string, string> = {
  chat: "Cấu hình › Nhà cung cấp LLM (Base URL + khoá) và model chat của cell",
  stream: "Giống Chat: cần nhà cung cấp LLM + model chat",
  embeddings: "Cấu hình › Embedding: model embedding của cell (cần nhà cung cấp LLM)",
  rerank: "Nhà cung cấp LLM + model cho mục đích rerank (hoặc model chat)",
  vision: "Nhà cung cấp LLM + model mục đích vision (hoặc sidecar vision)",
  ocr: "Nhà cung cấp LLM + model mục đích ocr hoặc vision (hoặc sidecar)",
  transcribe: "Dịch vụ nền tảng › Phiên âm (Base URL + Model + khoá), hoặc model mục đích transcribe",
  images: "Công cụ › Tạo ảnh (khoá + model)",
  search: "Công cụ › web_search › Settings › Tavily (khoá)",
  video: "Dịch vụ nền tảng › PiAPI (khoá) HOẶC Dịch vụ nền tảng › Video (model + khoá OpenRouter)",
  piapi: "Dịch vụ nền tảng › PiAPI (khoá)",
  astrology: "Dịch vụ nền tảng › Chiêm tinh (khoá FAA2 hoặc FAA, và bật ít nhất một nhà cung cấp)",
  tts: "Dịch vụ nền tảng › Giọng nói (TTS): nhà cung cấp + model/giọng + khoá", // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3
  music: "Dịch vụ nền tảng › Nhạc: nhà cung cấp + model + khoá",
};

const LABEL: Record<string, string> = {
  chat: "Chat",
  stream: "Stream",
  embeddings: "Embeddings",
  rerank: "Rerank",
  vision: "Vision",
  ocr: "OCR",
  transcribe: "Phiên âm",
  images: "Tạo ảnh",
  search: "Tìm kiếm (Tavily)",
  video: "Video",
  piapi: "PiAPI",
  astrology: "Chiêm tinh",
  tts: "Giọng nói (TTS)",
  music: "Nhạc",
};

const ORDER = ["chat", "stream", "embeddings", "rerank", "vision", "ocr", "transcribe", "images", "search", "video", "piapi", "astrology", "tts", "music"] as const;

export function gatewayStatus(): GatewayAreaStatus[] {
  const ready: Record<string, boolean> = { ...readiness(), ...r2Readiness(), ...r3Capabilities().ready, ...r5Capabilities().ready, astrology: astrologyReady() };
  return ORDER.map((area) => ({ area, label: LABEL[area]!, ready: Boolean(ready[area]), fill: ready[area] ? "" : FILL[area]! }));
}
