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
import { createScheduleTaskTool } from "./schedule-task-tool.js";
import { createSaveMemoryTool } from "./save-memory-tool.js";
import { createSendFileTool } from "./send-file-tool.js";
import { createSendStickerTool } from "./send-sticker-tool.js";
import { createTagMemberTool } from "./tag-member-tool.js";
import { createUndoMessageTool } from "./undo-message-tool.js";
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
    available: (scope) => (scope ? agentCoTts({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Cấu hình mục Giọng nói (TTS) cho agent này ở trang Agents",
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
    available: (scope) => (scope ? agentCoMusic({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Cấu hình mục Tạo nhạc cho agent này ở trang Agents",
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
    available: (scope) => (scope ? agentCoVideo({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Cấu hình mục Tạo video cho agent này ở trang Agents",
    // Gửi thẳng qua enqueueSend (câu báo + file), né trần ngày - cùng nhóm
    // create_image/create_music.
    runsInScheduledTurn: false,
    build: (ctx) => createVideoTool(ctx),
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
];
