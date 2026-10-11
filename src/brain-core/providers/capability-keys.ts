/**
 * Bảng ánh xạ tool -> khoá capability trong snapshot C85-1
 * (PHASE-0.85/01-CONTRACTS §C85-1, 20-LANES §Z1). Sáu tool `search_*` miễn
 * phí gộp chung một khoá `search_free`; các tool còn lại một-một với tên tool.
 *
 * Module THUẦN (không import DB/env) - dùng cả ở cổng capability (Z2) lẫn
 * registry nhà cung cấp (Z1).
 */

export type CapabilityKey =
  | "llm"
  | "read_image"
  | "stt"
  | "create_voice"
  | "create_image"
  | "create_music"
  | "create_video"
  | "web_search"
  | "search_free"
  | "scrape_social_data";

/** Sáu tool search miễn phí gộp vào capability `search_free` (01-CONTRACTS §C85-1) */
export const SEARCH_FREE_TOOLS: readonly string[] = [
  "search_arxiv",
  "search_scholar",
  "search_github",
  "search_stackexchange",
  "search_hackernews",
  "search_wikipedia",
];

const DIRECT_CAPABILITY_TOOLS: readonly CapabilityKey[] = [
  "read_image",
  "stt",
  "create_voice",
  "create_image",
  "create_music",
  "create_video",
  "web_search",
  "scrape_social_data",
];

/**
 * `null` = tool không có capability riêng trong C85-1 (không bị chặn theo
 * gói) - vd các tool đọc công khai không tốn quota, hoặc tool `llm` (dùng
 * capability "llm" ở nơi gọi khác, không qua bảng tool này).
 *
 * `stt` không phải TOOL trong `TOOL_DEFINITIONS`/`tool-registry.ts` (STT chạy
 * trước lượt, ở `incoming-message-router.ts`, không phải model tự gọi) -
 * nhưng NÓ VẪN có khoá capability riêng trong snapshot C85-1, nên
 * `capabilityOfTool("stt")` phải trả `"stt"` để `decideCapability`
 * (Z2) tra đúng `capabilities.stt` thay vì bỏ qua như tool không quản lý.
 */
export function capabilityOfTool(toolKey: string): CapabilityKey | null {
  if (SEARCH_FREE_TOOLS.includes(toolKey)) return "search_free";
  return DIRECT_CAPABILITY_TOOLS.find((k) => k === toolKey) ?? null;
}
