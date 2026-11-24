import { COMPOSIO_PRODUCT_DEFAULTS } from "../composio/composio-defaults.js"; // [2026-10-15 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B21
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { LLM_PROVIDER_KINDS } from "./llm-provider-kind.js";
import { isValidTimezone } from "../shared/current-datetime.js";

// Nạp .env bằng API built-in của Node (>= 20.12); thiếu file thì lấy env từ OS.
// `ENV_FILE` (đặt ở môi trường OS/Compose, ví dụ /config/.env) trỏ tới file .env nằm trong THƯ MỤC được mount:
// đổi .env chỉ cần `docker compose restart` thay vì tạo lại container (tạo lại container trên VPS hay dính
// overlay2 busy). Mount cả thư mục chứ không mount một file: sed -i/vim thay file bằng inode mới, mount một
// file sẽ giữ nội dung cũ. Khi ENV_FILE ĐÃ đặt mà không đọc được thì phải NGÃ RÕ RÀNG - im lặng chạy bằng giá trị
// mặc định (CELL_ID=zh-local-1, DB rỗng...) nguy hiểm hơn là không khởi động.
const envFile = process.env.ENV_FILE?.trim();
try {
  process.loadEnvFile(envFile || undefined);
} catch (err) {
  if (envFile) {
    throw new Error(
      `Không đọc được ENV_FILE=${envFile}: ${err instanceof Error ? err.message : String(err)} (file phải tồn tại và đọc được bởi user node, uid 1000)`,
    );
  }
  /* không có .env - dùng biến môi trường hệ thống */
}

/**
 * "KEY=" trong .env cho ra chuỗi rỗng, không phải undefined - mà `.env.example`
 * ship đúng dạng đó cho các biến tùy chọn. Không quy về undefined thì copy
 * example nguyên bản là crash lúc boot ("DASHBOARD_PASSWORD: tối thiểu 8 ký tự")
 * dù ý nghĩa mong muốn là "không set = tắt dashboard".
 */
const emptyToUndefined = (value: unknown): unknown => (value === "" ? undefined : value);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
  DATA_DIR: z.string().default("./data"),

  LLM_PROVIDER: z.enum(LLM_PROVIDER_KINDS).default("openai-compatible"),
  LLM_BASE_URL: z.preprocess(emptyToUndefined, z.string().startsWith("http").optional()),
  // Để trống được: key và tên model đều nhập được ở trang Providers trên
  // dashboard (lưu DB, key thì mã hóa). Thiếu cả 2 nơi thì lượt agent lỗi với
  // thông báo rõ, KHÔNG chết lúc boot - phải vào được dashboard mới nhập được,
  // mà chết lúc boot thì không có dashboard nào để vào.
  LLM_API_KEY: z.string().default(""),
  // Trước đây là `.min(1)`, tức BẮT BUỘC. Nhưng model là thứ người ta đổi
  // thường xuyên nhất trên dashboard, nên bắt buộc trong env vừa thừa vừa gây
  // hiểu nhầm: giá trị cũ nằm lại trong `.env` mà DB đang gánh, người đọc file
  // tưởng đó là model đang chạy. Cùng nếp với LLM_API_KEY.
  LLM_MODEL: z.string().default(""),
  // Mặc định 10 (trước là 8). Đo trên Gemini 06/08/2026 với yêu cầu "tóm tắt 10
  // tin": model tiêu 6-8 bước chỉ để TÌM rồi hết bước, chưa kịp mở bài nào bằng
  // web_fetch, nên câu trả lời toàn ý chung chung không số liệu. 10 để một lượt
  // nghiên cứu còn chỗ vừa tìm vừa đọc. Không nới hơn: mỗi bước là một lần gọi
  // model, mà trần token ngữ cảnh và trần thời gian lượt vẫn phải gánh phần sau.
  LLM_MAX_STEPS: z.coerce.number().int().min(1).max(30).default(10),
  // Trần token cho phần INPUT của một lần gọi model. Trước khi có nó, ngữ cảnh
  // chỉ bị chặn bằng SỐ TIN (HISTORY_CONTEXT_LIMIT) - mà một tin Zalo dài tùy
  // ý, nên đó là đếm nhầm đơn vị. Đo trên DB thật: đã có lượt cộng dồn 184.835
  // token qua 8 step. Mặc định 128k khớp cửa sổ phổ thông của model hiện nay;
  // agent chạy model khác đặt riêng được ở trang Agents.
  LLM_CONTEXT_WINDOW: z.coerce.number().int().min(4_000).max(2_000_000).default(128_000),
  // Chặn vòng lặp tool. Trước khi có ba biến này, chặn trên duy nhất là
  // LLM_MAX_STEPS: model gọi cùng một tool lỗi 5 lần liên tiếp thì đốt nửa số
  // bước mà không ai chặn. Số mặc định lấy đúng của `tool_guardrails.py`
  // (Hermes), vốn đã chạy thật ở đó. Ngưỡng CẢNH BÁO suy ra bằng nửa ngưỡng
  // chặn nên không thêm ba biến nữa.
  //
  // RÀNG BUỘC CHÉO với LLM_MAX_STEPS: ngưỡng cao BẰNG trần step là ngưỡng không
  // bao giờ tới lượt (mỗi step một lệnh gọi thì stepCountIs dừng trước). Ở Hermes
  // ba số này sống chung với max_iterations=90 nên 8 chỉ là 9% ngân sách. Từ khi
  // trần mặc định lên 10 thì SAME_TOOL_BLOCK=8 đã nằm dưới trần và tự nổ được;
  // phép kẹp trong `nguongTheoTranStep` vẫn giữ, vì trần đặt tay xuống thấp
  // (agent chạy model rẻ) lại đưa ngưỡng ra ngoài tầm với ngay.
  TOOL_LOOP_SAME_ARGS_BLOCK: z.coerce.number().int().min(2).max(30).default(5),
  TOOL_LOOP_SAME_TOOL_BLOCK: z.coerce.number().int().min(2).max(50).default(8),
  TOOL_LOOP_NO_PROGRESS_BLOCK: z.coerce.number().int().min(2).max(30).default(5),
  // Trần thời gian cho CẢ lượt agent. Không có nó thì chặn trên duy nhất là mặc
  // định của undici (300s chờ header) nhân maxRetries nhân số step - router nhận
  // kết nối rồi treo là khóa luôn thread đó hàng giờ, và mọi tin nhắn sau phải
  // xếp hàng chờ. RÀNG BUỘC: phải LỚN HƠN IMAGE_GEN_TIMEOUT_MS (mặc định 600s),
  // vì thời gian chạy tool nằm trong lượt; đặt thấp hơn là giết ngang lượt vẽ
  // ảnh hợp lệ. Đo thật: lượt nặng nhất quan sát được là 236s (tạo file Word).
  LLM_TURN_TIMEOUT_MS: z.coerce.number().int().min(60_000).max(3_600_000).default(900_000),
  // Trần token model được sinh ra mỗi lượt. Phải đủ chỗ cho lượt TỐN NHẤT là
  // gọi tool tạo file: model viết cả nội dung file vào tool call. Đo thật một
  // báo cáo 6 sheet (15.000 ký tự nội dung) tốn ~7.100 token payload; cộng
  // reasoning (LLM_REASONING_EFFORT) và câu trả lời -> 16.384 là vừa đủ có biên.
  // RÀNG BUỘC: hạ số này xuống dưới ~12.000 thì DOCUMENT_MAX_CHARS phải hạ theo,
  // nếu không model bị cắt giữa tool call (finishReason "length") và mất cả lượt.
  // Đây là TRẦN, không phải mục tiêu - trả lời chat thường vẫn vài trăm token.
  // Model đang dùng đỡ được thoải mái: gpt-5.6-sol 128.000, deepseek-v4-pro 50.000.
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).default(16_384),
  // Mức "suy nghĩ" (reasoning/thinking) của model - học Hermes: không bật thì
  // model lướt 50k token nội dung trang trong 1 lượt đọc, việc cần nghĩ từng
  // bước (đối chiếu số vé, đọc bảng) sẽ ẩu. off = tắt hẳn.
  LLM_REASONING_EFFORT: z.enum(["off", "low", "medium", "high", "xhigh"]).default("medium"),
  // PHASE-0.89 S89-R1…R3 (turn-route@1): bộ định tuyến lượt - off (không tốn thêm lời gọi) | shadow (chạy, ghi, không đổi gì) | on
  TURN_ROUTER_MODE: z.enum(["off", "shadow", "on"]).default("off"),
  // Gửi header x-session-id ổn định theo thread để router bật prompt caching.
  // Không gửi thì 9Router rơi về fallback băm text assistant - text đó dài thêm
  // mỗi lượt nên khóa đổi liên tục và cache không bao giờ trúng. Tắt khi router
  // đổi quy ước header hoặc cần cô lập từng request.
  LLM_CACHE_SESSION_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),

  // Lượt đang chạy tự kéo tin người dùng vừa nhắn thêm vào giữa chừng, ở ranh
  // giới step. Không có nó thì lượt đầu vẫn chạy trọn theo bối cảnh thiếu rồi
  // tin nhắn thêm mới được xử lý ở lượt sau - xem mid-turn-injection.ts.
  MID_TURN_INJECTION_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),

  // Nhắn một câu trấn an khi người ta gửi tin lúc bot đã bận LÂU hơn ngần này.
  // Mặc định 10 phút = đúng lúc "đang nhập..." tự tắt (typing-indicator.ts):
  // trước mốc đó người nhắn đã có ba tín hiệu (đang nhập, đã xem, reaction) nên
  // thêm một tin text chỉ là nhiễu, và tốn thêm một lượt gọi API không chính
  // thức. Sau mốc đó thì im lặng hoàn toàn - đã xảy ra thật ngày 2026-08-04.
  // Đặt 0 để tắt hẳn.
  BUSY_ACK_AFTER_MS: z.coerce.number().int().min(0).max(3_600_000).default(600_000),

  // Múi giờ của bot: bơm ngày vào system prompt + tool get_datetime.
  // Kiểm IANA hợp lệ ngay lúc boot thay vì để lượt agent đầu tiên mới lộ.
  BOT_TIMEZONE: z
    .string()
    .default("Asia/Ho_Chi_Minh")
    .refine(isValidTimezone, "phải là tên timezone IANA, vd Asia/Ho_Chi_Minh"),
  // Key Brave dự phòng cho web search. Nên nhập ở trang Tools trên dashboard
  // (lưu DB, mã hóa) - env chỉ dùng khi DB chưa có. DuckDuckGo luôn là lưới
  // đỡ cuối nên thiếu key vẫn tìm được.
  BRAVE_SEARCH_API_KEY: z.string().default(""),
  // Tavily/Exa/Linkup - 3 provider TRẢ PHÍ được ưu tiên đứng ĐẦU chuỗi tìm
  // kiếm (trước cả Brave) khi có key, xem `searchWeb()`. Cùng nếp với Brave:
  // nên nhập ở trang Tools trên dashboard (lưu DB, mã hóa), env chỉ dùng khi
  // DB chưa có.
  TAVILY_API_KEY: z.string().default(""),
  EXA_API_KEY: z.string().default(""),
  LINKUP_API_KEY: z.string().default(""),
  // Số kết quả web search tối đa trả cho agent mỗi lần tìm
  WEB_SEARCH_MAX_RESULTS: z.coerce.number().int().min(1).max(10).default(5),
  // Số ký tự tối đa web_fetch trả cho model. Từng để 8000 và dính lỗi thật:
  // trang xổ số phần đầu toàn menu, bảng kết quả nằm sau ký tự 8300 -> bị cắt
  // mất, bot tưởng trang không có dữ liệu. GoClaw để 60000; mình để 15000 vì
  // mỗi ký tự là token trả tiền, kèm lọc menu trong html-to-text để nội dung
  // thật không bị rác đẩy ra khỏi cap.
  WEB_FETCH_MAX_CHARS: z.coerce.number().int().min(2000).max(100_000).default(15_000),
  // Fetch tự làm hỏng hoặc ra quá ít chữ (trang render bằng JavaScript, chặn
  // bot) thì đẩy URL qua Jina Reader - đo thực tế cứu được giavang.doji.vn và
  // vnexpress. Đánh đổi: chậm hơn nhiều và URL đi qua bên thứ ba, tắt được ở đây.
  WEB_FETCH_FALLBACK_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),

  // Model chính có đọc được ảnh không. auto = tự hỏi router qua GET {baseUrl}/models
  // (9Router trả capabilities.vision cho từng model; endpoint khác không có field
  // này thì coi như đọc được - giữ hành vi cũ). on/off = ép tay, dùng khi endpoint
  // không phải 9Router mà model thật sự không có vision.
  LLM_VISION_MODE: z.enum(["auto", "on", "off"]).default("auto"),
  // Model phụ "đọc ảnh thuê" khi model chính không có vision: mô tả ảnh thành text
  // 1 lần (cache trong DB), model chính đọc text. Gemini free tier qua endpoint
  // OpenAI-compatible là lựa chọn tiêu chuẩn (GoClaw cũng dùng gemini làm mắt).
  // Cấu hình được từ dashboard (trang Providers) - env chỉ là giá trị khởi điểm.
  VISION_SIDECAR_BASE_URL: z.preprocess(emptyToUndefined, z.string().startsWith("http").optional()),
  VISION_SIDECAR_MODEL: z.string().default(""),
  VISION_SIDECAR_API_KEY: z.string().default(""),

  HISTORY_CONTEXT_LIMIT: z.coerce.number().int().min(1).max(200).default(20),
  // Ảnh cũ trong history được nạp lại vào context để model "nhớ" ảnh đã nhận.
  // MỖI ảnh tốn ~1500-2500 token và bị gửi lại ở MỌI step của lượt agent.
  //
  // Mặc định TỪNG là 1 (2026-09-17: đã trả giá thật) - Zalo tách 1 lần gửi
  // nhiều ảnh thành NHIỀU tin riêng (mỗi tin 1 ảnh, không caption), còn
  // @mention (bắt buộc để bot trả lời trong nhóm, `groupRequireMention`) hay
  // rơi vào một tin CHỮ RIÊNG gửi SAU đó vài chục giây tới vài phút - đo thật
  // 3 ca liên tiếp cùng 1 người dùng, khoảng cách 28s/88s/268s. Ảnh-bare không
  // mention nên KHÔNG vào được lượt live (`allowlist-filter.ts`'s mention-gate
  // chạy per-message, trước khi gộp batch), chỉ ghi passive vào history - rồi
  // limit=1 chỉ kéo lại được ĐÚNG 1 ảnh gần nhất khi tin @mention tới, dù cả
  // 3 ảnh đã nằm sẵn trong history. Hệ quả đo được: bot TỰ BỊA lý do ("hệ
  // thống Zalo chỉ chuyển vào được đúng 1 ảnh, 2 ảnh còn lại bị Zalo làm
  // rơi") - sai hoàn toàn, ảnh không hề mất, chỉ bị NGÂN SÁCH này chặn lại.
  // Nâng lên 4 - đủ cho đúng 3 ca thật đã đo (mỗi ca đúng 3 ảnh) có thêm 1 dư,
  // không nhảy hẳn lên 6-8 vì chi phí NHÂN THEO SỐ STEP của lượt agent (turn
  // 3 step thì 4 ảnh bị tính tiền 3 lần, không phải 1). 0 = tắt hẳn.
  HISTORY_IMAGE_CONTEXT_LIMIT: z.coerce.number().int().min(0).max(20).default(4),
  // Cỡ ảnh lấy từ payload Zalo: normal (mặc định, đủ đọc chữ số, rẻ),
  // hd (nét nhất, đắt gấp mấy lần), thumb (rẻ nhất nhưng hay mất chữ số).
  ZALO_IMAGE_QUALITY: z.enum(["thumb", "normal", "hd"]).default("normal"),
  // Ảnh nhận được lưu vào data/media để xem lại; file cũ hơn N ngày bị xóa
  // (dọn lúc khởi động + mỗi 24h) để đĩa không phình vô hạn.
  MEDIA_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  // PHASE-0.85 §Z3 - múi giờ dùng để tính "ngày" cho quota per_day/per_thread_day
  // của tenant (day-key.ts). Snapshot Hub có thể gửi `tz` riêng theo site; đây
  // chỉ là mặc định khi snapshot không kèm `tz` (D85-6 mặc định VN).
  USAGE_TZ: z.string().min(1).default("Asia/Ho_Chi_Minh"),
  // PHASE-0.85 §Z7 (D85-8) - dọn `tool_usage`/`account_presence`/`tenant_alerts`
  // (đã đóng) cũ hơn N ngày, cùng nhịp dọn media/trace. `tenant_usage_counters`
  // KHÔNG dùng cột này - bảng nhỏ (1 dòng/tenant/ngày/tool), giữ 400 ngày cố
  // định (đủ cho biểu đồ theo tháng mà không cần thêm env riêng).
  USAGE_RETENTION_DAYS: z.coerce.number().int().min(1).max(730).default(90),
  // Giới hạn tool tạo file .docx/.xlsx. Bot đọc tin người lạ nên phải chặn
  // trước: nội dung khổng lồ vừa tốn CPU/đĩa vừa ra file không ai đọc nổi.
  DOCUMENT_MAX_BLOCKS: z.coerce.number().int().min(1).max(500).default(60),
  DOCUMENT_MAX_ROWS: z.coerce.number().int().min(1).max(5000).default(200),
  DOCUMENT_MAX_CHARS: z.coerce.number().int().min(500).max(500_000).default(20_000),
  // Báo cáo tử tế hay có 5-7 sheet (tổng quan, chi tiết, số liệu, rủi ro,
  // nguồn) - trần 5 chặn oan nên để 10
  DOCUMENT_MAX_SHEETS: z.coerce.number().int().min(1).max(50).default(10),
  // Bài thuyết trình vừa phải (mở đầu + vài slide nội dung + kết) tầm 10-20
  // slide - trần 30 đủ rộng mà vẫn chặn được lượt lạm dụng dựng deck khổng lồ
  DOCUMENT_MAX_SLIDES: z.coerce.number().int().min(1).max(100).default(30),
  // Số file tối đa 1 thread được tạo trong 1 giờ - chặn spam "xuất file" liên tục
  DOCUMENT_MAX_PER_HOUR: z.coerce.number().int().min(1).max(200).default(10),

  // Tool vẽ ảnh. Endpoint OpenAI-compatible /v1/images/generations (9Router,
  // OpenAI, hoặc gateway bất kỳ nói cùng giao thức). Cấu hình được từ dashboard
  // (Settings của dòng tool trên trang Tools) - env chỉ là giá trị khởi điểm.
  // KHÔNG tự dò được model như sidecar: /v1/models chỉ liệt kê model chat.
  IMAGE_GEN_BASE_URL: z.preprocess(emptyToUndefined, z.string().startsWith("http").optional()),
  IMAGE_GEN_MODEL: z.string().default(""),
  IMAGE_GEN_API_KEY: z.string().default(""),
  // Vẽ 1 ảnh mất ~70 giây (đo trên cx/gpt-5.5-image) và TỐN TIỀN THẬT mỗi lần.
  // Bot đọc tin người lạ nên trần này là hàng phòng thủ chính chống đốt quota.
  IMAGE_GEN_MAX_PER_HOUR: z.coerce.number().int().min(1).max(100).default(10),
  // Ghi log ra file JSON xoay vòng trong data/logs. Không bật thì log chỉ tồn
  // tại trong terminal đang chạy bot - đóng terminal là mất sạch, và trên VPS
  // thì không có gì để lần lại khi có sự cố.
  LOG_FILE_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // Giữ lại bao nhiêu file (xoay vòng mỗi ngày 1 file). File ghi MỌI mức kể cả
  // debug, độc lập với LOG_LEVEL của terminal - terminal cần gọn, file cần đủ.
  LOG_FILE_KEEP_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // [2026-10-21 08:45 AM Johnny Chu - Chu Hoàng Anh] trần MỖI file log (pino-roll `size`: "50m", "200k"…) — ca 2026-10-21 ổ đầy làm cell chết. Trần tổng = LOG_FILE_MAX_SIZE × LOG_FILE_KEEP_DAYS.
  LOG_FILE_MAX_SIZE: z.preprocess(emptyToUndefined, z.string().regex(/^\d{1,5}[kmg]?$/i).default("50m")),

  // Trace từng step của lượt agent (model nói gì, gọi tool nào với tham số gì,
  // provider cảnh báo gì). Tắt thì bot vẫn chạy, chỉ mất đường chẩn đoán.
  AGENT_TRACE_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // Trần ký tự mỗi mẩu nội dung trong trace. Trace chứa NGUYÊN VĂN tin nhắn của
  // người thật nên cắt ngắn vừa đỡ phình DB vừa đỡ lưu dư thông tin cá nhân.
  // Phần bị cắt vẫn ghi kèm độ dài thật để biết mình đang mất bao nhiêu.
  AGENT_TRACE_MAX_CHARS: z.coerce.number().int().min(50).max(20_000).default(500),
  // Bảng agent_steps phình nhanh nhất trong DB (mỗi lượt vài step, mỗi step vài
  // mẩu nội dung), nên dọn cùng nhịp với media.
  AGENT_TRACE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),

  // Mức chi tiết khi vẽ. Đo A/B cùng prompt: "high" ra ảnh giàu chi tiết hơn
  // hẳn (khối phát sáng, lớp sóng hạt, nhiều tầng biểu đồ) mà KHÔNG chậm hơn
  // (50s so với 60s). Đổi lại nhà cung cấp thường tính phí cao hơn mức mặc
  // định - hạ xuống "medium" nếu thấy tốn. "standard"/"hd" là của dòng dall-e.
  IMAGE_GEN_QUALITY: z.enum(["auto", "low", "medium", "high", "standard", "hd"]).default("high"),
  // Phép đo ĐÚNG cho stream: im lặng bao lâu thì coi là kết nối chết. Đo thật
  // trên prompt nặng (tổng 135 giây): provider bắn keepalive đều mỗi 30 giây,
  // khoảng im lặng dài nhất 30.1 giây. 90s = gấp 3 lần nhịp đó. Vẽ lâu mà stream
  // còn chảy là KHỎE, im lặng lâu mới là CHẾT - trần tổng không phân biệt được.
  IMAGE_GEN_STALL_MS: z.coerce.number().int().min(30_000).max(300_000).default(90_000),
  // Chốt chặn cuối cho cả lượt vẽ. KHÔNG phải để cắt lượt vẽ chậm (trần im lặng
  // lo việc đó) mà chỉ chặn ca bệnh lý: provider bắn keepalive mãi không vẽ
  // xong. Để rộng vì prompt phức tạp đo được 135 giây, và trên web có ca 3-4 phút.
  IMAGE_GEN_TIMEOUT_MS: z.coerce.number().int().min(30_000).max(1_800_000).default(600_000),

  // Tạo nhạc (create_music, google/lyria-3-pro-preview qua OpenRouter) - cấu
  // hình model/voice/format/key nằm RIÊNG từng agent (agent-store.ts), 3 biến
  // dưới đây chỉ là trần dùng CHUNG cho mọi agent. Đo thật trên OpenRouter
  // Playground: bài hát đầy đủ mất 37-63 giây, $0,08/bài.
  MUSIC_GEN_MAX_PER_HOUR: z.coerce.number().int().min(1).max(100).default(5),
  MUSIC_GEN_STALL_MS: z.coerce.number().int().min(30_000).max(300_000).default(60_000),
  MUSIC_GEN_TIMEOUT_MS: z.coerce.number().int().min(30_000).max(1_800_000).default(240_000),

  // Tạo video (create_video, bytedance/seedance-2.0-mini qua OpenRouter) - cấu
  // hình model/key nằm RIÊNG từng agent (agent-store.ts), 2 biến dưới đây chỉ
  // là trần dùng CHUNG cho mọi agent. Video BẤT ĐỒNG BỘ như Vbee (submit rồi
  // poll), không có mốc thời gian thật đo được (docs OpenRouter không công bố)
  // nên để trần rộng - video dài 15 giây nhiều khả năng lâu hơn hẳn 1 bài hát.
  VIDEO_GEN_MAX_PER_HOUR: z.coerce.number().int().min(1).max(100).default(3),
  VIDEO_GEN_TIMEOUT_MS: z.coerce.number().int().min(30_000).max(1_800_000).default(600_000),
  // [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B2 — "video từ ảnh Zalo" (tool create_photo_video): cell gọi MoneyPrinterTurbo qua loopback.
  // `auto` = bật khi có MONEYPRINTER_API_KEY (không cờ phải nhớ bật); `off` = tắt hẳn. URL chỉ lấy từ env — không bao giờ từ model/người dùng (không mở lỗ SSRF).
  PHOTO_VIDEO_ENABLED: z.enum(["auto", "on", "off"]).default("auto"),
  MONEYPRINTER_BASE_URL: z.string().default("http://127.0.0.1:8080"),
  MONEYPRINTER_API_KEY: z.string().default(""),
  // Trần cả một việc (upload + dựng + tải); MoneyPrinter dựng ~vài phút, số đo thật ở S110-T1
  PHOTO_VIDEO_TIMEOUT_MS: z.coerce.number().int().min(60_000).max(3_600_000).default(2_400_000), // [2026-10-15 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110: 15 → 40 phút theo số đo thật (3 ảnh ~8–12 phút + dựng lại)
  // Quá cỡ này (hoặc Zalo từ chối vì cỡ) ⇒ gửi LINK web media thay vì file (D110-11); giá trị thật sau S110-T5
  PHOTO_VIDEO_ZALO_MAX_BYTES: z.coerce.number().int().min(1_000_000).max(200_000_000).default(25_000_000),
  // Phát event cell_output_ready@1 lên web (Hub → site → R2). `auto` = bật; `off` khi site/Hub chưa deploy route nhận
  PHOTO_VIDEO_WEB_SYNC: z.enum(["auto", "on", "off"]).default("auto"),
  PHOTO_VIDEO_KEEP_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  // Trần cho cả lần mở Chrome + in PDF. Đo thật trên máy Windows này: tài liệu
  // 1 trang xong trong ~1,5 giây kể cả khởi động Chrome nguội. Để 60s là rộng
  // gấp nhiều lần, đủ cho tài liệu dài trên máy yếu mà vẫn chặn được ca Chrome
  // treo - thiếu trần thì tiến trình Chrome sống mãi và giữ luôn cả lượt agent.
  PDF_RENDER_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(300_000).default(60_000),

  // Memory lớp 2: đủ N tin rớt khỏi cửa sổ replay thì gộp vào summary của thread
  SUMMARY_TRIGGER_MESSAGES: z.coerce.number().int().min(5).max(500).default(30),
  // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 limits (defaults = the constants before; agent-config.ts limitOf clamps a live env value instead of refusing it)
  QUEST_PARALLEL: z.coerce.number().int().catch(1).transform((n) => Math.max(1, Math.min(5, n))).default(1), // S127-B19 / D127-11: default 1
  QUEST_DEADLINE_S: z.coerce.number().int().min(300).max(1800).catch(900).default(900),
  QUEST_OWNER_WAIT_MIN: z.coerce.number().int().min(5).max(60).catch(15).default(15),
  // [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-1/W6-2 (owner 2026-10-24: a stalled job closes after 20 min, changeable on the dashboard) — an open job with no lease /
  // activity for QUEST_LIVE_MIN is not "đang làm"; stale for QUEST_STALE_CLOSE_MIN ⇒ the owner's next message closes it partial. Cross-check: live ≤ close.
  QUEST_LIVE_MIN: z.coerce.number().int().min(5).max(240).catch(20).default(20),
  QUEST_STALE_CLOSE_MIN: z.coerce.number().int().min(5).max(4320).catch(20).default(20),
  // [2026-10-25 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-2 sweep (QUEST_SWEEP_STALE_H, web-76 handover) — hours a NOT-live open job may idle before the daily sweep closes it (any chat)
  QUEST_SWEEP_STALE_H: z.coerce.number().int().min(1).max(720).catch(24).default(24),
  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb (web-76) — read-at-save: files read per number + kind per day (0 = off) · old never-read files per 10-min sweep (0 = off)
  ENTRY_META_DAILY_MAX: z.coerce.number().int().min(0).max(5000).catch(200).default(200),
  // [2026-10-25 04:36 PM Johnny Chu - Chu Hoàng Anh] chủ chốt: tài liệu cũ TỰ ĐỘNG đọc lại — 20 tệp mỗi lượt quét, 5 phút một lần (mặc định BẬT; 0 ở Cấu hình = tắt)
  ENTRY_META_BACKFILL: z.coerce.number().int().min(0).max(20).catch(0).default(20),
  // [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — one owner-capture event per inbound batch (items[N] + batch_ref); off ⇒ one event per attachment as before
  OWNER_CAPTURE_BATCH: z.preprocess(emptyToUndefined, z.stringbool().catch(true).default(true)),
  // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B14 (D145-15) — Zalo quick ask "làm được chưa" after a finished task; pilot tenants only (per-number override), default off
  CASE_FEEDBACK_ASK: z.preprocess(emptyToUndefined, z.stringbool().catch(false).default(false)),
  // [2026-10-22 04:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-2: the token budget of ONE background job (all its links + reviews); checked at each step boundary
  QUEST_TOKEN_BUDGET: z.coerce.number().int().min(50_000).max(5_000_000).catch(300_000).default(300_000),
  // [2026-10-22 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-6 (PC-11 "nghĩ rộng"): research / extract steps fan out into N angles + one merge; G-7 (GE-7): G2 refuses for real
  QUEST_THINK_WIDE: z.enum(["off", "research", "all"]).catch("research").default("research"),
  QUEST_THINK_FANOUT: z.coerce.number().int().min(2).max(3).catch(2).default(2),
  // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 (doc 22 K3) — bytes of "Lời dặn của chủ" (always-skills) one turn may load after the channel + role filter; the rest are only named
  STANDING_BUDGET_BYTES: z.coerce.number().int().min(0).max(1048576).catch(0).default(0), // [2026-11-23 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K12 — 0 = no limit (default)
  QUEST_THINK_MIN_SOURCES: z.coerce.number().int().min(4).max(20).catch(8).default(8),
  QUEST_G2_ENFORCE: z.preprocess(emptyToUndefined, z.stringbool().catch(false).default(false)),
  SESSION_IDLE_HOURS: z.coerce.number().int().min(1).max(48).catch(6).default(6),
  // [2026-11-15 08:17 PM Johnny Chu - Chu Hoàng Anh] owner 15/11: "tắt đi, tạm thời chưa dùng … các quy định liên quan đến hết phiên, resume phiên" —
  // ONE switch for the session rules of PHASE-0.120/0.127: idle ⇒ new session + notice, the "phiên mới" command, and reading the previous session's compact.
  SESSION_ROLLOVER: z.preprocess(emptyToUndefined, z.stringbool().catch(false).default(false)),
  QUEST_STAFF: z.preprocess(emptyToUndefined, z.stringbool().catch(false).default(false)), // S127-B26: staff may open background jobs (default off)
  // [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 (TC-9/TC-12, doc 20 §5) — turn-context@1: one structured projection per chat turn (tuning group `context`, per number)
  TURN_CONTEXT_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().catch(true).default(true)),
  TURN_CONTEXT_MAX_RECENT: z.coerce.number().int().min(1).max(50).catch(20).default(20),
  TURN_CONTEXT_PRESERVE_LATEST: z.coerce.number().int().min(1).max(20).catch(6).default(6),
  TURN_CONTEXT_TOKEN_BUDGET: z.coerce.number().int().min(500).max(16_000).catch(4000).default(4000),
  TURN_CONTEXT_JOB_LIMIT: z.coerce.number().int().min(1).max(50).catch(10).default(10),
  TURN_CONTEXT_REVIVE_H: z.coerce.number().int().min(1).max(72).catch(24).default(24), // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
  TURN_CONTEXT_INCLUDE_JOBS: z.preprocess(emptyToUndefined, z.stringbool().catch(true).default(true)),
  TURN_CONTEXT_DIAG_RETENTION_H: z.coerce.number().int().min(0).max(168).catch(168).default(168), // [2026-10-24 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3/S5 (doc 35, 55; D132-21…23 chủ "ok, code nhé")
  TURN_CONTEXT_SNAPSHOT_H: z.coerce.number().int().min(0).max(168).catch(0).default(0),
  TURN_CONTEXT_DIAG_REDACT: z.preprocess(emptyToUndefined, z.stringbool().catch(true).default(true)), // v1: read-only (always redacted)
  // Memory lớp 3: tối đa bao nhiêu fact được lưu cho mỗi người/nhóm
  MEMORY_MAX_FACTS_PER_SUBJECT: z.coerce.number().int().min(1).max(1000).default(50),
  // [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-2 — thang tóm tắt (doc 20 D94-31): ngân sách ký tự L0→L4 mỗi lượt, và số fact nguyên văn còn nạp (tới khi M-5 chuyển về client)
  MEMORY_LADDER_MAX_CHARS: z.coerce.number().int().min(500).max(20_000).default(4000),
  MEMORY_FACTS_IN_PROMPT: z.coerce.number().int().min(0).max(200).default(12),
  // Số tin tối đa giữ lại mỗi thread; tin cũ hơn bị xóa sau mỗi lần ghi để DB
  // không phình vô hạn khi bot chạy dài ngày.
  HISTORY_MAX_MESSAGES_PER_THREAD: z.coerce.number().int().min(20).max(100_000).default(500),
  // D-ZA-3: tin của account TENANT cũ hơn N ngày bị xoá (lịch sử đầy đủ ở CRM site). Đơn chủ không áp.
  HISTORY_RETENTION_DAYS: z.coerce.number().int().min(1).max(30).default(14),
  SEND_DELAY_MIN_MS: z.coerce.number().int().min(0).default(800),
  SEND_DELAY_MAX_MS: z.coerce.number().int().min(0).default(2500),
  // Zalo chặn tin quá dài ở phía server (error_code 118 "Nội dung quá dài") -
  // zca-js không kiểm gì nên vượt ngưỡng là mất trắng cả câu trả lời. Đo được:
  // chính Zalo tự cắt tin dán vào thành đoạn 2613 ký tự, tức trần thật >= 2613;
  // repo tham khảo zalo-personal chốt 4000 làm trần cứng và 2000 mỗi đoạn gửi.
  // Để 2000 cho có biên (phòng khi Zalo tính theo BYTE - tiếng Việt 1 ký tự
  // ~1.4 byte). Nâng lên thì ít tin hơn nhưng gần ngưỡng vỡ hơn.
  ZALO_RICH_TEXT_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // 2800 chứ không phải 3000: mốc cao nhất ĐO ĐƯỢC là gửi được là 2867 byte,
  // mốc thấp nhất đo được là bị chối là 3712. Lấy ngay dưới mốc đã chứng minh
  // thay vì đoán giữa khoảng - phần dư dành cho sai số giữa JSON mình tính và
  // JSON zca-js thật sự gửi (nó còn đổi `ind_$` thành `ind_10`).
  ZALO_RICH_TEXT_MAX_PAYLOAD_BYTES: z.coerce.number().int().min(1000).max(3600).default(3250),
  ZALO_MAX_MESSAGE_CHARS: z.coerce.number().int().min(500).max(4000).default(2000),
  // Trần số tin cho 1 lượt trả lời. Bắn quá nhiều tin liên tiếp là hành vi dễ
  // bị Zalo đánh dấu spam; vượt trần thì đoạn cuối kèm ghi chú "phần sau còn dài".
  ZALO_MAX_MESSAGE_PARTS: z.coerce.number().int().min(1).max(20).default(5),
  // Thời gian chờ gộp tin nhắn cùng thread thành 1 lượt agent (ảnh + caption,
  // hoặc user nhắn liền nhiều tin ngắn). Cao hơn = gộp tốt hơn nhưng trả lời chậm hơn.
  MESSAGE_BATCH_DEBOUNCE_MS: z.coerce.number().int().min(0).max(15000).default(2500),
  // PHASE-0.81 S81-X4 (DL-19, R-BC-5): debounce THÍCH ỨNG - mỗi tin mới vẫn kéo dài chờ gộp, nhưng không quá mốc này
  // tính từ tin ĐẦU của cụm. Khách gõ liên tục không còn đẩy lượt trả lời ra xa mãi. 0 = không trần (hành vi cũ).
  MESSAGE_BATCH_MAX_WAIT_MS: z.coerce.number().int().min(0).max(60000).default(4000),
  // PHASE-0.81 S81-X4 (DL-17, R-BC-6): gửi từng đoạn NGAY khi model viết xong đoạn đó (≥ REPLY_STREAM_MIN_CHARS), thay vì
  // chờ cả câu trả lời. Mặc định TẮT tới khi canary SW-81 xác nhận - bật bằng trang Cấu hình của cell.
  REPLY_STREAM_PARTS: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  REPLY_STREAM_MIN_CHARS: z.coerce.number().int().min(40).max(2000).default(120),
  // Zalo không có API tắt "đang nhập", chỉ báo tự hết sau vài giây -> phải bắn
  // lặp lại theo chu kỳ này cho tới khi gửi xong câu trả lời
  TYPING_REFRESH_MS: z.coerce.number().int().min(1000).max(10000).default(3000),

  // ===== Lịch hẹn (scheduler): bot tự nhắn theo lịch =====
  // Tắt thì vòng tick không chạy - job vẫn nằm nguyên trong DB, chỉ đơn giản
  // không job nào được gửi. Bật lại chạy tiếp ngay, không mất job.
  SCHEDULER_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // Chu kỳ quét job đến hạn. Bảng scheduled_jobs rất nhỏ (mỗi thread bị chặn ở
  // SCHEDULER_MAX_JOBS_PER_THREAD) nên 30s quét 1 lần dư sức, không cần thấp hơn.
  SCHEDULER_TICK_MS: z.coerce.number().int().min(5000).max(300_000).default(30_000),
  // Chặn `every`/`cron` dày hơn mức này NGAY LÚC TẠO job - lưới đỡ ĐẦU chống
  // spam. `every 1m` = 1440 tin/ngày vào một nick cá nhân, đúng chữ ký khoá nick.
  SCHEDULER_MIN_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),
  // Trần số job ĐANG BẬT mỗi cuộc trò chuyện - chặn 1 thread tạo vô số lời nhắc.
  SCHEDULER_MAX_JOBS_PER_THREAD: z.coerce.number().int().min(1).max(200).default(20),
  // PHASE-0.91 Q91-17 (doc 61 SP-C): lịch "một lần" đã xong quá số ngày này thì tự dọn (kèm lịch sử chạy)
  SCHEDULER_DONE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  // Trần tin CHỦ ĐỘNG (do scheduler tự bắn, không phải trả lời tin tới) mỗi
  // thread mỗi ngày - đếm theo ngày BOT_TIMEZONE. Lưới đỡ CUỐI, độc lập với
  // chặn lúc tạo job ở trên.
  SCHEDULER_MAX_PROACTIVE_PER_DAY: z.coerce.number().int().min(1).max(100).default(10),
  // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-4 — trần mỗi SỐ mỗi ngày (ngày BOT_TIMEZONE) cho lượt KHÁCH gọi automation.run_scenario: chặn spam
  // trước khi tới site. Chỉ đếm lần gọi site thành công. Đè theo account như các trần khác (getTuningForAccount).
  AUTOMATION_GUEST_RUNS_PER_DAY: z.coerce.number().int().min(1).max(10000).default(100),
  // [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4 — thẻ sản phẩm (send_product_card) mỗi khách mỗi ngày
  PRODUCT_CARDS_PER_DAY: z.coerce.number().int().min(1).max(100).default(10),
  // [2026-10-09 03:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/G8b — vết tư vấn giữ bấy nhiêu ngày; cell gửi đề xuất cho chủ duyệt (doc 25 §5)
  CONSULT_TRACE_RETENTION_DAYS: z.coerce.number().int().min(7).max(90).default(30),
  CONSULT_PROPOSALS_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — trần lượt job_due (site đánh thức cell theo lịch) mỗi TENANT mỗi ngày (ngày BOT_TIMEZONE). Đè theo account như các trần khác.
  JOB_DUE_PER_DAY: z.coerce.number().int().min(1).max(10000).default(50),
  // Rải đều tin chủ động: hàng đợi TOÀN CỤC (khác rate-limiter hiện có vốn chỉ
  // xếp hàng trong 1 thread), cách nhau chừng này giữa 2 tin chủ động bất kỳ thread nào.
  SCHEDULER_SEND_GAP_MS: z.coerce.number().int().min(0).max(300_000).default(20_000),
  // [2026-10-17 10:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 D120-5 — trần tin cell GỬI THAY chủ sang người khác, mỗi SỐ mỗi ngày (ngày BOT_TIMEZONE),
  // cộng thêm trần theo thread ở trên. Trần theo thread không chặn được "mỗi người 1 tin × 200 người".
  OUTREACH_MAX_PER_DAY: z.coerce.number().int().min(1).max(200).default(20),
  // Nháp gửi thay chờ chủ duyệt bao lâu thì hết hạn (D120-2)
  OUTREACH_DRAFT_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  // PHASE-0.120 D120-14 (chủ chốt Q120-6): cell được giữ danh bạ bạn bè + nhóm (chỉ uid/tên/loại) để làm trợ lý. Tắt ⇒ xoá danh bạ của số khi tra.
  OUTREACH_DIRECTORY_SYNC_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  // [2026-10-17 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 vòng 4 (doc 66) — trần lượt tra NGƯỜI LẠ trên Zalo theo số điện thoại (zca `findUser`), mỗi số mỗi ngày. 0 = tắt.
  // Mỗi lượt là một request tới máy chủ Zalo - gọi dồn dập là hành vi giống bot, nên có trần riêng, độc lập với trần tin gửi.
  OUTREACH_PHONE_LOOKUPS_PER_DAY: z.coerce.number().int().min(0).max(100).default(10),
  // [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-00/D146-04 — thông báo nhóm hàng loạt: chủ chốt "bỏ chặn, chủ số tự chịu",
  // nên đây là MẶC ĐỊNH CHỈNH ĐƯỢC, không phải lệnh cấm. Tắt theo tenant bằng GROUP_BROADCAST (mặc định tắt).
  GROUP_BROADCAST: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // Đếm riêng *broadcast (không ăn OUTREACH_MAX_PER_DAY) - trần lượt gửi thông báo hàng loạt mỗi SỐ mỗi ngày (ngày BOT_TIMEZONE).
  BROADCAST_MAX_PER_DAY: z.coerce.number().int().min(1).max(2000).default(200),
  // Giãn cách NGẪU NHIÊN giữa hai lần gửi thông báo hàng loạt CÙNG MỘT SỐ (D146-05) - tối thiểu/tối đa, chọn ngẫu nhiên mỗi lần trong khoảng này.
  BROADCAST_GAP_MIN_MS: z.coerce.number().int().min(1000).max(300_000).default(20_000),
  BROADCAST_GAP_MAX_MS: z.coerce.number().int().min(1000).max(300_000).default(45_000),
  // Job `once` trễ trong khoảng này vẫn gửi bình thường; trễ hơn VẪN GỬI (không
  // nuốt im lặng một lời NHẮC HẸN) nhưng kèm nhãn "nhắc trễ, lịch gốc ...".
  SCHEDULER_ONCE_GRACE_MINUTES: z.coerce.number().int().min(1).max(1440).default(10),
  // Job `once` bị TRẦN NGÀY chặn thì đẩy sang giờ này của NGÀY MAI (không phải
  // 00:00 - dồn về đúng nửa đêm làm mất nhãn "nhắc trễ" + dồn cả loạt job hoãn
  // thành 1 chùm tin lúc trần vừa reset).
  SCHEDULER_DEFERRED_RUN_HOUR: z.coerce.number().int().min(0).max(23).default(8),
  // Giữ tối đa bấy nhiêu lượt chạy gần nhất mỗi job trong scheduled_job_runs;
  // cũ hơn bị dọn ngay sau khi ghi lượt mới (cùng pattern prune của history-store).
  SCHEDULER_RUN_LOG_KEEP: z.coerce.number().int().min(5).max(1000).default(50),

  // ===== Harness — nghiên cứu sâu (PHASE-0.101 doc 20 §5, S101-B8) =====
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8 — trần việc harness, thi hành ở cell; chủ chỉnh trong phạm vi.
  // Tắt mặc định: bật khi container harness (OpenClaw) đã lên và runner đã đăng ký (B2) — "status: ready" cần cả hai.
  HARNESS_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "đóng cả 4, để qua cell hết") — request_deep_analysis queues the SITE's MPR (PHP LLM pipeline). Off by default: the cell answers deep questions itself
  // (vertical `deep`: notebooks + web, high effort). true = the old way back, no other line changes.
  DEEP_ANALYSIS_MPR: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // Số việc harness tối đa mỗi số mỗi ngày (đếm cả dry lẫn live đã tạo việc; không đếm việc bị từ chối/skipped).
  HARNESS_JOBS_PER_DAY: z.coerce.number().int().min(1).max(100).default(10),
  // Trần thời gian một việc (s); OpenClaw cũng có timeoutSeconds riêng.
  HARNESS_JOB_TIMEOUT_S: z.coerce.number().int().min(60).max(900).default(600),
  // Việc đồng thời trên VPS (giai đoạn 1 = 1) và hàng chờ tối đa.
  HARNESS_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  HARNESS_QUEUE_MAX: z.coerce.number().int().min(0).max(10).default(3),
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — trần chi phí (USD) mỗi việc / mỗi số mỗi ngày và cầu dao VPS (số việc LIVE lỗi trong 1 giờ ⇒ tắt tới khi ops bật lại).
  HARNESS_COST_PER_JOB_USD: z.coerce.number().min(0.01).max(10).default(0.5),
  HARNESS_COST_PER_DAY_USD: z.coerce.number().min(0.01).max(100).default(3),
  // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 (Q-H1/Q-H4, R-BCB-12 (d) v1.6.4) — trần theo TENANT cộng dồn mọi số. Cell là nguồn sự thật;
  // gói Hub (snapshot capability `harness_job`) chỉ được HẠ xuống: hiệu lực = min(ô này, gói). Gói vắng ⇒ dùng ô này.
  HARNESS_JOBS_PER_DAY_TENANT: z.coerce.number().int().min(1).max(1000).default(20),
  HARNESS_COST_PER_DAY_USD_TENANT: z.coerce.number().min(0.01).max(1000).default(5),
  // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17 — hàng chờ công bằng: mỗi tenant tối đa bấy nhiêu việc CHẠY cùng lúc và bấy nhiêu việc CHỜ (trần toàn cell giữ nguyên).
  HARNESS_CONCURRENCY_PER_TENANT: z.coerce.number().int().min(1).max(4).default(1),
  HARNESS_QUEUE_MAX_PER_TENANT: z.coerce.number().int().min(0).max(5).default(1),
  // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B19 — cầu dao tầng tenant: bấy nhiêu việc live lỗi trong 1 giờ ⇒ tạm dừng harness của tenant đó 1 giờ.
  HARNESS_TENANT_FAILS_PER_HOUR: z.coerce.number().int().min(1).max(50).default(3),
  // [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 (Q99-8) — giữ mẫu kết quả tool MCP (đã che, ≤ 2 KB, CHỈ trong RAM, 20 lần/số) cho lượt chủ/nhân sự; tắt được theo số.
  MCP_CALL_SAMPLES: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  HARNESS_VPS_FAILS_PER_HOUR: z.coerce.number().int().min(1).max(50).default(5),
  // Giữ chi tiết việc + sự kiện bấy nhiêu ngày (doc 70 §3 L4).
  HARNESS_KEEP_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B2/B1 — nối OpenClaw (doc 60 §4 đường ①): gateway HTTP OpenAI-compatible trên loopback;
  // rỗng ⇒ runner không đăng ký ⇒ harness `off`. Token gateway và token proxy MCP là hai bí mật khác nhau (harness không bao giờ cầm CELL_SECRET).
  HARNESS_BASE_URL: z.string().default(""),
  HARNESS_GATEWAY_TOKEN: z.string().default(""),
  HARNESS_MODEL: z.string().default("openclaw/twin-worker"),
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17) — người thi hành việc: native = vòng agent trong cell (giai đoạn 1, mặc định); openclaw = container loopback (giai đoạn 2, cần HARNESS_BASE_URL)
  HARNESS_RUNNER: z.enum(["native", "openclaw"]).default("native"),
  HARNESS_MCP_TOKEN: z.string().default(""),

  // ===== Phát hiện dồn dập/spam trong nhóm (group-flood-*.ts) =====
  // 1 người gửi đủ số tin này trong GROUP_FLOOD_WINDOW_SECONDS thì bot coi là
  // dồn dập, gửi cảnh báo công khai tag admin thật. Chỉ đo NHỊP GỬI (không đọc
  // hiểu nội dung) nên không thể bị lừa bằng lời lẽ khéo léo.
  GROUP_FLOOD_MSG_THRESHOLD: z.coerce.number().int().min(2).max(100).default(5),
  GROUP_FLOOD_WINDOW_SECONDS: z.coerce.number().int().min(5).max(600).default(20),
  // Sau khi đã xử lý 1 đợt dồn dập (cảnh báo hoặc lên lịch kick), bot im lặng
  // với đúng cặp (nhóm, người đó) trong khoảng này - tránh chính bot trở thành
  // nguồn spam thứ hai (cứ mỗi cửa sổ vượt ngưỡng lại cảnh báo lặp lại).
  GROUP_FLOOD_ALERT_COOLDOWN_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  // Chỉ có tác dụng khi account bật autoKickFloodEnabled (mặc định TẮT). Admin/
  // phó nhóm THẬT (xác thực qua getGroupInfo, không tin lời tự xưng) gửi bất kỳ
  // tin gì trong nhóm lúc chờ sẽ huỷ kick.
  GROUP_FLOOD_KICK_VETO_SECONDS: z.coerce.number().int().min(10).max(600).default(45),

  // ===== Tự động tag lại người đã @tag mình (auto-tag-back-guard.ts) =====
  // Bot tự @tag lại đúng người (hay bot khác) vừa @tag mình trong nhóm - nhưng
  // tối đa 1 lần cho CÙNG một người/thread trong khoảng này, để chặn vòng lặp
  // tag vô hạn nếu đầu kia cũng có logic "được tag thì tag lại" (2 bot cứ đá
  // qua đá lại).
  AUTO_TAG_BACK_COOLDOWN_SECONDS: z.coerce.number().int().min(5).max(600).default(45),

  // Dashboard web (Hono, cùng process). Không set DASHBOARD_PASSWORD = dashboard tắt.
  DASHBOARD_PORT: z.coerce.number().int().min(1).max(65535).default(3900),
  DASHBOARD_PASSWORD: z.preprocess(
    emptyToUndefined,
    z.string().min(8, "tối thiểu 8 ký tự").optional(),
  ),
  // Dashboard chạy sau reverse proxy HTTPS (Caddy/Nginx). Bật thì tin
  // X-Forwarded-For do proxy ghi (để rate-limit login đúng IP client) và gắn cờ
  // Secure vào cookie session. PHẢI để false khi truy cập trực tiếp qua http,
  // nếu không cookie không bao giờ được gửi và không đăng nhập được.
  DASHBOARD_BEHIND_PROXY: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // PHASE-0.81 S81-X1a (0.80/23 R1): dashboard ẩn NỘI DUNG (tin, memory, tên khách, trace, lịch) của số thuộc tenant,
  // chỉ còn số liệu. Mặc định BẬT; đặt false chỉ khi chẩn đoán có người chịu trách nhiệm (xem src/server/tenant-redact.ts).
  DASHBOARD_TENANT_REDACT: z.preprocess(emptyToUndefined, z.stringbool().default(true)),

  // ===== PHASE-0.80 · zalo-hub cell (Track A) =====
  // Định danh cell = `bridge_instance_id` Hub dùng để gán account → cell.
  CELL_ID: z.string().default("zh-local-1"),
  // Bí mật dịch vụ giữa Hub và cell (01 §5.2). RỖNG = bề mặt `/wp/*` TẮT
  // (401 mọi request, parity zca) và hub-sink không gửi gì - bản cài đơn chủ
  // (không qua Hub) chạy y như Libe gốc.
  CELL_SECRET: z.string().default(""),
  // Gốc REST của Router Hub - mọi lời gọi ra (LLM on-behalf, /inbound) đều
  // đi từ đây (D-L26′, R-B2B2C-ZH §5). Mặc định là Hub thật; test trỏ mock-hub.
  HUB_BASE_URL: z.string().url().default("https://bizcity.vn/wp-json/bizcity/v1"),
  // Bề mặt `/wp/*` cho Hub gọi - CHỈ loopback/mạng riêng (D-L38), không bao
  // giờ ra tên miền công khai. Cell ở VPS khác Hub đặt WP_SURFACE_HOST = IP
  // giao diện mạng riêng (Tailscale/WireGuard).
  WP_SURFACE_PORT: z.coerce.number().int().min(1).max(65535).default(3901),
  WP_SURFACE_HOST: z.string().default("127.0.0.1"),
  // [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-O1/B8 — cổng webhook của kênh chăm sóc (Meta gọi, KHÔNG phải Hub): Apache ProxyPass
  // bizcity.vn/fb-hook/ -> http://127.0.0.1:FB_HOOK_PORT/. Chỉ route /fb-hook/*; không có /wp, không có dashboard. Trống FB_HOOK_PORT=0 ⇒ không mở.
  FB_HOOK_PORT: z.coerce.number().int().min(0).max(65535).default(3903),
  FB_HOOK_HOST: z.string().default("127.0.0.1"),
  // App Meta CHUNG của BizCity (lựa chọn ① "Qua BizCity"): secret + verify token nhập ở console vận hành / .env cell, route_id = shared
  FB_SHARED_APP_SECRET: z.string().default(""),
  FB_SHARED_VERIFY_TOKEN: z.string().default(""),
  /** S109-L27: where the cell hands the Page feed events (comments) of the SHARED BizCity app back to (the hub's central door, https). Empty = comments of that app are not relayed. */
  FB_RELAY_URL: z.string().default(""),
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] Chính sách của CELL (không phải của client): trong nhóm Zalo bot CHỈ trả lời khi được @nhắc tên. "false" = chỉ người vận hành cell mới nới được. */
  GROUP_REQUIRE_MENTION: z.string().default("true"),
  FB_GRAPH_VERSION: z.string().regex(/^v[0-9]+\.[0-9]+$/).default("v21.0"),
  // [2026-10-15 02:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B1 — Composio = lớp kết nối chính của cell (Gmail, Drive, Facebook Page): admin client bấm "Kết nối",
  // không tạo app riêng. Key dự án Composio CHỈ ở env cell (không bao giờ tới Hub/site/trình duyệt). `auto` = bật khi có key; `off` = tắt hẳn (đường cũ 0.93 vẫn chạy).
  COMPOSIO_ENABLED: z.enum(["auto", "on", "off"]).default("auto"),
  COMPOSIO_API_KEY: z.string().default(""),
  COMPOSIO_BASE_URL: z.string().url().default("https://backend.composio.dev/api/v3.1"),
  /** Trống = cell tự tìm/tạo auth config "Composio managed" cho toolkit đó (lần đầu), rồi nhớ trong bộ nhớ. Điền = dùng app OAuth riêng đã tạo trên dashboard Composio. */
  COMPOSIO_AUTH_CONFIG_GMAIL: z.string().default(""),
  COMPOSIO_AUTH_CONFIG_GOOGLEDRIVE: z.string().default(""),
  COMPOSIO_AUTH_CONFIG_FACEBOOK: z.string().default(""),
  /**
   * Đăng bài lên Fanpage — BẬT mặc định từ 2026-10-17 (chủ: "nối xong là dùng ngay, đủ quyền"; trước đó tắt theo spec §11). Vẫn là nháp → người gõ "duyệt <mã>" mới đăng
   * (một bài công khai không thu hồi được); `COMPOSIO_FB_PUBLISH=false` là đường lùi.
   */
  COMPOSIO_FB_PUBLISH: z.preprocess(emptyToUndefined, z.stringbool().default(true)),
  /**
   * Bài Fanpage có cần người DUYỆT không? Mặc định KHÔNG (chủ 2026-10-17: "đăng luôn, không nháp" — khớp kịch bản 8h sáng tự tạo ảnh + bài rồi tự đăng).
   * Mỗi tenant tự bật duyệt bằng công tắc riêng (bảng composio_post_policy); `true` ở đây = mặc định của cell là CÓ duyệt.
   */
  COMPOSIO_FB_POST_APPROVAL: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // [2026-10-15 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B4 — cell tự trả lời Messenger của page chỉ có kết nối Composio (không có trigger ⇒ cell tự hỏi định kỳ). `auto` = chạy khi có page bật chế độ; `off` = tắt hẳn.
  COMPOSIO_POLL: z.enum(["auto", "on", "off"]).default("auto"),
  /** nhịp hỏi khi vừa có khách nhắn (giây) / khi vắng (giây) / thời gian giữ nhịp nhanh sau tin cuối (giây) */
  COMPOSIO_POLL_FAST_S: z.coerce.number().int().min(10).max(600).default(20),
  COMPOSIO_POLL_SLOW_S: z.coerce.number().int().min(30).max(3600).default(180),
  COMPOSIO_POLL_ACTIVE_S: z.coerce.number().int().min(30).max(3600).default(600),
  /** trần số lần hỏi Composio mỗi tenant mỗi ngày UTC (mỗi lần là một lời gọi tính phí cho BizCity) */
  COMPOSIO_POLL_DAILY_MAX: z.coerce.number().int().min(100).max(200000).default(3000),
  /** nhân viên đã trả lời trong hộp thư Page trong chừng này phút thì cell không chen vào */
  COMPOSIO_HUMAN_YIELD_MIN: z.coerce.number().int().min(1).max(1440).default(COMPOSIO_PRODUCT_DEFAULTS.humanYieldMin), // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19 (chủ chốt): mặc định 15 phút; mỗi page admin tự đổi được (composio_pages.yield_min)
  /** chế độ "auto" (cell tự GỬI, không qua duyệt) — tắt mặc định; chỉ bật sau khi đã kiểm thật (spec §4.4). Tắt ⇒ chế độ auto hạ xuống nháp. */
  COMPOSIO_AUTO_SEND: z.preprocess(emptyToUndefined, z.stringbool().default(COMPOSIO_PRODUCT_DEFAULTS.autoSend)), // [2026-10-15 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B21 (chủ chốt): mặc định BẬT — page tự trả lời; tắt = false + restart
  // [2026-10-15 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B11 (chủ chốt): chế độ trả lời của MỌI page chọn từ nay — mặc định `auto` (tự gửi). Page đã chọn trước đó giữ nguyên. `auto` mà COMPOSIO_AUTO_SEND tắt ⇒ hạ xuống `assisted` (nháp). `manual` = tắt mặc định (đường lui của vận hành).
  COMPOSIO_DEFAULT_MODE: z.enum(["manual", "assisted", "auto"]).default(COMPOSIO_PRODUCT_DEFAULTS.defaultMode),
  // [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B13 — bình luận Fanpage: cell đọc bình luận mới của page đã bật chế độ tự soạn / tự gửi. `draft` (mặc định) = soạn nháp trả lời CÔNG KHAI, người duyệt (spec §11);
  // `send` = cell trả lời công khai luôn (cần page ở chế độ auto VÀ COMPOSIO_AUTO_SEND=true); `off` = không đọc bình luận (đỡ lời gọi Composio).
  COMPOSIO_COMMENTS: z.enum(["off", "draft", "send"]).default(COMPOSIO_PRODUCT_DEFAULTS.comments), // [2026-10-15 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B21 (chủ chốt): mặc định TẮT — không nháp, không đọc bình luận; bật bằng draft | send
  COMPOSIO_COMMENTS_EVERY_S: z.coerce.number().int().min(30).max(3600).default(120),
  // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R2 (chủ chốt) — báo cáo Fanpage hằng ngày gửi Zalo chủ tài khoản, từng page một. `on` mặc định; `off` = tắt hẳn trên cell. Giờ mặc định 20h (giờ bot); chủ đổi / hủy từng tenant ở màn Kết nối nhanh hoặc bằng lệnh chat.
  // [2026-10-16 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — kết nối Composio thuộc về một NGƯỜI: `off` = như 0.114 (cả tenant dùng chung) · `compat` (mặc định) = có `x-bizcity-user-ref` thì tách theo người, không có thì chỉ thấy kết nối của shop (Fanpage) · `enforce` = thiếu user_ref ⇒ 400. Chuyển enforce khi log `user_ref_missing` sạch vài ngày
  COMPOSIO_USER_SCOPE: z.enum(["off", "compat", "enforce"]).default("compat"),
  COMPOSIO_REPORT: z.enum(["on", "off"]).default("on"),
  COMPOSIO_REPORT_HOUR: z.coerce.number().int().min(0).max(23).default(COMPOSIO_PRODUCT_DEFAULTS.reportHour),
  // [2026-10-15 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B16 — đọc bài + bình luận bằng MỘT lời gọi (fields lồng `comments{…}`). Composio từ chối ⇒ tự chuyển sang từng bài; đặt false nếu thử thật thấy Composio nhận nhưng bỏ qua phần lồng.
  COMPOSIO_COMMENTS_EXPAND: z.preprocess(emptyToUndefined, z.stringbool().default(true)),

  // ===== PHASE-0.80 · store (Track D, SW-2) =====
  // sqlite (mặc định, pilot 1a/1b) | mysql (sau G-2). Hợp đồng HTTP không đổi.
  STORE_DRIVER: z.enum(["sqlite", "mysql"]).default("sqlite"),
  MYSQL_HOST: z.string().default("127.0.0.1"),
  MYSQL_PORT: z.coerce.number().int().min(1).max(65535).default(3306),
  MYSQL_SOCKET: z.preprocess(emptyToUndefined, z.string().optional()),
  MYSQL_USER: z.string().default("zalohub_rw"),
  MYSQL_PASSWORD: z.string().default(""),
  MYSQL_DATABASE: z.string().default("zalohub"),
  // TLS tới MySQL: off (chỉ được khi host là loopback/socket) | require (mã hoá, không kiểm chứng chỉ)
  // | verify (mã hoá + kiểm chứng chỉ; MYSQL_SSL_CA = đường dẫn file CA nếu chứng chỉ tự ký).
  // MySQL ở máy khác BẮT BUỘC require/verify - cookie Zalo và nội dung chat đi qua kết nối này.
  MYSQL_SSL: z.enum(["off", "require", "verify"]).default("off"),
  MYSQL_SSL_CA: z.preprocess(emptyToUndefined, z.string().optional()),
  // ≤ 10/cell để không làm MySQL của WP bị tải thêm (15 §7)
  MYSQL_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(8),

  // ===== PHASE-0.80 · tham số chỉnh được (đọc lại mỗi lần dùng) =====
  // Nhân viên gõ tay (self-echo origin=crm) ⇒ bot im trong khoảng này (1a-7)
  // Cửa sổ thử lại của outbox cell → Hub trước khi event thành `dead` (giờ). Hub thực tế từng tắc nhiều
  // giờ đến nhiều ngày (zca-bridge: 481 job chết từ 22/8), nên phải dài hơn zca (25 lần × 300 s ≈ 2 giờ).
  OUTBOX_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  // [2026-10-13 11:59 PM Johnny Chu - Chu Hoàng Anh] số request tới Hub gửi SONG SONG mỗi lượt quét outbox. 1 = tuần tự như cũ. Hub ~1,2 s/request ⇒ tuần tự chỉ
  // ~30–45 event/phút, thấp hơn lượng sinh ra (≈5 event/tin) ⇒ hàng đợi dài mãi (2026-10-13: 5,3k dòng chờ).
  OUTBOX_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),
  MANUAL_REPLY_PAUSE_MINUTES: z.coerce.number().int().min(0).max(1440).default(30),
  // Branch 21 trả 403 on_behalf_denied ⇒ không gọi lại LLM cho account đó trong khoảng này (10 §6)
  ON_BEHALF_DENIED_BACKOFF_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),
  // Số lượt agent chạy ĐỒNG THỜI tối đa cho một tenant - hàng công bằng (1c-3)
  // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — một khoá một domain: `off` (domain mới nhất thắng, như cũ) · `warn` (giữ domain đã ghim, chỉ log — mặc định) · `enforce` (giữ + từ chối 409 domain_mismatch)
  TENANT_DOMAIN_PIN: z.enum(["off", "warn", "enforce"]).default("warn"),
  TENANT_MAX_CONCURRENT_TURNS: z.coerce.number().int().min(1).max(100).default(4),
  // Circuit breaker LLM theo tenant: N lỗi liên tiếp ⇒ mở mạch trong M giây (1c-3)
  LLM_CIRCUIT_FAILURES: z.coerce.number().int().min(1).max(100).default(5),
  LLM_CIRCUIT_OPEN_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  // Semaphore dựng tài liệu docx/xlsx/pptx (1a-8, D-L19 = b)
  DOCUMENT_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  DOCUMENT_RENDER_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(600_000).default(60_000),

  // Khóa CŨ khi xoay khóa mã hoá (1c-1): giải mã được bằng khóa cũ thì tự mã
  // hoá lại bằng khóa mới ở lần đọc kế. Bỏ trống khi không xoay.
  CREDENTIALS_ENCRYPTION_KEY_PREVIOUS: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
  ),

  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z4 — Facebook cá nhân (fbchat-v2). Mặc định TẮT toàn cell (D017-2);
  // bật rồi vẫn chỉ tenant nào khai `accepts_platforms ∋ facebook_personal` mới thêm được (D017-5).
  FB_PERSONAL_ENABLED: z.preprocess(emptyToUndefined, z.stringbool().default(false)),
  // Trần số nick FB trên MỘT cell (mỗi nick một tiến trình Go) — đặt theo RAM VPS sau spike S6. Gói của tenant có thể thấp hơn (Q017-5)
  FB_MAX_ACCOUNTS: z.coerce.number().int().min(0).max(500).default(5),
  // Binary từ repo bizcity-fb-bridge (Dockerfile của cell chép vào /app/bin)
  FB_BRIDGE_BIN: z.string().default("/app/bin/fbchat-bridge-e2ee"),
  FB_LOGIN_BIN: z.string().default("/app/bin/fbchat-login"),

  // Khóa AES-256 mã hóa cookie Zalo trên đĩa
  CREDENTIALS_ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'phải là 64 ký tự hex - tạo bằng: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    ),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Cấu hình env không hợp lệ:");
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;

// KHÔNG chặn boot khi thiếu LLM_BASE_URL, dù provider mặc định cần nó.
//
// Base URL nhập được ở trang Providers (lưu DB, và DB ĐÈ env), nên chặn ở đây
// là chặn đúng người vừa cài xong và chưa kịp vào dashboard - mà không vào
// được dashboard thì không có đường nào nhập. `resolveLanguageModel` đã ném lỗi
// nói rõ ở lượt agent đầu tiên, sau khi đã hợp nhất DB với env, nên chỗ đó mới
// là nơi biết đủ để phán xét.

if (env.SEND_DELAY_MAX_MS < env.SEND_DELAY_MIN_MS) {
  console.error("SEND_DELAY_MAX_MS phải >= SEND_DELAY_MIN_MS");
  process.exit(1);
}

// Giữ ít hơn số tin agent đọc mỗi lượt = vừa ghi xong đã bị xóa mất context
if (env.HISTORY_MAX_MESSAGES_PER_THREAD < env.HISTORY_CONTEXT_LIMIT) {
  console.error("HISTORY_MAX_MESSAGES_PER_THREAD phải >= HISTORY_CONTEXT_LIMIT");
  process.exit(1);
}

export const dataDir = path.resolve(env.DATA_DIR);
fs.mkdirSync(dataDir, { recursive: true });
