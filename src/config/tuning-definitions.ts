/**
 * Danh mục tham số chỉnh được từ dashboard, thay vì phải mở `.env` rồi khởi
 * động lại bot.
 *
 * MỘT nguồn sự thật cho cả ba phía: giá trị hiệu lực lúc chạy, ràng buộc khi
 * lưu, và giao diện (nhãn + gợi ý + nhóm đều lấy từ đây). Thêm tham số mới chỉ
 * cần thêm một dòng ở file này - không phải sửa route, không phải sửa web.
 *
 * Chỉ đưa vào đây thứ đọc LẠI mỗi lần dùng. Tham số đọc một lần lúc khởi động
 * (cổng dashboard, mật khẩu, đường log) thì đổi nóng không có tác dụng, để
 * nguyên trong `.env` còn trung thực hơn là bày một ô nhập không ăn thua.
 *
 * `min`/`max` khớp đúng schema Zod trong `env.ts`: hai nơi lệch nhau thì hoặc
 * dashboard cho nhập giá trị mà env từ chối, hoặc chặn oan giá trị hợp lệ.
 */

import type { env } from "./env.js";

/** Tên tham số trùng KHỚP tên biến môi trường - env chính là giá trị mặc định */
export type TuningKey = keyof typeof TUNING_BY_KEY;

export type TuningGroup = {
  id: string;
  title: string;
  /** Câu giải thích nhóm này ảnh hưởng tới cái gì */
  hint: string;
  /**
   * Câu dẫn ngắn hiện ở nav trái. TÁCH khỏi `hint` vì hai chỗ cần độ dài khác
   * hẳn nhau: nav là ô hẹp (2 dòng là hết chỗ), panel chi tiết có cả chiều
   * ngang để giải thích cho đủ ý. Dùng chung một câu thì hoặc nav bị cắt chữ,
   * hoặc panel cụt lủn.
   */
  navHint: string;
};

export type TuningDef = {
  group: string;
  label: string;
  hint: string;
} & (
  | { kind: "number"; min: number; max: number; unit?: string }
  | { kind: "boolean" }
  | { kind: "enum"; options: readonly string[] }
  // Danh sách chọn quá dài để nhét vào `enum` (418 tên timezone IANA) nên
  // KHÔNG gửi options qua JSON - trình duyệt tự dựng bằng
  // `Intl.supportedValuesOf("timeZone")`, đúng bộ dữ liệu server cũng dùng để
  // kiểm hợp lệ. Gõ tay tên zone là đường sai chính tả rồi lệch giờ âm thầm.
  | { kind: "timezone" }
);

export const TUNING_GROUPS: TuningGroup[] = [
  {
    // Nhóm KHÔNG có tham số nào - nội dung là form nhà cung cấp LLM do trình
    // duyệt gắn vào (`extra` của TuningDetailPanel), giống cách "Đổi mật khẩu"
    // đang nằm trong nhóm Chung.
    //
    // Cố ý KHÔNG biến 4 ô đó thành tham số ở đây: trang này tự lưu từng ô lúc
    // rời ô, mà lưu Base URL mới trong khi Model còn của nhà cũ là bot gọi sai
    // suốt quãng giữa. Form riêng có nút Lưu tường minh và nút Test kết nối.
    //
    // Đứng ĐẦU danh sách vì đây là việc phải làm đầu tiên khi cài mới - thiếu
    // nó thì bot không trả lời được tin nào.
    id: "providers",
    title: "Nhà cung cấp LLM",
    navHint: "API key, model, base URL",
    hint: "Nguồn cấu hình LLM chính cho mọi agent - áp dụng ngay, không cần khởi động lại bot.",
  },
  {
    id: "general",
    title: "Chung",
    navHint: "Múi giờ, mật khẩu, đặt lại",
    hint: "Múi giờ bot dùng để hiểu thời gian, mật khẩu đăng nhập dashboard và nút đặt lại toàn bộ cấu hình.",
  },
  {
    id: "turn",
    title: "Lượt trả lời",
    navHint: "Giới hạn số lượt trả lời",
    hint: "Bot được phép làm bao nhiêu, trong bao lâu, nghĩ kỹ tới đâu.",
  },
  {
    id: "context",
    title: "Ngữ cảnh & Trí nhớ",
    navHint: "Quản lý ngữ cảnh hội thoại",
    hint: "Bot nhớ lại bao nhiêu trước khi trả lời.",
  },
  {
    id: "web",
    title: "Tra cứu web",
    navHint: "Thiết lập tìm kiếm thông tin",
    hint: "Số nguồn và lượng chữ đọc từ mỗi trang.",
  },
  {
    id: "documents",
    title: "Tạo file tài liệu",
    navHint: "Xuất dữ liệu & báo cáo",
    hint: "Trần kích thước và số file mỗi giờ, dùng chung cho Word, Excel, PDF, Markdown, HTML, CSV, văn bản.",
  },
  {
    id: "images",
    title: "Vẽ ảnh",
    navHint: "Tạo và chỉnh sửa hình ảnh",
    hint: "Số ảnh mỗi giờ và thời gian chờ nhà cung cấp.",
  },
  {
    id: "music",
    title: "Tạo nhạc",
    navHint: "Sinh bài hát bằng AI",
    hint: "Trần số bài hát mỗi giờ và thời gian chờ OpenRouter/Lyria - config API key nằm ở trang Agents (riêng từng agent).",
  },
  {
    id: "video",
    title: "Tạo video",
    navHint: "Sinh video bằng AI",
    hint: "Trần số video mỗi giờ và thời gian chờ OpenRouter/Seedance - config API key nằm ở trang Agents (riêng từng agent).",
  },
  {
    id: "sending",
    title: "Gửi tin trên Zalo",
    navHint: "Cấu hình gửi tin nhắn",
    hint: "Cách bot chia tin và giãn nhịp gửi cho tự nhiên.",
  },
  {
    id: "logs",
    title: "Trace và dọn dẹp",
    navHint: "Nhật ký & lưu trữ",
    hint: "Ghi lại bao nhiêu, giữ trong bao lâu.",
  },
  {
    id: "schedule",
    title: "Lịch hẹn",
    navHint: "Quản lý lịch hẹn",
    hint: "Bot tự nhắn theo lịch: tần suất quét, trần chống spam, giữ log bao lâu.",
  },
  {
    id: "safety",
    title: "Phát hiện dồn dập trong nhóm",
    navHint: "Chống bot rác/spam trong nhóm",
    hint: "Ngưỡng đếm nhịp gửi tin, cửa sổ im lặng sau khi cảnh báo, và cửa sổ chờ admin phản đối trước khi tự động kick (bật/tắt tính năng kick ở trang Account của từng tài khoản).",
  },
  {
    id: "hub",
    title: "Cell zalo-hub (Router Hub)",
    navHint: "Tenant, on-behalf, tài liệu",
    hint: "Tham số của cell khi chạy sau Router Hub: tạm dừng bot khi nhân viên gõ tay, lùi khi on-behalf bị từ chối, hàng công bằng theo tenant, semaphore dựng tài liệu.",
  },
];

const TUNING_BY_KEY = {
  // --- Chung ---
  BOT_TIMEZONE: {
    kind: "timezone",
    group: "general",
    label: "Múi giờ của bot",
    hint: 'Bot sẽ hiểu "hôm nay", "3 giờ chiều" theo múi giờ bạn chọn. Sai múi giờ có thể dẫn đến nhắc lịch sai thời gian.',
  },

  // --- Lượt trả lời ---
  LLM_MAX_STEPS: {
    kind: "number",
    group: "turn",
    label: "Số bước tối đa mỗi lượt",
    hint: "Một bước là một lần bot nói chuyện với model, có thể gọi nhiều công cụ cùng lúc. Trò chuyện thường tốn 1 bước, tra cứu web 3-5 bước. Hết bước mà chưa xong thì bot chạy thêm một lượt chốt để trả lời bằng dữ liệu đã có.",
    min: 1,
    max: 30,
    unit: "bước",
  },
  LLM_MAX_OUTPUT_TOKENS: {
    kind: "number",
    group: "turn",
    label: "Trần token bot viết ra",
    hint: "Tính cho TỪNG bước, không phải cả lượt. Phải đủ chỗ cho bước tốn nhất là tạo file: bot viết cả nội dung file vào lệnh gọi công cụ. Hạ xuống dưới 12.000 thì phải hạ trần ký tự tài liệu theo.",
    min: 256,
    max: 200_000,
    unit: "token",
  },
  LLM_TURN_TIMEOUT_MS: {
    kind: "number",
    group: "turn",
    label: "Trần thời gian mỗi lượt",
    hint: "Bỏ cuộc khi cả lượt chạy quá lâu, tránh một cuộc trò chuyện bị treo cứng làm mọi tin nhắn sau phải xếp hàng. PHẢI lớn hơn thời gian chờ vẽ ảnh, vì lúc vẽ ảnh cũng tính vào lượt.",
    min: 60_000,
    max: 3_600_000,
    unit: "ms",
  },
  LLM_REASONING_EFFORT: {
    kind: "enum",
    group: "turn",
    label: "Mức suy nghĩ mặc định",
    hint: "Không bật thì bot lướt qua dữ liệu dài mà không nghĩ từng bước - đã gặp thật: dữ liệu đã có sẵn trong ngữ cảnh mà bot vẫn bảo chưa lấy được. Từng agent đặt riêng được, để trống là theo mức này.",
    options: ["off", "low", "medium", "high", "xhigh"],
  },
  TOOL_LOOP_SAME_ARGS_BLOCK: {
    kind: "number",
    group: "turn",
    label: "Chặn khi lặp y hệt",
    hint: "Bot gọi cùng một công cụ với cùng tham số và cùng bị lỗi bấy nhiêu lần thì dừng, không thử tiếp. Thử lại y hệt sau khi đã hỏng vài lần là vô vọng, chỉ tốn thêm bước và bắt người dùng đợi.",
    min: 2,
    max: 30,
    unit: "lần",
  },
  TOOL_LOOP_SAME_TOOL_BLOCK: {
    kind: "number",
    group: "turn",
    label: "Chặn khi một công cụ lỗi liên tục",
    hint: "Cùng một công cụ lỗi bấy nhiêu lần trong một lượt thì dừng, dù mỗi lần thử tham số khác nhau. Ngưỡng cao hơn mức trên vì đổi tham số còn có thể là đang dò tìm.",
    min: 2,
    max: 50,
    unit: "lần",
  },
  TOOL_LOOP_NO_PROGRESS_BLOCK: {
    kind: "number",
    group: "turn",
    label: "Chặn khi tra mãi ra cùng kết quả",
    hint: "Công cụ CHỈ ĐỌC (tìm kiếm, đọc trang) trả về đúng một kết quả bấy nhiêu lần thì dừng - gọi thêm không có gì mới. Không áp cho công cụ gửi hay sửa, vì gửi hai lần giống nhau là chuyện bình thường.",
    min: 2,
    max: 30,
    unit: "lần",
  },
  LLM_CACHE_SESSION_ENABLED: {
    kind: "boolean",
    group: "turn",
    label: "Bật prompt cache theo phiên",
    hint: "Gửi kèm mã phiên ổn định theo cuộc trò chuyện để router tái dùng phần đầu prompt, rẻ hơn nhiều. Chỉ tắt khi router đổi quy ước hoặc cần mỗi lượt hoàn toàn độc lập.",
  },
  MID_TURN_INJECTION_ENABLED: {
    kind: "boolean",
    group: "turn",
    label: "Nhận tin nhắn thêm giữa chừng",
    hint: "Bot đang làm dở mà bạn nhắn thêm thì nó đọc luôn và tính vào việc đang làm, thay vì làm xong theo yêu cầu cũ rồi mới đọc. Tắt đi thì tin nhắn thêm phải đợi hết lượt.",
  },
  BUSY_ACK_AFTER_MS: {
    kind: "number",
    group: "sending",
    label: "Nhắn trấn an khi bắt chờ quá lâu",
    hint: "Việc chạy lâu hơn ngần này mà có người nhắn thêm thì bot nói một câu cho biết vẫn đang làm. Mặc định 10 phút vì trước đó dấu 'đang nhập...' đã nói thay rồi. Đặt 0 để không bao giờ nhắn câu này.",
    min: 0,
    max: 3_600_000,
    unit: "ms",
  },

  // --- Ngữ cảnh và trí nhớ ---
  HISTORY_CONTEXT_LIMIT: {
    kind: "number",
    group: "context",
    label: "Số tin nhắn nạp lại",
    hint: "Bot đọc lại bấy nhiêu tin gần nhất mỗi lượt. Tăng thì bot nhớ dai hơn nhưng mỗi lượt tốn thêm token, và mỗi bước đều gửi lại toàn bộ.",
    min: 1,
    max: 200,
    unit: "tin",
  },
  LLM_CONTEXT_WINDOW: {
    kind: "number",
    group: "context",
    label: "Trần token mỗi lần gọi model",
    hint: "Khác với số tin nạp lại: một tin Zalo có thể rất dài, nên đếm tin không chặn được ngữ cảnh phình. Vượt mức này bot tự bỏ bớt ảnh cũ trước, rồi mới bỏ tin cũ - phần bỏ đi vẫn còn trong bản tóm tắt. Đặt theo cửa sổ của model đang chạy; agent dùng model khác đặt riêng được ở trang Agents.",
    min: 4_000,
    max: 2_000_000,
    unit: "token",
  },
  HISTORY_IMAGE_CONTEXT_LIMIT: {
    kind: "number",
    group: "context",
    label: "Số ảnh cũ kèm lại",
    hint: "Để bot xem lại được ảnh gửi vài phút trước - quan trọng trong nhóm, vì Zalo hay tách nhiều ảnh gửi cùng lúc thành nhiều tin riêng, còn câu @mention bot lại tới SAU đó ở 1 tin chữ riêng. Ảnh rất tốn token (nhân theo số bước xử lý của lượt) nên đừng để cao.",
    min: 0,
    max: 20,
    unit: "ảnh",
  },
  SUMMARY_TRIGGER_MESSAGES: {
    kind: "number",
    group: "context",
    label: "Tóm tắt sau mỗi",
    hint: "Cứ bấy nhiêu tin thì bot tóm tắt lại đoạn đã trôi khỏi cửa sổ nhớ, để chuyện cũ không mất hẳn.",
    min: 5,
    max: 500,
    unit: "tin",
  },
  MEMORY_MAX_FACTS_PER_SUBJECT: {
    kind: "number",
    group: "context",
    label: "Số điều ghi nhớ mỗi người",
    hint: "Trần số mẩu thông tin bot tự lưu về một người.",
    min: 1,
    max: 1000,
    unit: "mục",
  },
  HISTORY_MAX_MESSAGES_PER_THREAD: {
    kind: "number",
    group: "context",
    label: "Giữ lịch sử mỗi cuộc trò chuyện",
    hint: "Tin cũ hơn mức này bị xóa khỏi cơ sở dữ liệu. Khác với số tin nạp lại: đây là lưu trữ, kia là thứ bot đọc.",
    min: 20,
    max: 100_000,
    unit: "tin",
  },
  HISTORY_RETENTION_DAYS: {
    kind: "number",
    group: "context",
    label: "Giữ tin của khách (tenant)",
    hint: "Chỉ áp cho số Zalo của site qua BizCity Hub: tin cũ hơn bấy nhiêu ngày bị xóa khỏi cell, lịch sử đầy đủ nằm ở CRM của site. Số tin giữ mỗi hội thoại theo \"Số tin nhắn nạp lại\" của site (kẹp 20-200).",
    min: 1,
    max: 30,
    unit: "ngày",
  },

  // --- Tra cứu web ---
  WEB_SEARCH_MAX_RESULTS: {
    kind: "number",
    group: "web",
    label: "Số kết quả tìm kiếm",
    hint: "Mỗi lần tìm trả về bấy nhiêu đường dẫn để bot chọn đọc tiếp.",
    min: 1,
    max: 10,
    unit: "kết quả",
  },
  WEB_FETCH_MAX_CHARS: {
    kind: "number",
    group: "web",
    label: "Trần chữ đọc từ mỗi trang",
    hint: "Cắt bớt trang quá dài. Đặt thấp quá thì phần cần tìm nằm sau chỗ cắt - đã gặp thật: bảng dữ liệu cần đọc nằm sau ký tự thứ 8.300.",
    min: 2000,
    max: 100_000,
    unit: "ký tự",
  },

  // --- Tạo file ---
  DOCUMENT_MAX_PER_HOUR: {
    kind: "number",
    group: "documents",
    label: "Số file mỗi giờ",
    hint: "Chặn việc đốt token và gửi file dồn dập.",
    min: 1,
    max: 200,
    unit: "file",
  },
  DOCUMENT_MAX_BLOCKS: {
    kind: "number",
    group: "documents",
    label: "Số phần tối đa",
    hint: "Mỗi tiêu đề, đoạn văn hay bảng tính là một phần.",
    min: 1,
    max: 500,
    unit: "phần",
  },
  DOCUMENT_MAX_ROWS: {
    kind: "number",
    group: "documents",
    label: "Số dòng mỗi bảng",
    hint: "Trần cho một bảng trong Word hoặc một sheet Excel.",
    min: 1,
    max: 5000,
    unit: "dòng",
  },
  DOCUMENT_MAX_CHARS: {
    kind: "number",
    group: "documents",
    label: "Trần ký tự cả file",
    hint: "Phải nhỏ hơn trần token bot viết ra, nếu không bot bị cắt giữa chừng khi đang viết nội dung file và mất cả lượt.",
    min: 500,
    max: 500_000,
    unit: "ký tự",
  },
  DOCUMENT_MAX_SHEETS: {
    kind: "number",
    group: "documents",
    label: "Số sheet mỗi file Excel",
    hint: "",
    min: 1,
    max: 50,
    unit: "sheet",
  },
  DOCUMENT_MAX_SLIDES: {
    kind: "number",
    group: "documents",
    label: "Số slide mỗi file PowerPoint",
    hint: "",
    min: 1,
    max: 100,
    unit: "slide",
  },

  // --- Vẽ ảnh ---
  IMAGE_GEN_MAX_PER_HOUR: {
    kind: "number",
    group: "images",
    label: "Số ảnh mỗi giờ",
    hint: "Vẽ ảnh tốn tiền và tốn thời gian, nên có trần theo giờ.",
    min: 1,
    max: 100,
    unit: "ảnh",
  },
  IMAGE_GEN_STALL_MS: {
    kind: "number",
    group: "images",
    label: "Bỏ cuộc khi im lặng quá",
    hint: "Đếm khoảng LẶNG giữa hai tín hiệu, không phải tổng thời gian. Nhà cung cấp còn gửi tín hiệu sống thì cứ chờ tiếp, dù ảnh khó vẽ mất vài phút.",
    min: 30_000,
    max: 300_000,
    unit: "ms",
  },
  IMAGE_GEN_TIMEOUT_MS: {
    kind: "number",
    group: "images",
    label: "Trần thời gian mỗi ảnh",
    hint: "Chặn trên cho cả lần vẽ. Phải nhỏ hơn trần thời gian mỗi lượt, nếu không lượt bị cắt trước khi ảnh kịp xong.",
    min: 30_000,
    max: 1_800_000,
    unit: "ms",
  },
  // --- Tạo nhạc ---
  MUSIC_GEN_MAX_PER_HOUR: {
    kind: "number",
    group: "music",
    label: "Số bài hát mỗi giờ",
    hint: "Tạo nhạc tốn tiền thật ($0,08/bài) và tốn thời gian, nên có trần theo giờ TÍNH THEO THREAD (giống trần vẽ ảnh) - dùng chung một trần cho mọi agent, dù mỗi agent tự cấu hình API key OpenRouter riêng.",
    min: 1,
    max: 100,
    unit: "bài",
  },
  MUSIC_GEN_STALL_MS: {
    kind: "number",
    group: "music",
    label: "Bỏ cuộc khi im lặng quá",
    hint: "Đếm khoảng LẶNG giữa hai đoạn audio nhận được, không phải tổng thời gian. Còn nhận được dữ liệu thì cứ chờ tiếp, dù bài hát dài mất vài phút.",
    min: 30_000,
    max: 300_000,
    unit: "ms",
  },
  MUSIC_GEN_TIMEOUT_MS: {
    kind: "number",
    group: "music",
    label: "Trần thời gian mỗi bài hát",
    hint: "Chặn trên cho cả lần tạo nhạc. Phải nhỏ hơn trần thời gian mỗi lượt (LLM_TURN_TIMEOUT_MS). Đo thật trên OpenRouter: bài hát đầy đủ mất 37-63 giây.",
    min: 30_000,
    max: 1_800_000,
    unit: "ms",
  },
  // --- Tạo video ---
  VIDEO_GEN_MAX_PER_HOUR: {
    kind: "number",
    group: "video",
    label: "Số video mỗi giờ",
    hint: "Tạo video tốn tiền thật và tốn thời gian (có thể vài phút/video), nên có trần theo giờ TÍNH THEO THREAD - dùng chung một trần cho mọi agent, dù mỗi agent tự cấu hình API key OpenRouter riêng.",
    min: 1,
    max: 100,
    unit: "video",
  },
  VIDEO_GEN_TIMEOUT_MS: {
    kind: "number",
    group: "video",
    label: "Trần thời gian mỗi video",
    hint: "Chặn trên cho cả lần tạo (submit + poll tới lúc xong). Phải nhỏ hơn trần thời gian mỗi lượt (LLM_TURN_TIMEOUT_MS). OpenRouter không công bố mốc thời gian thật nên để rộng.",
    min: 30_000,
    max: 1_800_000,
    unit: "ms",
  },
  PDF_RENDER_TIMEOUT_MS: {
    kind: "number",
    group: "documents",
    label: "Trần thời gian in PDF",
    hint: "Chặn trên cho cả lần mở Chrome và in ra PDF. Tài liệu bình thường xong trong 2-4 giây; đặt cao hơn nếu máy yếu hoặc tài liệu rất dài. Phải nhỏ hơn trần thời gian mỗi lượt.",
    min: 10_000,
    max: 300_000,
    unit: "ms",
  },
  IMAGE_GEN_QUALITY: {
    kind: "enum",
    group: "images",
    label: "Mức chi tiết khi vẽ",
    hint: 'Đo A/B cùng prompt: "Cao" ra ảnh giàu chi tiết hơn hẳn mà không chậm hơn, đổi lại nhà cung cấp thường tính phí cao hơn. Hạ xuống "Vừa" nếu thấy tốn. Hai mức cuối là của dòng dall-e.',
    options: ["auto", "low", "medium", "high", "standard", "hd"],
  },

  // --- Gửi tin ---
  ZALO_IMAGE_QUALITY: {
    kind: "enum",
    group: "sending",
    label: "Cỡ ảnh tải về từ Zalo",
    hint: "Ảnh người dùng gửi được tải ở cỡ này để bot xem. Nét nhất thì đắt gấp mấy lần token, nhỏ nhất thì rẻ nhưng hay mất chữ số trên giấy tờ.",
    options: ["thumb", "normal", "hd"],
  },
  ZALO_RICH_TEXT_ENABLED: {
    kind: "boolean",
    group: "sending",
    label: "Định dạng chữ trên Zalo",
    hint: "Dịch in đậm, tiêu đề, danh sách của model thành định dạng thật của Zalo thay vì xóa đi. Tắt thì quay lại chữ phẳng.",
  },
  ZALO_RICH_TEXT_MAX_PAYLOAD_BYTES: {
    kind: "number",
    group: "sending",
    label: "Trần byte tin có định dạng",
    hint: "Zalo từ chối tin khi chữ + định dạng cộng lại quá lớn. Đo thật: 3281 byte gửi được, 3712 byte bị chối. Vượt trần thì tin tự cắt nhỏ hơn.",
    min: 1000,
    max: 3600,
    unit: "byte",
  },
  ZALO_MAX_MESSAGE_CHARS: {
    kind: "number",
    group: "sending",
    label: "Ký tự mỗi tin",
    hint: "Zalo chặn tin quá dài nên câu trả lời dài bị chia nhỏ.",
    min: 500,
    max: 4000,
    unit: "ký tự",
  },
  ZALO_MAX_MESSAGE_PARTS: {
    kind: "number",
    group: "sending",
    label: "Số đoạn tối đa",
    hint: "Câu trả lời dài hơn mức này thì phần dư bị bỏ, tránh bot xả một tràng chục tin liên tiếp.",
    min: 1,
    max: 20,
    unit: "đoạn",
  },
  MESSAGE_BATCH_DEBOUNCE_MS: {
    kind: "number",
    group: "sending",
    label: "Chờ gộp tin",
    hint: "Người ta hay gửi ảnh rồi mới gõ chú thích. Chờ một nhịp rồi mới xử lý thì bot hiểu trọn ý thay vì trả lời hai lần.",
    min: 0,
    max: 15_000,
    unit: "ms",
  },
  REPLY_STREAM_PARTS: {
    kind: "boolean",
    group: "sending",
    label: "Gửi từng đoạn khi đang soạn",
    hint: "Bật thì đoạn đầu tới khách ngay khi model viết xong nó, không chờ cả câu trả lời - khách thấy bot phản hồi sớm hơn. Tắt = gửi một lần khi xong (hành vi cũ).",
  },
  REPLY_STREAM_MIN_CHARS: {
    kind: "number",
    group: "sending",
    label: "Độ dài tối thiểu mỗi đoạn gửi sớm",
    hint: "Chỉ gửi sớm khi đoạn đã đủ dài; đoạn ngắn hơn được gộp với đoạn sau để khách không nhận một tràng tin vụn.",
    min: 40,
    max: 2000,
    unit: "ký tự",
  },
  MESSAGE_BATCH_MAX_WAIT_MS: {
    kind: "number",
    group: "sending",
    label: "Chờ gộp tin tối đa",
    hint: "Khách còn nhắn thì bot chờ thêm để gộp, nhưng không quá mốc này tính từ tin đầu tiên của cụm - khách gõ liên tục vẫn nhận trả lời đúng lúc. 0 = chờ tới khi khách ngừng hẳn.",
    min: 0,
    max: 60_000,
    unit: "ms",
  },
  SEND_DELAY_MIN_MS: {
    kind: "number",
    group: "sending",
    label: "Giãn nhịp gửi tối thiểu",
    hint: "Trả lời tức thì mọi lúc trông rất máy móc. Chờ ngẫu nhiên trong khoảng này trước khi gửi.",
    min: 0,
    max: 60_000,
    unit: "ms",
  },
  SEND_DELAY_MAX_MS: {
    kind: "number",
    group: "sending",
    label: "Giãn nhịp gửi tối đa",
    hint: "Phải lớn hơn hoặc bằng mức tối thiểu.",
    min: 0,
    max: 60_000,
    unit: "ms",
  },
  TYPING_REFRESH_MS: {
    kind: "number",
    group: "sending",
    label: "Nhịp báo đang nhập",
    hint: "Zalo không có lệnh tắt chỉ báo nên phải bắn lại theo chu kỳ để giữ chữ đang nhập.",
    min: 1000,
    max: 10_000,
    unit: "ms",
  },

  // --- Trace và dọn dẹp ---
  AGENT_TRACE_ENABLED: {
    kind: "boolean",
    group: "logs",
    label: "Ghi trace từng bước",
    hint: "Lưu lại bot đã nghĩ gì, gọi công cụ nào với tham số gì. Tắt thì trang Trace không có dữ liệu mới.",
  },
  AGENT_TRACE_MAX_CHARS: {
    kind: "number",
    group: "logs",
    label: "Trần chữ mỗi khối trace",
    hint: "Cắt bớt nội dung dài trong trace, có ghi kèm độ dài thật để biết mình đang mất bao nhiêu.",
    min: 50,
    max: 20_000,
    unit: "ký tự",
  },
  AGENT_TRACE_RETENTION_DAYS: {
    kind: "number",
    group: "logs",
    label: "Giữ trace",
    hint: "Bảng trace phình nhanh nhất trong cơ sở dữ liệu nên có dọn tự động.",
    min: 1,
    max: 365,
    unit: "ngày",
  },
  MEDIA_RETENTION_DAYS: {
    kind: "number",
    group: "logs",
    label: "Giữ ảnh đã tải",
    hint: "Ảnh người dùng gửi được lưu lại để bot xem lại ở lượt sau, quá hạn thì xóa cho nhẹ đĩa.",
    min: 1,
    max: 365,
    unit: "ngày",
  },

  // --- Lịch hẹn ---
  SCHEDULER_ENABLED: {
    kind: "boolean",
    group: "schedule",
    label: "Bật lịch hẹn",
    hint: "Tắt thì vòng quét job đến hạn dừng hẳn - job vẫn còn nguyên trong DB, chỉ đơn giản không job nào được gửi. Bật lại là chạy tiếp, không mất job.",
  },
  SCHEDULER_TICK_MS: {
    kind: "number",
    group: "schedule",
    label: "Chu kỳ quét job đến hạn",
    hint: "Bảng job rất nhỏ nên quét dày không tốn gì đáng kể, chỉ ảnh hưởng độ trễ tối đa trước khi một job đến hạn được nhặt lên.",
    min: 5000,
    max: 300_000,
    unit: "ms",
  },
  SCHEDULER_MIN_INTERVAL_MINUTES: {
    kind: "number",
    group: "schedule",
    label: "Khoảng lặp tối thiểu",
    hint: "Chặn lịch every/cron dày hơn mức này NGAY LÚC TẠO job - lưới đỡ đầu chống bot nhắn quá dày. every 1 phút là 1440 tin/ngày vào một nick cá nhân, đúng chữ ký để Zalo khoá nick.",
    min: 1,
    max: 1440,
    unit: "phút",
  },
  SCHEDULER_MAX_JOBS_PER_THREAD: {
    kind: "number",
    group: "schedule",
    label: "Số job tối đa mỗi cuộc trò chuyện",
    hint: "Trần số job ĐANG BẬT trong 1 thread, chặn một cuộc trò chuyện tạo vô số lời nhắc.",
    min: 1,
    max: 200,
    unit: "job",
  },
  SCHEDULER_MAX_PROACTIVE_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần tin chủ động mỗi ngày",
    hint: "Chỉ đếm tin do scheduler TỰ BẮN (không phải trả lời tin tới), theo ngày múi giờ của bot. Lưới đỡ cuối, độc lập với khoảng lặp tối thiểu ở trên.",
    min: 1,
    max: 100,
    unit: "tin",
  },
  SCHEDULER_SEND_GAP_MS: {
    kind: "number",
    group: "schedule",
    label: "Giãn cách gửi chủ động",
    hint: "Hàng đợi TOÀN CỤC cho mọi tin chủ động (khác hàng đợi trong 1 thread đang có sẵn) - 2 job ở 2 thread khác nhau tới hạn cùng lúc vẫn cách nhau chừng này.",
    min: 0,
    max: 300_000,
    unit: "ms",
  },
  SCHEDULER_ONCE_GRACE_MINUTES: {
    kind: "number",
    group: "schedule",
    label: "Grace cho lịch một lần",
    hint: "Job 'nhắc 1 lần' trễ trong khoảng này vẫn gửi như bình thường. Trễ hơn vẫn gửi (không im lặng bỏ qua một lời đã hẹn) nhưng kèm nhãn báo trễ.",
    min: 1,
    max: 1440,
    unit: "phút",
  },
  SCHEDULER_DEFERRED_RUN_HOUR: {
    kind: "number",
    group: "schedule",
    label: "Giờ chạy lại sau khi hoãn vì trần",
    hint: "Job 'nhắc 1 lần' bị trần ngày chặn thì đẩy sang giờ này của ngày mai, không phải 00:00 - tránh dồn cả loạt job hoãn thành 1 chùm tin đúng lúc trần vừa reset.",
    min: 0,
    max: 23,
    unit: "giờ",
  },
  SCHEDULER_RUN_LOG_KEEP: {
    kind: "number",
    group: "schedule",
    label: "Số lượt chạy giữ lại mỗi job",
    hint: "Lịch sử chạy (thành công/lỗi/bỏ qua) của từng job, cũ hơn mức này bị dọn tự động.",
    min: 5,
    max: 1000,
    unit: "lượt",
  },

  // ===== Phát hiện dồn dập/spam trong nhóm =====
  GROUP_FLOOD_MSG_THRESHOLD: {
    kind: "number",
    group: "safety",
    label: "Ngưỡng tin/cửa sổ coi là dồn dập",
    hint: "1 người gửi đủ số tin này trong cửa sổ bên dưới thì bot coi là dồn dập và cảnh báo (tag admin thật).",
    min: 2,
    max: 100,
    unit: "tin",
  },
  GROUP_FLOOD_WINDOW_SECONDS: {
    kind: "number",
    group: "safety",
    label: "Cửa sổ đếm dồn dập",
    hint: "Độ rộng thời gian dùng để đếm nhịp gửi tin của mỗi người trong nhóm.",
    min: 5,
    max: 600,
    unit: "giây",
  },
  GROUP_FLOOD_ALERT_COOLDOWN_MINUTES: {
    kind: "number",
    group: "safety",
    label: "Im lặng sau khi đã cảnh báo",
    hint: "Sau khi đã cảnh báo/lên lịch kick 1 đợt dồn dập, bot im lặng với đúng cặp (nhóm, người đó) trong khoảng này - tránh bot tự spam cảnh báo.",
    min: 1,
    max: 1440,
    unit: "phút",
  },
  GROUP_FLOOD_KICK_VETO_SECONDS: {
    kind: "number",
    group: "safety",
    label: "Cửa sổ chờ admin phản đối trước khi kick",
    hint: "Chỉ có tác dụng khi account bật 'Cho phép tự động kick'. Admin/phó nhóm thật gửi bất kỳ tin gì trong nhóm lúc chờ sẽ huỷ kick.",
    min: 10,
    max: 600,
    unit: "giây",
  },

  // ===== Tự động tag lại người đã @tag mình =====
  AUTO_TAG_BACK_COOLDOWN_SECONDS: {
    kind: "number",
    group: "safety",
    label: "Chờ giữa 2 lần tự tag lại cùng 1 người",
    hint: "Bot tự @tag lại đúng người (hay bot khác) vừa @tag mình trong nhóm - nhưng tối đa 1 lần cho cùng một người/nhóm trong khoảng này, để không lặp vô hạn nếu 2 bot cứ tag qua tag lại nhau.",
    min: 5,
    max: 600,
    unit: "giây",
  },

  // ===== PHASE-0.80 · cell zalo-hub =====
  MANUAL_REPLY_PAUSE_MINUTES: {
    kind: "number",
    group: "hub",
    label: "Bot im sau khi nhân viên gõ tay",
    hint: "Tin nhân viên gửi qua CRM (/wp/outbound) vọng về với origin=crm ⇒ bot tạm dừng thread đó trong khoảng này. 0 = không tự dừng.",
    min: 0,
    max: 1440,
    unit: "phút",
  },
  ON_BEHALF_DENIED_BACKOFF_MINUTES: {
    kind: "number",
    group: "hub",
    label: "Lùi khi Hub từ chối on-behalf",
    hint: "Branch 21 trả 403 on_behalf_denied (gói hết hạn, hết quota, số vượt hạn mức) ⇒ không gọi lại LLM cho account đó trong khoảng này; tin vẫn được forward về CRM.",
    min: 1,
    max: 1440,
    unit: "phút",
  },
  TENANT_MAX_CONCURRENT_TURNS: {
    kind: "number",
    group: "hub",
    label: "Lượt agent đồng thời tối đa mỗi tenant",
    hint: "Hàng công bằng: một tenant nhắn dồn không chiếm hết LLM của cell. Lượt vượt trần xếp hàng, không bị bỏ.",
    min: 1,
    max: 100,
  },
  LLM_CIRCUIT_FAILURES: {
    kind: "number",
    group: "hub",
    label: "Số lỗi LLM liên tiếp để mở mạch",
    hint: "Circuit breaker theo tenant: tới ngưỡng này thì tạm không gọi LLM cho tenant đó (xem ô bên dưới), tránh đốt worker Hub vào một tenant đang hỏng.",
    min: 1,
    max: 100,
  },
  LLM_CIRCUIT_OPEN_SECONDS: {
    kind: "number",
    group: "hub",
    label: "Mạch mở trong bao lâu",
    hint: "Sau khoảng này thử lại một lượt; thành công thì đóng mạch.",
    min: 5,
    max: 3600,
    unit: "giây",
  },
  DOCUMENT_RENDER_CONCURRENCY: {
    kind: "number",
    group: "hub",
    label: "Dựng tài liệu đồng thời tối đa",
    hint: "Semaphore cho docx/xlsx/pptx (tạo PDF đã bỏ - D-L22). Việc nặng CPU chạy trong tiến trình nên phải giới hạn.",
    min: 1,
    max: 16,
  },
  DOCUMENT_RENDER_TIMEOUT_MS: {
    kind: "number",
    group: "hub",
    label: "Trần thời gian dựng một tài liệu",
    hint: "Quá mốc này thì huỷ lượt dựng và báo lỗi cho model, không giữ semaphore mãi.",
    min: 5_000,
    max: 600_000,
    unit: "ms",
  },
} as const satisfies Record<string, TuningDef>;

export const TUNING_DEFS: Record<string, TuningDef> = TUNING_BY_KEY;

/** Kiểm tra lúc biên dịch: mọi key phải là biến môi trường có thật */
type _KhopVoiEnv = TuningKey extends keyof typeof env ? true : never;
const _kiemTra: _KhopVoiEnv = true;
void _kiemTra;
