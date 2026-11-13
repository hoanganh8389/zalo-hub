// @axis twin-agent-axis@1 surface channel
import { TOOL_KEYS } from "../agent/tools/tool-catalog.js";

/**
 * PHASE-0.111 SW-1 (doc 20) — `channel-audience@1`: which built-in tools may reach a person on an EXTERNAL chat channel.
 *
 * Every tool declares THREE facts here (a static test turns CI red when a catalog tool has no row, so a tool added tomorrow
 * never reaches a customer by accident - the default for an unknown key is "owner only, heavy"):
 *   audience  who may use it            customer | staff | owner
 *   delivers  what comes out            text | image | audio | video | file | card | action   (action = side effect, nothing media)
 *   cost      what it costs the tenant  free | metered | heavy
 * Every channel declares a ceiling and what it can deliver. ONE function decides; it only ADDS reasons to switch a tool off
 * (the cell's other layers - Guru, number, plan, owner gate - keep switching off too; nothing here turns a tool back on).
 */
// [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 SW-1

export type Audience = "customer" | "staff" | "owner";
export type Delivers = "text" | "image" | "audio" | "video" | "file" | "card" | "action";
export type Cost = "free" | "metered" | "heavy";
export type ToolAudienceRow = { audience: readonly Audience[]; delivers: Delivers; cost: Cost };

const ALL: readonly Audience[] = ["customer", "staff", "owner"];
const BACK: readonly Audience[] = ["staff", "owner"];
const OWN: readonly Audience[] = ["owner"];
const row = (audience: readonly Audience[], delivers: Delivers, cost: Cost): ToolAudienceRow => ({ audience, delivers, cost });

/** The deny-by-default row of a tool nobody declared */
export const UNDECLARED_TOOL: ToolAudienceRow = row(OWN, "action", "heavy");

export const TOOL_AUDIENCE: Readonly<Record<string, ToolAudienceRow>> = {
  // answer customers well
  get_datetime: row(ALL, "text", "free"),
  read_image: row(ALL, "text", "metered"),
  product_lookup: row(ALL, "text", "free"),
  notebook_search: row(ALL, "text", "free"),
  // outside search: allowed for a customer turn, but the page owner switches it on (conn.toolsOff) - metered
  web_search: row(ALL, "text", "metered"),
  web_fetch: row(ALL, "text", "metered"),
  search_wikipedia: row(ALL, "text", "metered"),
  // research: back office only
  search_arxiv: row(BACK, "text", "metered"),
  search_scholar: row(BACK, "text", "metered"),
  search_github: row(BACK, "text", "metered"),
  search_stackexchange: row(BACK, "text", "metered"),
  search_hackernews: row(BACK, "text", "metered"),
  scrape_social_data: row(BACK, "text", "heavy"),
  request_deep_analysis: row(OWN, "action", "heavy"),
  request_harness: row(OWN, "action", "heavy"),
  publish_landing_page: row(BACK, "action", "free"), // [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2: owner + staff, never a customer; two steps (preview → "đăng nhé?")
  update_live_page: row(BACK, "action", "free"), // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2: owner + staff, never a customer; two steps (preview diff → "đổi nhé?")
  create_website_account: row(OWN, "action", "free"), // [2026-10-17 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L9: R3, the OWNER only (never staff, never a customer); two steps
  set_website_account_role: row(OWN, "action", "free"), // [2026-10-17 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L9: R3, the OWNER only; two steps
  change_form_recipient: row(BACK, "action", "free"), // [2026-10-17 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8: owner + staff, never a customer; two steps (masked preview → "đổi nơi nhận thư nhé?")
  update_site_menu: row(BACK, "action", "free"), // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L8: owner + staff roles, never a customer; the mode `site_admin` + edit_theme_options keep it to administrators; two steps
  update_theme_settings: row(BACK, "action", "free"), // [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4: owner + staff roles, never a customer; the mode `site_admin` + WordPress edit_theme_options keep it to administrators; two steps
  restore_landing_page: row(BACK, "action", "free"), // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2: owner + staff, never a customer; two steps
  create_landing_page: row(BACK, "action", "free"), // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2: owner + staff, never a customer
  // make things: owner / staff only - the "vẽ ảnh, làm video, làm nhạc" family
  create_image: row(BACK, "image", "heavy"),
  create_music: row(BACK, "audio", "heavy"),
  create_voice: row(BACK, "audio", "heavy"),
  create_video: row(BACK, "video", "heavy"),
  create_photo_video: row(BACK, "video", "heavy"),
  create_word_document: row(BACK, "file", "free"),
  create_excel_file: row(BACK, "file", "free"),
  create_powerpoint_file: row(BACK, "file", "free"),
  create_markdown_file: row(BACK, "file", "free"),
  create_html_file: row(BACK, "file", "free"),
  create_csv_file: row(BACK, "file", "free"),
  create_text_file: row(BACK, "file", "free"),
  send_file: row(BACK, "file", "free"),
  // rich messages a customer may legitimately get (a channel that cannot send a card never gets the tool)
  send_product_card: row(ALL, "card", "free"),
  send_site_media: row(ALL, "image", "free"),
  // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2: the chat-channel card (queued, delivered by the runner after the text answer)
  send_channel_card: row(ALL, "card", "free"),
  send_channel_media: row(ALL, "image", "free"), // PHASE-0.145 golden G — the Kho photo, queued like a card
  send_order_payment: row(ALL, "card", "free"),
  place_order: row(ALL, "card", "free"), // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W3 // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b
  // side effects on the business: back office only
  // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC1 — sửa lỗi SW-1: khách Zalo dùng được save_memory (nhớ xưng hô, sở thích), kênh ngoài cũng phải; sự kiện chỉ gắn với CHÍNH người đó
  save_memory: row(ALL, "action", "free"),
  schedule_task: row(BACK, "action", "free"),
  journal_note: row(BACK, "action", "free"),
  // [2026-10-15 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B6 — Composio: back office only (mode channel), never a customer turn
  connected_apps_read: row(BACK, "text", "metered"),
  connected_apps_draft: row(BACK, "action", "free"),
  connected_apps_approve: row(BACK, "action", "free"), // [2026-10-15 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-3
  connected_apps_report: row(BACK, "action", "free"), // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R4
  document_ocr: row(BACK, "action", "metered"),
  read_file: row(ALL, "text", "free"), // [2026-10-17 10:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B3: mọi vai, nhưng CHỈ file của chính thread này (kho theo thread), không gọi provider
  notebook_digest: row(BACK, "text", "metered"),
  notebook_remember: row(BACK, "action", "free"),
  meeting: row(BACK, "action", "free"),
  transcribe_recording: row(BACK, "action", "free"), // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1: chủ/nhân sự; gọi STT (tính phí ở cell) // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2: chủ/nhân sự, chat 1-1; ghi sổ biên bản + nhắc việc
  learn_document: row(BACK, "action", "free"), // [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1: chủ/nhân sự, đổi mức học một dòng sổ
  read_document: row(BACK, "text", "free"), // [2026-10-18 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-4/A1-6: chủ/nhân sự, chỉ đọc, không gọi provider
  book_record: row(BACK, "action", "free"), // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a: chủ/nhân sự ghi vào sổ của chính mình
  book_void: row(BACK, "action", "free"),
  book_export: row(BACK, "action", "free"), // [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c: xuất vào Drive / chat của chính người hỏi // [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a: hủy theo mã người hỏi tự gõ
  send_document: row(BACK, "action", "free"), // [2026-10-17 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-L5: chủ/nhân sự, file về chính chat người hỏi
  send_documents: row(BACK, "action", "free"), // [2026-10-27 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5: chủ/nhân sự, nhiều file về chính chat người hỏi, một thẻ hỏi
  open_panel: row(OWN, "action", "free"), // [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1: link Bảng nhanh một lần, chỉ chủ, chỉ cho chính mình
  delete_document: row(OWN, "action", "free"), // [2026-10-18 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-K1: xoá hẳn, chỉ chủ, hai bước
  panel_key_reset: row(OWN, "action", "free"), // [2026-10-18 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B1: đổi khoá Bảng nhanh, chỉ chủ
  profile_propose: row(BACK, "action", "free"),
  profile_set_policy: row(OWN, "action", "free"),
  profile_list: row(BACK, "action", "free"),
  biz_sales: row(BACK, "text", "free"),
  biz_orders: row(BACK, "text", "free"),
  biz_customer_find: row(BACK, "text", "free"),
  biz_stock: row(BACK, "text", "free"),
  biz_query: row(BACK, "text", "free"), // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7
  astro_self: row(OWN, "text", "metered"),
  // Zalo-platform actions: never reach an external channel (`platform:"zalo"` is also removed by the registry; this is the second lock)
  add_reaction: row(ALL, "action", "free"),
  send_sticker: row(ALL, "action", "free"),
  tag_member: row(ALL, "action", "free"),
  undo_message: row(OWN, "action", "free"),
  create_poll: row(ALL, "action", "free"),
  lock_poll: row(ALL, "action", "free"),
  get_group_info: row(ALL, "text", "free"),
  list_threads: row(OWN, "text", "free"),
  read_thread: row(OWN, "text", "free"),
  // [2026-10-17 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B5: gửi thay chủ - chỉ chủ, chỉ chat riêng (owner_dm), nháp → duyệt
  find_recipient: row(OWN, "text", "free"),
  send_to_contact: row(OWN, "action", "free"),
  approve_outbound: row(OWN, "action", "free"),
  broadcast_control: row(OWN, "action", "free"), // PHASE-0.146 S146-B7: dừng / tiếp / huỷ thông báo hàng loạt - chỉ chủ, chat riêng
  // [2026-10-17 11:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2: hợp đồng mẫu - chỉ chủ; compose_contract chỉ gửi file cho CHỦ xem (gửi khách là send_to_contact của 0.120)
  save_contract_template: row(OWN, "action", "free"),
  list_contract_templates: row(OWN, "text", "free"),
  compose_contract: row(OWN, "file", "free"),
  kick_member: row(OWN, "action", "free"),
  transfer_group_owner: row(OWN, "action", "free"),
  set_group_deputy: row(OWN, "action", "free"),
  list_pending_group_members: row(OWN, "text", "free"),
  review_pending_member: row(OWN, "action", "free"),
  set_group_member_blocked: row(OWN, "action", "free"),
  set_group_invite_link: row(OWN, "action", "free"),
  rename_group: row(OWN, "action", "free"),
  change_group_avatar: row(OWN, "action", "free"),
  pin_group_note: row(OWN, "action", "free"),
  // [2026-10-19 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1: thư ký nhóm Zalo - chủ + người được giao của nhóm (cổng group_tier); không bao giờ cho khách kênh ngoài
  group_brief: row(BACK, "text", "free"),
  group_save: row(BACK, "action", "free"),
  group_compile: row(BACK, "file", "metered"), // [2026-10-19 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4: gọi model theo trang
  group_track: row(BACK, "action", "free"),
  group_secretary: row(OWN, "action", "free"),
};

export type ChannelPolicy = { direction: "external" | "internal"; maxAudience: Audience; delivers: readonly Delivers[]; public: boolean };

const EXTERNAL_TEXT: ChannelPolicy = { direction: "external", maxAudience: "customer", delivers: ["text"], public: false };

/** What each declared channel can carry. A platform not listed is treated as external text-only (the safe default). */
export const CHANNEL_POLICY: Readonly<Record<string, ChannelPolicy>> = {
  messenger: { direction: "external", maxAudience: "customer", delivers: ["text", "image", "card"], public: false },
  fb: { direction: "external", maxAudience: "customer", delivers: ["text"], public: true },
  zalo_oa: { direction: "external", maxAudience: "customer", delivers: ["text", "image"], public: false },
  fb_group: { direction: "external", maxAudience: "customer", delivers: ["text"], public: true },
};

export const policyOf = (platform: string): ChannelPolicy => CHANNEL_POLICY[platform] ?? EXTERNAL_TEXT;

export const audienceRowOf = (key: string): ToolAudienceRow => TOOL_AUDIENCE[key] ?? UNDECLARED_TOOL;

const RANK: Record<Audience, number> = { customer: 0, staff: 1, owner: 2 };

/** The audience a turn gets on a channel: whoever speaks, never above the channel ceiling (a customer who happens to share the owner's uid is still a customer) */
export function effectiveAudience(speaker: Audience, platform: string): Audience {
  const ceiling = policyOf(platform).maxAudience;
  return RANK[speaker] <= RANK[ceiling] ? speaker : ceiling;
}

export type AudienceReason = "audience" | "cannot_deliver" | "heavy_needs_owner";
export type ToolOff = { key: string; reason: AudienceReason };

export const AUDIENCE_REASON_TEXT: Record<AudienceReason, string> = {
  audience: "Công cụ dành cho chủ / nhân viên, không dành cho khách",
  cannot_deliver: "Kênh này chưa gửi được loại kết quả của công cụ",
  heavy_needs_owner: "Công cụ tốn chi phí — chủ chưa cho phép dùng với khách",
};

/**
 * The ONE decision (doc 20 §2). Returns every tool of `allKeys` that must be OFF for this turn with the first reason found.
 * `allowHeavy` is the page owner's explicit opt-in (default false; the switch itself is a later step - nothing stores it yet).
 */
export function bizcityAudienceToolsOff(
  input: { speaker?: Audience; platform: string; allowHeavy?: boolean },
  allKeys: readonly string[] = TOOL_KEYS,
): ToolOff[] {
  const audience = effectiveAudience(input.speaker ?? "customer", input.platform);
  const policy = policyOf(input.platform);
  const out: ToolOff[] = [];
  for (const key of allKeys) {
    const t = audienceRowOf(key);
    if (!t.audience.includes(audience)) out.push({ key, reason: "audience" });
    else if (t.delivers !== "text" && t.delivers !== "action" && !policy.delivers.includes(t.delivers)) out.push({ key, reason: "cannot_deliver" });
    else if (audience === "customer" && t.cost === "heavy" && !input.allowHeavy) out.push({ key, reason: "heavy_needs_owner" });
  }
  return out;
}

/** Catalog tools that have no explicit audience row (the static test asserts this list is empty) */
export function undeclaredTools(allKeys: readonly string[] = TOOL_KEYS): string[] {
  return allKeys.filter((k) => !(k in TOOL_AUDIENCE));
}
