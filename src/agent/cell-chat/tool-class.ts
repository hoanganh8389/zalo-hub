// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B6 — the class label of a tool call in the Cell Chat trace (cell-chat@1 §2.2 `mcp_call.class`).

/**
 * knowledge  - reads knowledge / business data (notebooks, site MCP reads)
 * action     - changes something (writes a note, calls a site MCP write tool, sends a product card, group/poll actions)
 * builtin    - a cell builtin (make an image / voice / music / video / file, web search, datetime, OCR)
 * harness    - hands the work to the harness (`request_harness`)
 * background - queues work that finishes later (deep analysis, a scheduled task)
 *
 * One pure function so the trace never guesses by name in several places (R-AFW-1).
 */
export type CellToolClass = "knowledge" | "action" | "builtin" | "harness" | "background";

const HARNESS = new Set(["request_harness"]);
const BACKGROUND = new Set(["request_deep_analysis", "schedule_task"]);
// [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed (chủ 14/11: Word = create_word_document only)
const KNOWLEDGE = new Set(["notebook_search", "read_document", "product_lookup", "biz_sales", "biz_orders", "biz_customer_find", "biz_stock", "biz_query", "astro_self", "profile_list", "list_threads", "read_thread", "get_group_info", "find_recipient"]);
const BUILTIN = new Set([
  "create_image", "create_voice", "create_music", "create_video", "create_word_document", "create_excel_file", "create_powerpoint_file",
  "create_markdown_file", "create_html_file", "create_csv_file", "create_text_file", "send_file", "send_sticker", "add_reaction", "tag_member",
  "web_search", "web_fetch", "read_image", "get_datetime", "document_ocr", "read_file", "scrape_social_data",
]);
const ACTION = new Set(["create_landing_page", "publish_landing_page", "update_live_page", "restore_landing_page", "update_theme_settings", "update_site_menu", "change_form_recipient", "create_website_account", "set_website_account_role", "notebook_remember", "journal_note", "save_memory", "profile_propose", "profile_set_policy", "send_product_card", "send_site_media", "undo_message", "create_poll", "lock_poll", "send_to_contact", "approve_outbound", "send_document", "send_documents", "learn_document", "meeting", "transcribe_recording"]);
/** a site MCP tool whose canonical name reads (`woo.orders_read`, `knowledge.search`, `crm.contacts_list`…) */
const SITE_READ = /(^|[._])(list|get|search|read|find|query|status|lookup|recall|summary|stats?)([._]|$)/;

export function cellToolClass(key: string): CellToolClass {
  if (HARNESS.has(key)) return "harness";
  if (BACKGROUND.has(key)) return "background";
  if (KNOWLEDGE.has(key) || key.startsWith("brain.") || key.startsWith("knowledge.") || key.startsWith("memory.")) return "knowledge";
  if (BUILTIN.has(key) || key.startsWith("search_")) return "builtin";
  if (ACTION.has(key) || key.endsWith("_admin") || key.includes("group") || key.includes("member") || key.includes("poll")) return "action";
  // a tool that is not a cell-native key is a site MCP tool: read-shaped names are knowledge, everything else changes something
  return SITE_READ.test(key) ? "knowledge" : "action";
}

/** Zalo tools that only make sense inside Zalo itself: left out of a Cell Chat turn (schema AND persona) - cell-chat@1 §1 */
export const CELL_CHAT_TOOLS_OFF: readonly string[] = [
  "list_threads", "read_thread", "undo_message", "create_poll", "lock_poll", "get_group_info", "list_pending_group_members", "review_pending_member",
  "set_group_member_blocked", "set_group_invite_link", "rename_group", "change_group_avatar", "pin_group_note", "kick_member", "transfer_group_owner", "set_group_deputy",
  "tag_member", "add_reaction",
  // PHASE-0.120: gửi thay chủ chỉ trong chat riêng Zalo của chủ
  "find_recipient", "send_to_contact", "approve_outbound", "broadcast_control", // PHASE-0.146 S146-B7
  // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5: gửi file vào chat Zalo của người hỏi
  "send_document",
  "send_documents", // [2026-10-27 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5
];
