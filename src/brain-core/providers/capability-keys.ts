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

/**
 * PHASE-0.89 S89-C2 (doc 10 §3): khoá capability của các tool KHÔNG tốn tiền nhà cung cấp - để Hub tắt/đặt hạn mức được.
 * Luật khác 10 khoá trên: snapshot KHÔNG nhắc khoá ⇒ tool chạy như hôm nay (không bao giờ đoán theo tên gói / snapshot
 * thiếu/hết hạn không tắt tool). Chỉ `capabilities[khoá].allowed === false` mới tắt.
 */
export type OpenCapabilityKey = "create_file" | "zalo_action" | "group_admin" | "poll" | "memory_schedule" | "basic_read" | "mcp_site";

const OPEN_CAPABILITY_TOOLS: Readonly<Record<OpenCapabilityKey, readonly string[]>> = {
  create_file: [
    "send_file",
    "create_word_document",
    "create_excel_file",
    "create_powerpoint_file",
    "create_markdown_file",
    "create_html_file",
    "create_csv_file",
    "create_text_file",
  ],
  zalo_action: ["add_reaction", "tag_member", "send_sticker", "undo_message", "send_to_contact", "approve_outbound", "broadcast_control"], // PHASE-0.120: + gửi thay chủ · PHASE-0.146: + dừng/tiếp thông báo hàng loạt
  group_admin: [
    "kick_member",
    "transfer_group_owner",
    "set_group_deputy",
    "list_pending_group_members",
    "review_pending_member",
    "set_group_member_blocked",
    "set_group_invite_link",
    "rename_group",
    "change_group_avatar",
    "pin_group_note",
  ],
  poll: ["create_poll", "lock_poll"],
  memory_schedule: ["save_memory", "schedule_task"],
  basic_read: ["get_datetime", "web_fetch", "product_lookup", "get_group_info", "list_threads", "read_thread", "notebook_search", "find_recipient"],
  // tool MCP của site không có tên cố định - cổng theo nhóm (xem `mcpSiteAllowedForTenant`), không theo tên tool
  mcp_site: [],
};

const OPEN_CAPABILITY_BY_TOOL: ReadonlyMap<string, OpenCapabilityKey> = new Map(
  (Object.entries(OPEN_CAPABILITY_TOOLS) as Array<[OpenCapabilityKey, readonly string[]]>).flatMap(([cap, tools]) => tools.map((t) => [t, cap] as const)),
);

/** Khoá "mở" của một tool native của cell (null nếu tool thuộc 10 khoá cũ, `owner_agent.<mode>`, hoặc không có). */
export function openCapabilityOfTool(toolKey: string): OpenCapabilityKey | null {
  return OPEN_CAPABILITY_BY_TOOL.get(toolKey) ?? null;
}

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
  // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 - "video từ ảnh" (MoneyPrinter) dùng CHUNG khoá và hạn mức `create_video` của gói (Hub: GATEWAY_TOOLS create_photo_video ⇒ create_video); không thêm capability mới ⇒ snapshot không đổi
  if (toolKey === "create_photo_video") return "create_video";
  return DIRECT_CAPABILITY_TOOLS.find((k) => k === toolKey) ?? null;
}

/**
 * PHASE-0.139 S139-HB16: every tool whose usage rolls up into one capability key (inverse of `capabilityOfTool`) - the
 * per-customer-per-day limit sums the `tool_usage` rows of all of them, like the Hub does for `per_day`.
 */
export function toolsOfCapability(capKey: string): readonly string[] {
  if (capKey === "search_free") return SEARCH_FREE_TOOLS;
  if (capKey === "create_video") return ["create_video", "create_photo_video"];
  return [capKey];
}
