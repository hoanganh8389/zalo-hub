import { getTuning } from "../../config/runtime-tuning-settings.js";
import { isImageGenConfigured } from "../../config/runtime-image-settings.js";
import { createAddReactionTool } from "./add-reaction-tool.js";
import { createExcelFileTool, createWordDocumentTool } from "./create-document-tools.js";
import { createPowerpointFileTool } from "./create-presentation-tool.js";
import {
  createCsvFileTool,
  createHtmlFileTool,
  createMarkdownFileTool,
  createPlainTextFileTool,
} from "./create-text-file-tools.js";
import { createImageTool } from "./create-image-tool.js";
import { agentCoMusic, createMusicTool } from "./create-music-tool.js";
import { agentCoTts, createVoiceTool } from "./create-voice-tool.js";
import { agentCoVideo, createVideoTool } from "./create-video-tool.js";
import { createPhotoVideoTool, photoVideoAvailable } from "./create-photo-video-tool.js"; // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4
import { createScheduleTaskTool } from "./schedule-task-tool.js";
import { createSaveMemoryTool } from "./save-memory-tool.js";
import { createSendFileTool } from "./send-file-tool.js";
import { createSendStickerTool } from "./send-sticker-tool.js";
import { createTagMemberTool } from "./tag-member-tool.js";
import { createUndoMessageTool } from "./undo-message-tool.js";
import { createSendSiteMediaTool } from "./site-media.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M2
import { createChannelProductCardTool } from "./channel-product-card-tool.js";
import { createChannelMediaTool } from "./channel-media-tool.js"; // [2026-10-28 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G
import { createSendOrderPaymentTool } from "./channel-order-payment-tool.js";
import { createPlaceOrderTool } from "./channel-place-order-tool.js";
import { createSendProductCardTool } from "./send-product-card-tool.js"; // [2026-10-09 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * Nhóm "action" của catalog tool - gửi/sửa thứ gì đó trên Zalo. Tách khỏi
 * `tool-catalog.ts` (đúng nếp tách theo NHÓM đã bàn ở phase 04) để không file
 * catalog nào vượt ngưỡng 200 dòng khi thêm tool mới.
 */
export const ACTION_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "add_reaction",
    platform: "zalo",
    label: "Thả cảm xúc",
    description: "Thả reaction (tim, like...) vào tin nhắn trong hội thoại",
    group: "action",
    // Không khoe: đây là phép lịch sự trong lúc trò chuyện, không phải việc ai
    // đó nhờ bot làm.
    keTrongKhaNang: false,
    // Lượt theo lịch không có tin thật nào (msgId rỗng) để mà thả reaction vào
    runsInScheduledTurn: false,
    build: (ctx) => createAddReactionTool(ctx),
  },
  {
    key: "send_file",
    platform: "zalo",
    label: "Gửi file",
    description: "Gửi file từ kho shared-files hoặc tải từ URL công khai rồi gửi",
    group: "action",
    // Gọi thẳng `enqueueSend` (rate-limiter THEO THREAD, không phải trần ngày)
    // để gửi - vào lượt theo lịch sẽ né hoàn toàn `SCHEDULER_MAX_PROACTIVE_PER_DAY`,
    // vì bộ đếm trần chỉ tăng ở đường `deliverProactively`/`reserveProactiveSlot`
    // của scheduler. Loại khỏi lượt theo lịch cho tới khi tool này đi qua đúng
    // đường đếm trần (đợt sau).
    runsInScheduledTurn: false,
    build: (ctx) => createSendFileTool(ctx),
  },
  {
    key: "create_word_document",
    platform: "zalo",
    label: "Tạo file Word",
    description: "Soạn nội dung thành file .docx (tiêu đề, đoạn văn, gạch đầu dòng, bảng) rồi gửi luôn",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createWordDocumentTool(ctx),
  },
  {
    key: "create_excel_file",
    platform: "zalo",
    label: "Tạo file Excel",
    description: "Soạn bảng số liệu thành file .xlsx có công thức tính sẵn rồi gửi luôn",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createExcelFileTool(ctx),
  },
  {
    key: "create_powerpoint_file",
    platform: "zalo",
    label: "Tạo file PowerPoint",
    description: "Soạn slide (tiêu đề, bullet, bảng, so sánh 2 cột) thành file .pptx rồi gửi luôn",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createPowerpointFileTool(ctx),
  },
  {
    key: "create_markdown_file",
    platform: "zalo",
    label: "Tạo file Markdown",
    description: "Soạn nội dung thành file .md (ghi chú, tài liệu kỹ thuật, checklist) rồi gửi luôn",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createMarkdownFileTool(ctx),
  },
  {
    key: "create_html_file",
    platform: "zalo",
    label: "Tạo file HTML",
    description: "Soạn trang .html xem được trên trình duyệt rồi gửi luôn (mã chạy được bị loại bỏ)",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createHtmlFileTool(ctx),
  },
  {
    key: "create_csv_file",
    platform: "zalo",
    label: "Tạo file CSV",
    description: "Soạn bảng dữ liệu thành file .csv để nạp vào Excel/Google Sheets rồi gửi luôn",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createCsvFileTool(ctx),
  },
  {
    key: "create_text_file",
    platform: "zalo",
    label: "Tạo file văn bản",
    description: "Soạn nội dung thành file .txt không định dạng rồi gửi luôn",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createPlainTextFileTool(ctx),
  },
  {
    key: "create_image",
    platform: "zalo",
    label: "Vẽ ảnh AI",
    description: "Vẽ ảnh mới hoặc sửa ảnh người dùng vừa gửi (đổi màu, xóa vật thể, đổi phong cách) rồi gửi luôn",
    group: "action",
    hasSettings: true,
    available: () => isImageGenConfigured(),
    unavailableHint: "Bấm Settings để cấu hình endpoint + model vẽ ảnh",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi 2 tin ("đang
    // vẽ..." rồi ảnh) thẳng qua enqueueSend, né trần ngày. Nặng nhất trong
    // nhóm 5 tool này: job every 5 phút + prompt "vẽ ảnh rồi [SILENT]" ra
    // hàng trăm tin chủ động/ngày mà trần không bao giờ chặn được.
    runsInScheduledTurn: false,
    build: (ctx) => createImageTool(ctx),
  },
  {
    key: "create_voice",
    platform: "zalo",
    label: "Tạo giọng nói (voice)",
    description: "Chuyển văn bản thành voice rồi gửi vào hội thoại (bong bóng nghe được)",
    group: "action",
    // Cấu hình TTS RIÊNG từng agent (trang Agents). Chỉ vào schema của agent khi
    // agent đó có đủ base URL + model + key TTS - scope không truyền (trang Tools
    // hỏi hạ tầng chung) thì coi là "được", badge thật do client tính theo agent.
    // D85-10 Z8-4: Settings ở trang Tools = TTS NỀN TẢNG (platform_tts_*), nguồn duy nhất của agent tenant
    hasSettings: true,
    available: (scope) => (scope ? agentCoTts({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Agent của tenant: Tools → Tạo giọng nói (voice) → Settings. Agent của cell: mục Giọng nói (TTS) ở trang Agents",
    // Gửi thẳng qua enqueueSend (upload + sendVoice), né trần ngày - CÙNG nhóm
    // với create_image/send_file.
    runsInScheduledTurn: false,
    build: (ctx) => createVoiceTool(ctx),
  },
  {
    key: "create_music",
    platform: "zalo",
    label: "Tạo nhạc AI",
    description: "Sáng tác bài hát/bản nhạc từ mô tả (thể loại, chủ đề, lời) rồi gửi vào hội thoại dạng file",
    group: "action",
    // Cấu hình OpenRouter RIÊNG từng agent (trang Agents). Chỉ vào schema khi
    // agent đó có đủ model + key - cùng nếp create_voice/agentCoTts.
    // D85-10 (2026-10-02): nút Settings ở trang Tools mở cấu hình NỀN TẢNG
    // (platform_music_*) - đây là nguồn DUY NHẤT agent của tenant (tenantId > 0)
    // dùng (registry.ts resolveMusic). Agent của cell (tenant 0) vẫn đọc mục
    // Tạo nhạc riêng ở trang Agents.
    hasSettings: true,
    available: (scope) => (scope ? agentCoMusic({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Agent của tenant: Tools → Tạo nhạc AI → Settings. Agent của cell: mục Tạo nhạc ở trang Agents",
    // Gửi thẳng qua enqueueSend (câu báo + file), né trần ngày - cùng nhóm
    // create_image/create_voice.
    runsInScheduledTurn: false,
    build: (ctx) => createMusicTool(ctx),
  },
  {
    key: "create_video",
    platform: "zalo",
    label: "Tạo video AI",
    description: "Tạo video ngắn từ mô tả (cảnh, chuyển động, không khí) rồi gửi vào hội thoại dạng file",
    group: "action",
    // Cấu hình OpenRouter RIÊNG từng agent (trang Agents). Chỉ vào schema khi
    // agent đó có đủ model + key - cùng nếp create_voice/create_music.
    // D85-10: cùng nếp create_music - Settings = cấu hình NỀN TẢNG (platform_video_*) cho tenant.
    hasSettings: true,
    available: (scope) => (scope ? agentCoVideo({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Agent của tenant: Tools → Tạo video AI → Settings. Agent của cell: mục Tạo video ở trang Agents",
    // Gửi thẳng qua enqueueSend (câu báo + file), né trần ngày - cùng nhóm
    // create_image/create_music.
    runsInScheduledTurn: false,
    build: (ctx) => createVideoTool(ctx),
  },
  {
    key: "create_photo_video",
    platform: "zalo",
    label: "Video từ ảnh",
    description: "Dựng video dọc có giọng đọc tiếng Việt + phụ đề từ chính các ảnh chủ vừa gửi (chạy nền, gửi lại khi xong)",
    group: "action",
    // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 (D110-1/D110-10): chỉ chủ số nhắn riêng. Vào schema khi MoneyPrinter được bật (PHOTO_VIDEO_ENABLED auto + MONEYPRINTER_API_KEY).
    // Dùng chung hạn mức `create_video` của gói (capabilityOfTool). Chạy nền nên KHÔNG gửi trong lượt; bộ chạy nền gửi bằng deliverProactively (đếm trần).
    ownerGate: "owner_dm",
    available: () => photoVideoAvailable(),
    unavailableHint: "Cần MONEYPRINTER_API_KEY (và MoneyPrinter chạy ở MONEYPRINTER_BASE_URL) trong env/.env của cell; PHOTO_VIDEO_ENABLED=off tắt hẳn",
    runsInScheduledTurn: false,
    build: (ctx) => createPhotoVideoTool(ctx),
  },
  {
    key: "tag_member",
    platform: "zalo",
    label: "Tag thành viên",
    description: "Nhắc tên (@mention) thành viên trong nhóm khi trả lời",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createTagMemberTool(ctx),
  },
  {
    key: "save_memory",
    label: "Ghi nhớ lâu dài",
    description: "Tự lưu fact về người dùng/nhóm để nhớ qua các phiên chat sau",
    group: "action",
    // Đường nội dung web đi vào trí nhớ vĩnh viễn là prompt injection thật, và
    // lượt theo lịch vốn không có phát ngôn nào của user để mà học
    runsInScheduledTurn: false,
    build: (ctx) => createSaveMemoryTool(ctx),
  },
  {
    key: "send_sticker",
    platform: "zalo",
    label: "Gửi sticker",
    description: "Tìm và gửi nhãn dán (sticker) Zalo theo từ khóa cảm xúc",
    group: "action",
    // Cùng lý do runsInScheduledTurn:false của send_file - gửi thẳng qua
    // enqueueSend, né trần ngày.
    runsInScheduledTurn: false,
    build: (ctx) => createSendStickerTool(ctx),
  },
  {
    key: "undo_message",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Thu hồi tin nhắn",
    description: "Thu hồi một tin CHỮ bot đã gửi trước đó - chỉ chủ tài khoản dùng được, chỉ trong chat riêng",
    group: "action",
    // Không khoe: năng lực riêng của chủ tài khoản, cùng lý do list_threads/
    // read_thread - khoe cho model kể với người lạ là tự tố "bot có thể xoá
    // tin theo lệnh ai đó", dễ bị dụ prompt injection thử xin thu hồi giùm.
    keTrongKhaNang: false,
    // Lượt theo lịch không có chủ tài khoản nào đang chat để mà ra lệnh thu hồi
    runsInScheduledTurn: false,
    build: (ctx) => createUndoMessageTool(ctx),
  },
  {
    key: "schedule_task",
    platform: "zalo",
    label: "Lịch hẹn",
    description: "Đặt/xem/sửa/hủy lịch để bot tự nhắn lại đúng cuộc trò chuyện này ở một mốc giờ trong tương lai",
    group: "action",
    // Tắt cả tính năng lịch hẹn (vòng tick không chạy nữa) thì tool cũng biến
    // khỏi schema - đặt job mới lúc đó vô nghĩa, không có gì nhặt job lên chạy
    available: () => getTuning("SCHEDULER_ENABLED"),
    unavailableHint: 'Bật "Bật lịch hẹn" trong Cấu hình > Lịch hẹn để dùng tool này',
    // Luật số 1 của Hermes: job không được đẻ job
    runsInScheduledTurn: false,
    build: (ctx) => createScheduleTaskTool(ctx),
  },
  {
    // [2026-10-09 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4/F8 — bước ⑤ Gợi ý của luật bác sĩ: thẻ ảnh + giá + link cho món ĐÃ CHỌN trong lượt (ref từ consult-result)
    key: "send_product_card",
    platform: "zalo",
    label: "Gửi thẻ sản phẩm",
    description: "Gửi thẻ (ảnh, tên, giá, tình trạng, link) của món vừa được gợi ý từ kết quả tìm sản phẩm của website",
    group: "action",
    // Chỉ có nghĩa khi lượt có công cụ tìm sản phẩm của website (nơi duy nhất điền axis.consultItems); job_due không gửi thẻ
    turnAvailable: (t) => !t.axis?.jobDue && (t.axis?.siteTools ?? []).some((d) => d.name === "commerce.search_products"),
    // Gửi thẳng qua enqueueSend (như send_file) - né trần ngày của lượt theo lịch
    runsInScheduledTurn: false,
    build: (ctx) => createSendProductCardTool(ctx),
  },
  {
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2 — thẻ sản phẩm của kênh chat (Messenger): xếp hàng, runner gửi sau câu trả lời chữ. Zalo giữ send_product_card (platform zalo)
    key: "place_order",
    label: "Đặt hàng cho khách (kênh chat)",
    description: "Khách tự đặt đơn trong Messenger: xem trước giá từ website, khách xác nhận, tạo đơn + giữ hàng + ghi khách mới vào CRM + gửi QR thanh toán",
    group: "action",
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W3 — chỉ lượt kênh chat có công cụ website; site mở order.place khi biết khách (header) và chủ không tắt (bizcity_guest_order)
    turnAvailable: (t) => t.axis?.surface === "channel" && !t.axis?.jobDue && (t.axis?.siteTools ?? []).some((d) => d.name === "commerce.search_products"),
    runsInScheduledTurn: false,
    build: (ctx) => createPlaceOrderTool(ctx),
  },
  {
    key: "send_order_payment",
    label: "Gửi thông tin thanh toán (kênh chat)",
    description: "Gửi QR chuyển khoản, tài khoản và nút Thanh toán của đơn khách vừa đặt trong Messenger (thông tin lấy từ website)",
    group: "action",
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — chỉ lượt kênh chat có công cụ website (nơi tra đơn); site đối chiếu khách với đơn
    turnAvailable: (t) => t.axis?.surface === "channel" && !t.axis?.jobDue && (t.axis?.siteTools ?? []).some((d) => d.name === "commerce.search_products"),
    runsInScheduledTurn: false,
    build: (ctx) => createSendOrderPaymentTool(ctx),
  },
  {
    key: "send_channel_card",
    label: "Gửi thẻ sản phẩm (kênh chat)",
    description: "Xếp thẻ (ảnh, tên, giá, nút xem) của món vừa gợi ý để gửi ngay sau câu trả lời trong Messenger",
    group: "action",
    turnAvailable: (t) => t.axis?.surface === "channel" && !t.axis?.jobDue && (t.axis?.siteTools ?? []).some((d) => d.name === "commerce.search_products"),
    runsInScheduledTurn: false,
    build: (ctx) => createChannelProductCardTool(ctx),
  },
  {
    // [2026-10-28 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — the original photo of a public Kho note on Messenger (after the text, like a card)
    key: "send_channel_media",
    label: "Gửi ảnh gốc từ Kho (kênh chat)",
    description: "Xếp ảnh gốc (poster, bảng giá) của tài liệu trong Kho tri thức để gửi ngay sau câu trả lời trong Messenger",
    group: "action",
    turnAvailable: (t) => t.axis?.surface === "channel" && !t.axis?.jobDue && (t.axis?.siteMedia ?? []).length > 0,
    runsInScheduledTurn: false,
    build: (ctx) => createChannelMediaTool(ctx),
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M2 (media-out@1) — gửi ẢNH website (sản phẩm, bài viết, thư viện, ảnh bài vừa đăng) thay vì chỉ link
    key: "send_site_media",
    platform: "zalo",
    label: "Gửi ảnh từ website",
    description: "Gửi ảnh mà công cụ website của lượt này trả về (sản phẩm, bài viết, thư viện ảnh) thẳng vào chat",
    group: "action",
    // Chỉ khi lượt có công cụ website (nơi duy nhất điền axis.siteMedia); job_due không gửi
    // [2026-10-28 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-G5 — also when the turn already collected media (Kho photos of a guest turn: no site tool list there)
    turnAvailable: (t) => !t.axis?.jobDue && ((t.axis?.siteTools ?? []).length > 0 || (t.axis?.siteMedia ?? []).length > 0),
    runsInScheduledTurn: false,
    build: (ctx) => createSendSiteMediaTool(ctx),
  },
];
