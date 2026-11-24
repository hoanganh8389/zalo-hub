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
  /** [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 — shown, never written from the dashboard (TURN_CONTEXT_DIAG_REDACT v1) */
  readOnly?: boolean;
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
    // [2026-10-13 07:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10 — Q107-44: the cell is the ONLY place the per-purpose models are configured. No parameters: the body is the purposes form
    // (one component, saved with an explicit Save because primary / fallback / reasoning belong together; config_version bumps per save).
    id: "llm-purposes",
    title: "Mô hình theo mục đích",
    navHint: "Model chính, dự phòng, suy nghĩ",
    hint: "Cell là nơi cấu hình model duy nhất: mỗi mục đích (chat, nhanh, tìm kiếm, ảnh, embedding...) có model chính, danh sách dự phòng, mức suy nghĩ và trần token. Mục đích chưa đặt dùng model của chat.",
  },
  {
    // [2026-10-13 09:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — owner could not find the Tavily / PiAPI / FreeAstrology keys: they live under Công cụ. This group is ONE read-only overview
    // (status, last 4, gateway areas) whose "Sửa" buttons open the SAME existing modals - no second editor, one stored value per key. No parameters.
    id: "tool-keys",
    title: "Khoá công cụ",
    navHint: "Tavily, PiAPI, ảnh, giọng, chiêm tinh",
    hint: "Mọi khoá công cụ ở một chỗ: trạng thái, 4 ký tự cuối, vùng cổng cell cần khoá đó. Nút Sửa mở đúng form đang dùng ở trang Công cụ.",
  },
  {
    // [2026-10-13 03:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C5 — owner could not find where the token bonus % is set: it is a Cấu hình entry too.
    // Like `providers` it has NO parameters: the content is the SAME ledger policy section as the "Sổ cái token" page (one component, one place per setting).
    id: "token-billing",
    title: "Giá trị tăng token",
    navHint: "% tăng, theo từng khách, mốc mới",
    hint: "Phần trăm cộng thêm vào token tính phí. Mỗi lần chỉnh là một mốc mới có hiệu lực từ lúc lưu; các dòng sổ cái đã ghi không đổi.",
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
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — R-BCB-12 (f): cấu hình harness MỘT chỗ ở dashboard cell (không trang nào ở WordPress)
    id: "harness",
    title: "Nghiên cứu sâu (harness)",
    navHint: "Trần + cầu dao nghiên cứu sâu", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (X5)
    hint: "Bật/tắt, người thi hành (native trong cell hoặc OpenClaw) và trần của việc nghiên cứu sâu. Chỉ OpenClaw cần địa chỉ + token container trong .env (ops); trạng thái, hàng chờ và nút bật lại cầu dao ở trang Tools → Harness.",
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
  {
    // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 limits / memory (src/config/agent-config.ts reads the same tuning_<KEY> rows, number > cell > env)
    id: "quest",
    title: "Việc nền nhiều bước",
    navHint: "Song song, hạn giờ, chờ chủ, phiên mới",
    hint: "Giới hạn của việc nền (Orchestrator–Workers): bao nhiêu bước tìm/đọc chạy cùng lúc, hạn giờ của một việc, chờ chủ trả lời bao lâu, nghỉ bao lâu thì mở phiên mới. Đặt riêng cho từng số ở trang Account; để trống = mặc định của cell.",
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
  TURN_ROUTER_MODE: {
    kind: "enum",
    group: "turn",
    label: "Bộ định tuyến lượt",
    hint: "Một lời gọi model nhỏ trước mỗi lượt để biết lượt cần tra gì. \"Tắt\": không tốn thêm. \"Chạy bóng\": chạy và ghi lại để đo độ chính xác, không đổi cách trả lời. \"Bật\": câu chào hỏi/cảm ơn không tra sổ ghi chú và không mở công cụ nặng; có lỗi hay không chắc thì trả lời như khi tắt.",
    options: ["off", "shadow", "on"],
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
  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb (web-76) — read-at-save of files (entry-meta@1)
  ENTRY_META_DAILY_MAX: {
    kind: "number",
    group: "context",
    label: "Số tệp đọc lúc lưu mỗi ngày",
    hint: "Mỗi số Zalo, mỗi loại (ảnh / tài liệu): trợ lý đọc nội dung tệp ngay lúc lưu (mô tả, chữ trong ảnh, từ khoá) tối đa bấy nhiêu tệp mỗi ngày. Quá mức thì tệp vẫn lưu, đọc sau khi chủ bấm \"Đọc lại\". 0 = tắt đọc lúc lưu.",
    min: 0,
    max: 5000,
    unit: "tệp",
  },
  ENTRY_META_BACKFILL: {
    kind: "number",
    group: "context",
    label: "Đọc bù tệp cũ mỗi lượt quét",
    // [2026-10-25 04:36 PM Johnny Chu - Chu Hoàng Anh] chủ chốt 20 tệp / 5 phút, mặc định bật
    hint: "Mỗi 5 phút trợ lý tự đọc lại bấy nhiêu tệp cũ chưa từng được đọc (tóm tắt, từ khoá, chữ tìm được) để tìm lại được trong sổ cái. Mặc định 20 (chủ chốt 25/10). 0 = tắt. Mỗi tệp một lần gọi model; trần ngày vẫn theo ENTRY_META_DAILY_MAX.",
    min: 0,
    max: 20,
    unit: "tệp",
  },
  // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — capture theo lô
  OWNER_CAPTURE_BATCH: { kind: "boolean", group: "context", label: "Gom tệp gửi cùng lúc thành một lô", hint: "Chủ gửi nhiều ảnh / tệp liền nhau ⇒ cell gửi website MỘT yêu cầu lưu cho cả lô (một biên nhận, một mã lô CB-…), ảnh cũng được tính. Tắt ⇒ mỗi tệp một yêu cầu như trước." },
  // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B14 (D145-15) — hỏi nhanh trên Zalo, chỉ tenant pilot
  CASE_FEEDBACK_ASK: { kind: "boolean", group: "context", label: "Hỏi nhanh \"làm được chưa\" sau một việc", hint: "Chỉ bật cho số / tenant đang thử nghiệm (pilot). Sau một việc có kết quả rõ (huỷ lịch xong, gửi xong tệp) trợ lý hỏi thêm một dòng: 1 · Đủ và đúng / 2 · Thiếu / 3 · Có cái sai, kèm link trang Hướng dẫn; tối đa 1 lần / việc / ngày, không hỏi sau lỗi. Câu trả lời lưu thành phiếu chấm ca (chỉ mã, không chữ). Mặc định tắt." },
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
  // [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-2 — thang tóm tắt client › kênh › nhóm › chat › người (doc 20)
  MEMORY_LADDER_MAX_CHARS: {
    kind: "number",
    group: "context",
    label: "Ngân sách trí nhớ theo tầng",
    hint: "Mỗi lượt bot nạp tóm tắt của client › kênh › nhóm › cuộc chat › người (từ trên xuống) tới bấy nhiêu ký tự; vượt thì bỏ bớt từ tầng thấp lên. Khoảng 4 ký tự = 1 token.",
    min: 500,
    max: 20_000,
    unit: "ký tự",
  },
  MEMORY_FACTS_IN_PROMPT: {
    kind: "number",
    group: "context",
    label: "Số điều ghi nhớ nạp mỗi lượt",
    hint: "Trong các điều bot đã lưu về người/nhóm, chỉ bấy nhiêu điều mới nhất được đưa vào mỗi lượt (phần còn lại ở website qua MCP). 0 = không nạp fact nguyên văn.",
    min: 0,
    max: 200,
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
  // [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 (TC-9/TC-12, doc 20 §5) — Turn Context: một ống kính có cấu trúc mỗi lượt chat (tin gần đây · việc đang mở · tài liệu được nhắc), đặt riêng được cho từng số
  TURN_CONTEXT_ENABLED: { kind: "boolean", group: "context", label: "Bật Turn Context", hint: "Mỗi lượt chat của chủ / nhân viên, cell dựng một khối ngữ cảnh có cấu trúc từ nguồn thật: tin gần đây của đúng số + cuộc trò chuyện, việc đang mở trong sổ máy, mã tài liệu (TL-…) đã gửi. Tắt ⇒ cell chạy như trước (chỉ dòng tài liệu vừa gửi)." },
  TURN_CONTEXT_MAX_RECENT: { kind: "number", group: "context", label: "Số tin trong Turn Context", hint: "Bấy nhiêu tin gần nhất của đúng số + cuộc trò chuyện được đưa vào khối (có vai, thời điểm, mã tệp đính kèm). Không thay \"Số tin nhắn nạp lại\" của model.", min: 1, max: 50, unit: "tin" },
  TURN_CONTEXT_PRESERVE_LATEST: { kind: "number", group: "context", label: "Luôn giữ tin mới nhất", hint: "Khi khối vượt ngân sách, cell bỏ tin cũ trước nhưng luôn giữ bấy nhiêu tin mới nhất và tin đang trả lời. Phải ≤ số tin trong Turn Context.", min: 1, max: 20, unit: "tin" },
  TURN_CONTEXT_TOKEN_BUDGET: { kind: "number", group: "context", label: "Ngân sách Turn Context", hint: "Trần ước lượng của cả khối (4 ký tự ≈ 1 token). Vượt thì bỏ tin cũ trước, khối vẫn luôn đọc được và đánh dấu đã cắt.", min: 500, max: 16000, unit: "token" },
  TURN_CONTEXT_JOB_LIMIT: { kind: "number", group: "context", label: "Số việc đang mở tối đa", hint: "Bấy nhiêu việc đang chạy / chờ chủ (đọc thẳng sổ máy Job Ledger, không đoán từ tin nhắn) đi vào khối; nhiều hơn thì ghi \"còn nữa\".", min: 1, max: 50, unit: "việc" },
  // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
  TURN_CONTEXT_REVIVE_H: { kind: "number", group: "context", label: "Mở lại thẻ xác nhận đã hết hạn trong", hint: "Việc dừng vì chủ không xác nhận trong 15 phút vẫn hiện trong Turn Context bấy nhiêu giờ; chủ nói \"chạy lại\" thì cell hỏi xác nhận lại.", min: 1, max: 72, unit: "giờ" },
  TURN_CONTEXT_INCLUDE_JOBS: { kind: "boolean", group: "context", label: "Đưa việc đang mở vào Turn Context", hint: "Tắt ⇒ khối không kèm việc đang mở (cell sẽ nói chưa kiểm việc nếu được hỏi)." },
  // [2026-10-24 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3/S5 (doc 35, 55; D132-21…23 chủ "ok, code nhé")
  TURN_CONTEXT_SNAPSHOT_H: { kind: "number", group: "context", label: "Giữ bản chụp XML cho hỗ trợ", hint: "0 = tắt. Bật thì mỗi lượt giữ một bản XML đã che (≤ 8 KB) để tra lỗi khi khách phàn nàn; cell không bao giờ đọc lại bản này.", min: 0, max: 168, unit: "giờ" },
  TURN_CONTEXT_DIAG_RETENTION_H: { kind: "number", group: "context", label: "Giữ chẩn đoán Turn Context", hint: "Bản chẩn đoán đã che (số đếm, mã, có cắt không, đường đi đã chọn — không chữ của người dùng) được giữ bấy nhiêu giờ trong trace lượt. 0 = không giữ.", min: 0, max: 168, unit: "giờ" },
  TURN_CONTEXT_DIAG_REDACT: { kind: "boolean", group: "context", label: "Che chẩn đoán Turn Context", hint: "Luôn bật ở v1: chẩn đoán và bản xem lại chỉ có mã, số đếm, trạng thái — không nội dung tin, không tên tệp, không số điện thoại.", readOnly: true },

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
    label: "Giữ ảnh và file đã tải",
    // [2026-10-17 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119: file Word/Excel/PDF… người dùng gửi cũng được giữ bản gốc ở đây (cùng hạn) để đọc lại ở lượt sau
    hint: "Ảnh và file (Word, Excel, PDF…) người dùng gửi được lưu lại để bot xem/đọc lại ở lượt sau, quá hạn thì xóa cho nhẹ đĩa.",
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
  SCHEDULER_DONE_RETENTION_DAYS: {
    kind: "number",
    group: "schedule",
    label: "Giữ lịch 'một lần' đã xong",
    hint: "Lịch chạy một lần đã xong quá số ngày này thì tự xoá (kèm lịch sử chạy) để trang Lịch hẹn gọn. Lịch lặp không bao giờ bị xoá. Bản ghi trên Lịch website vẫn giữ trạng thái đã xong.",
    min: 1,
    max: 365,
    unit: "ngày",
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
  // [2026-10-17 10:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 D120-5 — cell gửi thay chủ
  OUTREACH_MAX_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần tin gửi thay chủ mỗi ngày",
    hint: "Tin cell gửi thay chủ sang người/nhóm khác (sau khi chủ duyệt), đếm theo SỐ, theo ngày múi giờ của bot. Cộng thêm trần mỗi cuộc trò chuyện ở trên.",
    min: 1,
    max: 200,
    unit: "tin",
  },
  OUTREACH_DRAFT_TTL_MINUTES: {
    kind: "number",
    group: "schedule",
    label: "Nháp gửi thay hết hạn sau",
    hint: "Nháp chủ chưa duyệt quá mốc này thì không gửi nữa, phải soạn lại.",
    min: 5,
    max: 1440,
    unit: "phút",
  },
  OUTREACH_DIRECTORY_SYNC_ENABLED: {
    kind: "boolean",
    group: "schedule",
    label: "Giữ danh bạ Zalo để gửi thay",
    hint: "Cell đồng bộ tên bạn bè + nhóm của số để tìm đúng người nhận; nếu Zalo trả số điện thoại của bạn bè thì cell lưu ẨN (chỉ để so khớp, không hiện ở đâu cả, không ảnh). Tắt ⇒ xoá danh bạ đã lưu, chỉ tìm trong các cuộc trò chuyện đã có.",
  },
  // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 vòng 4 (doc 66)
  OUTREACH_PHONE_LOOKUPS_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Tra người lạ trên Zalo theo số điện thoại mỗi ngày",
    hint: "Khi chủ đưa số điện thoại mà danh bạ không có, cell hỏi Zalo xem số đó là ai (chỉ để TÌM, không gửi gì). Mỗi lượt là một request tới Zalo nên có trần riêng. 0 = tắt, chỉ tìm trong danh bạ và hội thoại đã có.",
    min: 0,
    max: 100,
    unit: "lượt",
  },
  // [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-00/D146-04/D146-05 — thông báo nhóm hàng loạt (Inbox CRM chọn nhiều ⇒ Dialog).
  // Chủ chốt "bỏ chặn, chủ số tự chịu" nên 4 mục này là MẶC ĐỊNH CHỈNH ĐƯỢC, không phải lệnh cấm.
  GROUP_BROADCAST: {
    kind: "boolean",
    group: "schedule",
    label: "Bật gửi thông báo nhóm hàng loạt",
    hint: "Cho phép chiến dịch 'Thông báo nhóm' của CRM chạy trên số này. Mặc định tắt theo tenant; chủ số tự chịu rủi ro Zalo hạn chế/khoá nick khi gửi dày (PHASE-0.146 D146-00).",
  },
  BROADCAST_MAX_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần lượt gửi thông báo hàng loạt mỗi ngày",
    hint: "Tổng số lượt gửi của mọi chiến dịch 'Thông báo nhóm' trên MỘT số, đếm riêng (không ăn trần gửi thay chủ ở trên), theo ngày múi giờ của bot. Chạm trần thì phần còn lại chờ sang hôm sau, báo thật số còn lại.",
    min: 1,
    max: 2000,
    unit: "lượt",
  },
  BROADCAST_GAP_MIN_MS: {
    kind: "number",
    group: "schedule",
    label: "Giãn cách gửi thông báo hàng loạt - tối thiểu",
    hint: "Khoảng cách NGẪU NHIÊN tối thiểu giữa hai lần gửi thông báo hàng loạt CÙNG một số (giảm dấu hiệu máy so với cách đều đặn).",
    min: 1000,
    max: 300_000,
    unit: "ms",
  },
  BROADCAST_GAP_MAX_MS: {
    kind: "number",
    group: "schedule",
    label: "Giãn cách gửi thông báo hàng loạt - tối đa",
    hint: "Đầu kia của khoảng ngẫu nhiên ở trên.",
    min: 1000,
    max: 300_000,
    unit: "ms",
  },
  // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-4 — trần kịch bản tự động do KHÁCH gọi, mỗi số mỗi ngày
  AUTOMATION_GUEST_RUNS_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần kịch bản khách gọi mỗi ngày",
    hint: "Số lần khách (không phải chủ/nhân sự) được chạy kịch bản tự động mỗi số Zalo mỗi ngày, theo ngày múi giờ của bot. Chỉ đếm lần website nhận thành công; vượt trần thì bot báo khách thử lại ngày mai, không gọi website.",
    min: 1,
    max: 10000,
    unit: "lần",
  },
  // [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4 — trần thẻ sản phẩm (send_product_card) mỗi khách mỗi ngày (doc 25 §5)
  PRODUCT_CARDS_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần thẻ sản phẩm mỗi khách mỗi ngày",
    hint: "Số thẻ sản phẩm (ảnh + tên, giá, link) bot được gửi cho MỘT người mỗi ngày, theo ngày múi giờ của bot. Hết trần thì bot giới thiệu món bằng lời.",
    min: 1,
    max: 100,
    unit: "thẻ",
  },
  // [2026-10-09 03:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/G8b — vòng tiến hoá có chủ duyệt (doc 70 §4, R-BCB-10)
  CONSULT_TRACE_RETENTION_DAYS: {
    kind: "number",
    group: "schedule",
    label: "Giữ vết tư vấn (ngày)",
    hint: "Vết tư vấn (chỉ mã món, điểm, tên khoá nhu cầu - không tên, không SĐT) nuôi trang Tư vấn và báo cáo khoảng trống. Quá số ngày này thì tự xoá.",
    min: 7,
    max: 90,
    unit: "ngày",
  },
  CONSULT_PROPOSALS_ENABLED: {
    kind: "boolean",
    group: "schedule",
    label: "Gửi đề xuất cải thiện tư vấn cho chủ duyệt",
    hint: "Mỗi ngày cell gom các khoảng trống lặp từ 3 lần trở lên (khách tìm không khớp, câu khách phải tự nói, món hay bị từ chối), soạn tối đa 5 bản nháp và gửi về site để chủ duyệt. Cell không bao giờ tự sửa site. Tắt nếu không muốn nhận đề xuất.",
  },
  // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — trần lượt job_due mỗi tenant mỗi ngày
  JOB_DUE_PER_DAY: {
    kind: "number",
    group: "schedule",
    label: "Trần việc theo lịch nhờ AI mỗi ngày",
    hint: "Số lần Lịch website đánh thức bot làm việc theo lịch (bước «Nhờ AI» của tự động hoá) mỗi tenant mỗi ngày, theo ngày múi giờ của bot. Vượt trần thì bot không làm, Lịch ghi lý do due_cap_reached.",
    min: 1,
    max: 10000,
    unit: "lần",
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

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness (doc 20 §5); mã đọc qua getTuning nên đổi ở đây có hiệu lực ngay, không cần khởi động lại
  // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "đóng cả 4, để qua cell hết") — the way back to the site MPR for deep analysis (default off: the cell answers)
  DEEP_ANALYSIS_MPR: {
    kind: "boolean",
    group: "harness",
    label: "Phân tích sâu qua website (MPR)",
    hint: "Tắt (mặc định): trợ lý tự phân tích sâu ngay trong lượt bằng sổ ghi chú + web. Bật: dùng lại bộ phân tích đa nguồn chạy trên website (cần site còn MPR).",
  },
  HARNESS_ENABLED: {
    kind: "boolean",
    group: "harness",
    label: "Bật nghiên cứu sâu",
    hint: "Bật là chạy được ngay với người thi hành native. Chọn openclaw thì cần container + HARNESS_BASE_URL. Tắt ⇒ việc bậc 3 ghi skipped, không ai chờ.",
  },
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17) — chọn người thi hành, hiệu lực từ việc kế tiếp (không khởi động lại)
  HARNESS_RUNNER: { kind: "enum", group: "harness", label: "Người thi hành", hint: "native = chạy trong cell bằng model của tenant qua Hub (giai đoạn 1, không cần container). openclaw = container OpenClaw trên loopback (giai đoạn 2, cần HARNESS_BASE_URL + token trong .env).", options: ["native", "openclaw"] },
  HARNESS_JOBS_PER_DAY: { kind: "number", group: "harness", label: "Số việc mỗi số mỗi ngày", hint: "Đếm cả thử khô lẫn thật đã tạo việc; không đếm việc bị từ chối.", min: 1, max: 100, unit: "việc" },
  HARNESS_JOB_TIMEOUT_S: { kind: "number", group: "harness", label: "Trần thời gian một việc", hint: "Cell cắt kết nối khi quá mốc này; OpenClaw cũng có timeoutSeconds riêng.", min: 60, max: 900, unit: "giây" },
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — chữ gợi ý theo cả hai người thi hành.
  HARNESS_CONCURRENCY: { kind: "number", group: "harness", label: "Việc chạy đồng thời trên máy chủ", hint: "Nên để 1: mỗi việc giữ một khe lượt của tenant suốt các bước LLM (native) hoặc dùng chung CPU/RAM với cell (openclaw).", min: 1, max: 4, unit: "việc" },
  HARNESS_QUEUE_MAX: { kind: "number", group: "harness", label: "Hàng chờ tối đa", hint: "Việc mới khi hàng chờ đầy bị từ chối rõ ràng (không xếp vô tận).", min: 0, max: 10, unit: "việc" },
  // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17 — hàng chờ công bằng theo tenant
  HARNESS_CONCURRENCY_PER_TENANT: { kind: "number", group: "harness", label: "Việc chạy đồng thời mỗi tenant", hint: "Một doanh nghiệp không chạy quá số việc này cùng lúc, dù có nhiều số. Khi có chỗ, tenant chờ lâu nhất được chạy trước.", min: 1, max: 4, unit: "việc" },
  HARNESS_QUEUE_MAX_PER_TENANT: { kind: "number", group: "harness", label: "Hàng chờ tối đa mỗi tenant", hint: "Quá mức này việc mới của doanh nghiệp đó bị từ chối rõ ràng, để chỗ chờ cho doanh nghiệp khác.", min: 0, max: 5, unit: "việc" },
  HARNESS_COST_PER_JOB_USD: { kind: "number", group: "harness", label: "Trần chi phí mỗi việc", hint: "Việc vượt mức bị ghi sự kiện cầu dao để ops xem lại prompt/model.", min: 0.01, max: 10, unit: "USD" },
  HARNESS_COST_PER_DAY_USD: { kind: "number", group: "harness", label: "Trần chi phí mỗi số mỗi ngày", hint: "Chạm mức ⇒ số đó không giao thêm việc tới hết ngày (theo giờ BOT_TIMEZONE).", min: 0.01, max: 100, unit: "USD" },
  // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 (R-BCB-12 (d) v1.6.4) — trần theo tenant: cell là nguồn sự thật, gói Hub chỉ hạ xuống.
  HARNESS_JOBS_PER_DAY_TENANT: { kind: "number", group: "harness", label: "Số việc mỗi tenant mỗi ngày", hint: "Cộng dồn mọi số của một doanh nghiệp. Đây là trần gốc: gói kinh doanh từ Hub chỉ được hạ thấp hơn, không nâng quá mức này.", min: 1, max: 1000, unit: "việc" },
  HARNESS_COST_PER_DAY_USD_TENANT: { kind: "number", group: "harness", label: "Trần chi phí mỗi tenant mỗi ngày", hint: "Cộng dồn mọi số của một doanh nghiệp (ngày theo giờ BOT_TIMEZONE). Trần gốc: gói Hub chỉ hạ thấp hơn.", min: 0.01, max: 1000, unit: "USD" },
  // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B19 — cầu dao hai tầng: tenant trước, máy chủ chỉ khi lỗi lan ≥ 2 tenant hoặc lỗi hạ tầng
  HARNESS_VPS_FAILS_PER_HOUR: { kind: "number", group: "harness", label: "Cầu dao máy chủ: việc lỗi mỗi giờ", hint: "Chạm mức VÀ lỗi đến từ ≥ 2 doanh nghiệp (hoặc lỗi hạ tầng) ⇒ tắt harness tới khi bấm \"Bật lại\" ở Tools → Harness. Lỗi của một doanh nghiệp chỉ dừng doanh nghiệp đó.", min: 1, max: 50, unit: "việc" },
  // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 (Q99-8) — mẫu kết quả tool MCP cho trang Client & MCP › "Lần gọi gần nhất"
  MCP_CALL_SAMPLES: {
    kind: "boolean",
    group: "logs",
    label: "Giữ mẫu kết quả tool MCP để xem lại",
    hint: "Trang Client & MCP hiện 20 lần gọi tool gần nhất của mỗi số kèm một mẫu kết quả ngắn (đã che số điện thoại, email). Mẫu chỉ nằm trong bộ nhớ, mất khi khởi động lại, không bao giờ giữ cho lượt khách. Tắt thì vẫn thấy tham số và số mục, chỉ không có mẫu.",
  },
  HARNESS_TENANT_FAILS_PER_HOUR: { kind: "number", group: "harness", label: "Cầu dao doanh nghiệp: việc lỗi mỗi giờ", hint: "Một doanh nghiệp chạm mức ⇒ tạm dừng nghiên cứu sâu của riêng doanh nghiệp đó 1 giờ, doanh nghiệp khác vẫn chạy.", min: 1, max: 50, unit: "việc" },
  // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 (ranges = AGENT_LIMITS in agent-config.ts)
  QUEST_PARALLEL: { kind: "number", group: "quest", label: "Bước chạy song song", hint: "Số bước tìm / đọc độc lập (không tạo sản phẩm, không cần soát) của một việc nền được chạy cùng lúc. 1 = lần lượt từng bước. Trần cứng 5.", min: 1, max: 5, unit: "bước" },
  QUEST_DEADLINE_S: { kind: "number", group: "quest", label: "Hạn giờ của một việc", hint: "Quá hạn này bước đang chờ chạy sẽ dừng (thời gian chờ chủ trả lời không tính). Áp cho việc MỚI.", min: 300, max: 1800, unit: "giây" },
  // [2026-10-22 04:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-2
  QUEST_TOKEN_BUDGET: { kind: "number", group: "quest", label: "Ngân sách token của một việc", hint: "Tổng token mọi bước + người soát của MỘT việc nền. Chạm mức ⇒ dừng ở ranh giới bước kế tiếp, giao phần đã xong và nói rõ giới hạn (ca 2026-10-22 11:56: 440 000 token cho một dòng sổ).", min: 50000, max: 5000000, unit: "token" },
  // [2026-10-22 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 — G-6 "nghĩ rộng" (PC-11) · G-7 G2 chặn thật (GE-7)
  QUEST_THINK_WIDE: { kind: "enum", group: "quest", label: "Nghĩ rộng (tìm nhiều góc song song)", hint: "Bước TÌM / ĐỌC cần nhiều nguồn được tách thành 2–3 góc chạy cùng lúc rồi một bước gộp có kiểm (đếm nguồn, DOI thật). Chỉ có tác dụng khi 'Bước chạy song song' > 1. Bước ghi / gửi / tiền không bao giờ tách. research = chỉ tìm / đọc · all = thêm bản nháp viết (chưa mở).", options: ["off", "research", "all"] },
  // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — doc 22 K3: the per-turn budget of the owner's always-skills (owner decision 23/11: no limit on how many skills exist)
  STANDING_BUDGET_BYTES: { kind: "number", group: "context", label: "Ngân sách lời dặn mỗi lượt", hint: "0 = không giới hạn (mặc định): mọi kỹ năng \"Luôn áp dụng\" khớp kênh + vai được nạp đủ. Đặt một số byte nếu muốn chặn: kỹ năng vượt ngân sách chỉ được nêu tên. Lời dặn dài ⇒ mỗi lượt tốn token hơn.", min: 0, max: 1048576, unit: "byte" }, // [2026-11-23 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K12
  QUEST_THINK_FANOUT: { kind: "number", group: "quest", label: "Số góc khi nghĩ rộng", hint: "Mỗi bước tìm được tách thành bấy nhiêu góc độc lập (mỗi góc một lượt model, cùng công cụ). 2 là đủ cho hầu hết; 3 khi skill đòi ≥ 12 nguồn.", min: 2, max: 3, unit: "góc" },
  QUEST_THINK_MIN_SOURCES: { kind: "number", group: "quest", label: "Ngưỡng nguồn để nghĩ rộng", hint: "Bước tìm nói cần từ bấy nhiêu nguồn trở lên (hoặc skill đòi) mới tách góc; ít hơn thì một lượt như thường.", min: 4, max: 20, unit: "nguồn" },
  QUEST_G2_ENFORCE: { kind: "boolean", group: "quest", label: "Cổng G2 chặn thật", hint: "Bật ⇒ bước dùng công cụ ngoài lát được giao bị DỪNG (blocked_permission). Tắt ⇒ chỉ ghi cảnh báo vào dấu vết. Chỉ bật sau khi ca thật T128-1 cho thấy tên công cụ trong dấu vết khớp registry (0 lệch trên ≥ 20 bước)." },
  QUEST_OWNER_WAIT_MIN: { kind: "number", group: "quest", label: "Chờ chủ trả lời", hint: "Khi người soát cần chủ quyết, trợ lý chờ bấy nhiêu phút rồi tự chọn đề xuất số 1 (R-ASK-SUGGEST).", min: 5, max: 60, unit: "phút" },
  // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] S127-B26 — staff may open background jobs (no R2 / R3 step in their plans)
  // [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-1/W6-2 — when an open job counts as stalled, and when a stalled job is closed (owner 2026-10-24: 20 min)
  QUEST_LIVE_MIN: { kind: "number", group: "quest", label: "Việc không động bao lâu thì coi là treo", hint: "Việc nền mở mà không chạy bước nào (không giữ lượt, không cập nhật) quá bấy nhiêu phút ⇒ không còn là \"việc đang làm\": tin của chủ không thành ghi chú cho nó, việc mới không phải hỏi \"tiếp tục hay làm mới\". Bước dài vẫn sống nhờ lượt giữ. Phải ≤ thời hạn đóng việc treo.", min: 5, max: 240, unit: "phút" },
  QUEST_STALE_CLOSE_MIN: { kind: "number", group: "quest", label: "Đóng việc treo sau", hint: "Việc treo (chờ duyệt mà không có câu hỏi, lỗi chưa chạy lại, thiếu quyền, hoặc không động) quá bấy nhiêu phút ⇒ tin kế tiếp của chủ đóng nó ở trạng thái làm được một phần; phần đã xong vẫn ở Quest Map. Ca 2026-10-23: một việc treo 40 phút nuốt hai câu trả lời của chủ.", min: 5, max: 4320, unit: "phút" },
  // [2026-10-25 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-2 sweep (QUEST_SWEEP_STALE_H, web-76 handover)
  QUEST_SWEEP_STALE_H: { kind: "number", group: "quest", label: "Quét việc treo mỗi ngày sau", hint: "Mỗi ngày cell đóng (làm được một phần) mọi việc nền treo — không chạy, không có câu hỏi chờ chủ, hoặc thiếu quyền — mà đã không động quá bấy nhiêu giờ, kể cả ở chat khác. Việc đang chạy không bị đụng. Phần đã xong vẫn ở Quest Map.", min: 1, max: 720, unit: "giờ" },
  QUEST_STAFF: { kind: "boolean", group: "quest", label: "Nhân viên được giao việc nền", hint: "Bật ⇒ nhân viên của số nhờ việc nhiều bước cũng được chạy nền như chủ, nhưng kế hoạch không có bước gửi ra ngoài / tiền, và câu hỏi của việc hỏi đúng người giao. Mặc định tắt." },
  SESSION_IDLE_HOURS: { kind: "number", group: "quest", label: "Nghỉ bao lâu thì phiên mới", hint: "Chủ / nhân viên quay lại sau khoảng nghỉ này ⇒ phiên cũ được nén thành ghi nhớ, mở phiên mới và báo một dòng.", min: 1, max: 48, unit: "giờ" },
} as const satisfies Record<string, TuningDef>;

export const TUNING_DEFS: Record<string, TuningDef> = TUNING_BY_KEY;

/** Kiểm tra lúc biên dịch: mọi key phải là biến môi trường có thật */
type _KhopVoiEnv = TuningKey extends keyof typeof env ? true : never;
const _kiemTra: _KhopVoiEnv = true;
void _kiemTra;
