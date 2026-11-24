/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — bảng tổng quan "Khoá công cụ" (Cấu hình › Khoá công cụ): MỘT dòng cho mỗi khoá, chỉ đọc.
// Dữ liệu lấy từ ĐÚNG các hàm *ForApi hiện có (không đọc khoá thật) + gatewayStatus() của bảng "Cổng cell" nên hai nơi không thể lệch. Chỉ 4 ký tự cuối được lộ ra.
import { getEffectiveLlmSettings, maskApiKey } from "../../config/runtime-llm-settings.js";
import { getImageSettingsForApi } from "../../config/runtime-image-settings.js";
import { getPlatformAstroViewForApi, getPlatformMediaSettingsForApi, getPlatformPiapiViewForApi } from "../../config/runtime-platform-media-settings.js";
import { getSearchSettingsForApi } from "../../config/runtime-tool-settings.js";
import { getVisionSettingsForApi } from "../../config/runtime-vision-settings.js";
import { gatewayStatus, type GatewayAreaStatus } from "./gateway-status.js";

/** Nơi sửa: trùng 1-1 với modal sẵn có ở web (ToolChainSettingsModal · ImageSettingsModal · VisionSettingsModal · PlatformMediaSettingsModal tab) */
export type ToolKeyEditor =
  | { kind: "link"; to: string }
  | { kind: "search" }
  | { kind: "image" }
  | { kind: "vision" }
  | { kind: "platform"; tab: "tts" | "stt" | "music" | "video" | "piapi" | "apify" | "astrology" };

export type ToolKeyRow = {
  id: string;
  label: string;
  configured: boolean;
  /** Chỉ "…1234" (4 ký tự cuối) cho từng khoá đã lưu; rỗng khi chưa có */
  masked: string[];
  /** Vùng cổng cell phụ thuộc khoá này (cùng nguồn với bảng "Cổng cell") */
  areas: GatewayAreaStatus[];
  /** Ghi chú tuỳ chọn (vd: vùng astrology chưa bật) */
  note: string;
  editor: ToolKeyEditor;
};

/** "sk-ab...1234" -> "…1234"; chưa cấu hình -> "" (không bao giờ lộ nhiều hơn 4 ký tự cuối) */
export function last4FromMasked(masked: string): string {
  if (!masked || masked === "chưa cấu hình" || masked.includes("lỗi")) return "";
  return masked.includes("...") ? "…" + masked.slice(-4) : "…***";
}

export function buildToolKeysOverview(): ToolKeyRow[] {
  const status = gatewayStatus();
  const areasOf = (...ids: string[]) => status.filter((a) => ids.includes(a.area));
  const llm = getEffectiveLlmSettings();
  const search = getSearchSettingsForApi();
  const image = getImageSettingsForApi();
  const vision = getVisionSettingsForApi();
  const pm = getPlatformMediaSettingsForApi();
  const piapi = getPlatformPiapiViewForApi();
  const astro = getPlatformAstroViewForApi();
  const one = (m: string) => [last4FromMasked(m)].filter(Boolean);
  const list = (l: string[]) => l.map(last4FromMasked).filter(Boolean);
  const row = (id: string, label: string, configured: boolean, masked: string[], areas: GatewayAreaStatus[], editor: ToolKeyEditor, note = ""): ToolKeyRow => ({ id, label, configured, masked, areas, editor, note });
  return [
    row("llm", "LLM (nhà cung cấp chính)", Boolean(llm.apiKey), llm.apiKey ? one(maskApiKey(llm.apiKey)) : [], areasOf("chat", "stream", "embeddings", "rerank"), { kind: "link", to: "/tuning/providers" }),
    row("tavily", "Tavily (tìm kiếm web)", search.hasTavilyApiKey, list(search.tavilyApiKeyMaskedList), areasOf("search"), { kind: "search" }),
    row("brave", "Brave (tìm kiếm web)", search.hasBraveApiKey, one(search.braveApiKeyMasked), areasOf("search"), { kind: "search" }),
    row("exa", "Exa (tìm kiếm web)", search.hasExaApiKey, list(search.exaApiKeyMaskedList), areasOf("search"), { kind: "search" }),
    row("linkup", "Linkup (tìm kiếm web)", search.hasLinkupApiKey, list(search.linkupApiKeyMaskedList), areasOf("search"), { kind: "search" }),
    row("piapi", "PiAPI (video, faceswap, VTO, tác vụ ảnh)", piapi.configured, one(piapi.apiKeyMasked), areasOf("video", "piapi"), { kind: "platform", tab: "piapi" }),
    row("freeastrology", "FreeAstrology (chiêm tinh)", astro.configured, [...one(astro.faa2ApiKeyMasked), ...one(astro.faaApiKeyMasked)], areasOf("astrology"), { kind: "platform", tab: "astrology" }),
    row("image", "Tạo ảnh (image generation)", image.hasApiKey, one(image.apiKeyMasked), areasOf("images"), { kind: "image" }),
    row("vision", "Đọc ảnh (vision sidecar)", vision.sidecar.hasApiKey, one(vision.sidecar.apiKeyMasked), areasOf("vision", "ocr"), { kind: "vision" }),
    row("tts", "Giọng nói (TTS)", pm.tts.configured, one(pm.tts.apiKeyMasked), areasOf("tts"), { kind: "platform", tab: "tts" }),
    row("stt", "Phiên âm (STT)", pm.stt.configured, one(pm.stt.apiKeyMasked), areasOf("transcribe"), { kind: "platform", tab: "stt" }),
    row("music", "Nhạc", pm.music.configured, one(pm.music.apiKeyMasked), areasOf("music"), { kind: "platform", tab: "music" }),
    row("video", "Video (khoá model)", pm.video.configured, one(pm.video.apiKeyMasked), areasOf("video"), { kind: "platform", tab: "video" }),
    row("apify", "Apify (cào dữ liệu)", pm.apify.configured, one(pm.apify.tokenMasked), [], { kind: "platform", tab: "apify" }),
  ];
}
