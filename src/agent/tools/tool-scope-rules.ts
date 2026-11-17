// [2026-10-26 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B6/C2 (D141-3/4/5/6, doc 20 §1–3) — các luật CỐ ĐỊNH của khung năng lực: năm luồng (`flow-frame@1`), lĩnh vực, vai Guru ⇒ lĩnh vực (`role-scope@1.1`).
// Dữ liệu thuần (không import tool-catalog) để bộ sinh `scripts/gen-tool-scope.ts` và cổng cùng dùng một nguồn.

export const DOMAINS = ["brain", "ledger", "document", "contract", "research", "schedule", "meeting", "contacts", "commerce", "social", "website", "apps", "media", "zalo", "zalo_group", "settings"] as const;
export type Domain = (typeof DOMAINS)[number];
export const FLOWS = ["owner_chat", "care", "group", "background", "scheduled"] as const;
export type Flow = (typeof FLOWS)[number];

/** nhãn tiếng Việt của lĩnh vực — thứ tự = chuỗi second brain: lưu trữ/tra cứu ⇒ ghi sổ ⇒ sản xuất ⇒ hành động kênh */
export const DOMAIN_LABEL: Readonly<Record<Domain, string>> = {
  brain: "Lưu trữ & tra cứu sổ",
  ledger: "Ghi sổ",
  research: "Tra cứu & nghiên cứu",
  document: "Soạn tài liệu",
  contract: "Hợp đồng",
  media: "Ảnh · giọng · nhạc · video",
  social: "Mạng xã hội",
  schedule: "Lịch & nhắc việc",
  meeting: "Cuộc họp & ghi âm",
  contacts: "Liên hệ & gửi thay",
  commerce: "Bán hàng & đơn",
  zalo: "Chat Zalo",
  zalo_group: "Nhóm Zalo",
  apps: "Ứng dụng đã kết nối",
  website: "Website",
  settings: "Cài đặt & Guru",
};

export type FlowFrameEntry = { domains: readonly Domain[] | "*"; cap: number | null; role_cut: boolean; priority?: readonly string[] };
/**
 * `flow-frame@1` — khung lĩnh vực + trần tool của từng luồng.
 * - owner_chat: trần 16 thực thi bằng vòng A/B/C của toolset (≤ 8+5+3), không cắt tĩnh ở đây (còn `more_tools` bù).
 * - care / group: trần cắt tĩnh theo `priority` (tool khách thật sự dùng trước, tool site MCP sau đó, rồi tới phần còn lại).
 * - care GIỮ document/media: tool tạo file là `platform:"zalo"` nên Messenger đã bị cổng `no_zalo` chặn từ trước; chỉ còn khách Zalo 1-1 đang dùng thật (test message-turn-tool-sends). Q141-2 sửa: tắt theo Guru trong ma trận, không tắt cứng. Group giữ vì nhóm cộng đồng đang dùng (ca ZEUS TEAM 14114).
 */
export const FLOW_FRAME: Readonly<Record<Flow, FlowFrameEntry>> = {
  owner_chat: { domains: DOMAINS, cap: 16, role_cut: true },
  care: {
    domains: ["brain", "research", "commerce", "zalo", "schedule", "document", "media"],
    cap: 16,
    role_cut: false,
    priority: ["get_datetime", "notebook_search", "product_lookup", "send_product_card", "place_order", "send_order_payment", "send_channel_card", "send_channel_media", "send_site_media", "read_file", "web_search", "schedule_task", "send_file", "create_word_document", "create_excel_file", "create_image", "tag_member", "add_reaction", "save_memory"],
  },
  group: {
    domains: ["brain", "research", "document", "media", "meeting", "schedule", "commerce", "zalo", "zalo_group"],
    cap: 16,
    role_cut: false,
    // [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] ca nhóm ZEUS 20:36 "tạo ảnh…" ⇒ "công cụ vẽ ảnh chưa được bật" although it is on: create_image was not in this list, so the cap (16) cut it after the site tools
    priority: ["get_datetime", "send_site_media", "tag_member", "get_group_info", "notebook_search", "web_search", "create_image", "group_brief", "group_save", "group_compile", "group_track", "read_file", "create_word_document", "create_excel_file", "add_reaction", "schedule_task", "send_file"],
  },
  background: { domains: "*", cap: 3, role_cut: false },
  scheduled: { domains: "*", cap: null, role_cut: false },
};

/** nhóm executor (17) ⇒ lĩnh vực (D141-4) */
export const GROUP_TO_DOMAIN: Readonly<Record<string, Domain>> = {
  astro: "brain", notebook: "brain", apps: "apps", website: "website", zalo_chat: "zalo", commerce: "commerce", contract: "contract", contacts: "contacts",
  research: "research", document: "document", social: "social", ledger: "ledger", media: "media", meeting: "meeting", settings: "settings", schedule: "schedule", zalo_group: "zalo_group",
};

/** ngoại lệ theo từng tool (chuỗi second brain: nhận tệp / đọc / học = "brain"; sổ = "ledger") */
export const TOOL_DOMAIN_OVERRIDE: Readonly<Record<string, Domain>> = {
  get_datetime: "brain", read_image: "brain", read_file: "brain", read_document: "brain", document_ocr: "brain", learn_document: "brain", send_document: "brain", send_documents: "brain", // [2026-10-27 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5
 
  save_memory: "brain", delete_document: "brain", book_export: "ledger", biz_customer_find: "contacts", biz_query: "commerce", scrape_social_data: "social", // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7
  request_deep_analysis: "research", request_harness: "research", get_group_info: "zalo_group", add_reaction: "zalo", send_channel_card: "commerce", send_site_media: "zalo",
};

/** tool chỉ có nghĩa ở kênh chăm sóc (Messenger…): hôm nay viết 3 lần bằng `turnAvailable`; từ nay là dữ liệu */
export const CHANNEL_ONLY_TOOLS: ReadonlySet<string> = new Set(["place_order", "send_order_payment", "send_channel_card", "send_channel_media"]);

/** vai Guru ⇒ lĩnh vực (role-scope@1.1). `null` = tất cả. "brain" luôn có. */
export const ROLE_DOMAINS: Readonly<Record<string, readonly Domain[] | null>> = {
  personal: null,
  care: ["brain", "ledger", "document", "schedule", "contacts", "commerce", "apps", "research", "zalo", "zalo_group"],
  sales: ["brain", "ledger", "document", "commerce", "contacts", "schedule", "apps", "social", "research", "zalo", "zalo_group"],
  teach: ["brain", "document", "research", "media", "meeting", "schedule", "zalo", "zalo_group"],
  legal: ["brain", "ledger", "document", "contract", "research", "schedule", "zalo", "zalo_group"],
  content: ["brain", "document", "media", "social", "research", "website", "schedule", "zalo", "zalo_group"],
  none: ["brain", "zalo", "schedule"],
};
