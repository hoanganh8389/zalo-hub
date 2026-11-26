/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] Bộ mặc định cho bảng "Theo OpenAI" của trang "Mô hình theo mục đích" (chủ Cell: "cấu hình mặc định sẵn theo hướng
// tối ưu, đọc vision ok, tiết kiệm, hiệu quả").
//
// Chọn theo bảng giá + khả năng trong danh mục OpenRouter (USD / 1 triệu token, vào / ra; giá niêm yết của OpenAI cùng mức), mọi model dưới đây đều nhận ẢNH và gọi công cụ:
//   gpt-6-luna     0.10 / 0.50   ctx 1,05 triệu · suy nghĩ     ⇒ đầu não: rẻ hơn cả gpt-4.1-mini (0.40 / 1.60) và gpt-5.6-luna (0.20 / 1.20), mạnh hơn nhiều; nút "Test kết nối" của Cell trả "ok" với model này
//                                                                  trên tài khoản OpenAI của chủ Cell ngày 2026-11-25 (gpt-6-luna-pro thì 404: tài khoản chưa có quyền ⇒ KHÔNG dùng)
//   gpt-4.1-mini   0.40 / 1.60   ctx 1,05 triệu · KHÔNG suy nghĩ ⇒ vision / ocr / json: nhìn ảnh tốt, không tốn token suy nghĩ ẩn; ĐÃ thử 200 ngày 2026-11-25 đúng kiểu yêu cầu của Cell
//   gpt-4o-mini    0.15 / 0.60   ctx 128 nghìn  · KHÔNG suy nghĩ ⇒ việc nhẹ (fast / router / summary / slot_extract): rẻ nhất trong nhóm đã thử, độ trễ thấp; ĐÃ thử 200 cùng ngày
// Mức suy nghĩ: bot trả lời khách (bot_zalo / answer / agent / executor) "thấp" để trả lời nhanh; kế hoạch / soát / code "vừa"; suy luận sâu "cao"; việc nhẹ và đọc ảnh "tắt".
// Đọc ảnh: Cell gửi ảnh thẳng cho model của lượt (mọi model ở đây nhận ảnh); ô `vision` trống vẫn đọc được ảnh (xem model-vision-detection.ts: "unknown" coi như CÓ vision).
// An toàn: Cell tự gọi lại bằng model của trang Providers khi OpenAI báo model_not_found, và bỏ reasoning_effort rồi gọi lại khi OpenAI từ chối tham số đó (openai-direct.ts).
// Năm mục đích "đa phương thức" (chủ Cell cần cấu hình cụ thể):
//   embedding   text-embedding-3-small (0.02 USD / triệu token): đi cùng khoá + Base URL ở trang Providers (embedMany, /v1/embeddings). Có model này thì bật tìm kiếm theo nghĩa; đổi model
//               sau này phải nhúng lại dữ liệu cũ (vector khác chiều không so được với nhau).
//   vision/ocr  gpt-4.1-mini: đọc ảnh / chữ trong ảnh qua chat/completions (ảnh nằm trong tin nhắn). Ô `vision` trống vẫn đọc được ảnh.
//   transcribe  KHÔNG đặt ở bảng này: đường chat-đa-phương-thức của Cell gửi âm thanh dạng `file` mà OpenAI chat/completions không nhận. Phiên âm dùng STT riêng
//               (/v1/audio/transcriptions) cấu hình ở trang Khoá công cụ ▸ giọng: Base URL https://api.openai.com, model gpt-4o-mini-transcribe, khoá OpenAI.
//   image       KHÔNG đặt ở bảng này: vẽ / sửa ảnh dùng cấu hình riêng ở trang Khoá công cụ ▸ ảnh (Vẽ ảnh): Base URL https://api.openai.com, model gpt-image-1, khoá OpenAI
//               (vẽ mới /v1/images/generations, sửa ảnh /v1/images/edits). Ô `image` của bảng chỉ đè TÊN model nên để trống.
// rerank để trống (không có API xếp hạng lại của OpenAI): Cell rơi về hành vi như khi chưa cấu hình.
// Mọi id là id TRẦN của OpenAI (không có tiền tố `openai/`).
import type { CellPurposeConfig } from "./cell-llm-config.js";

type Effort = CellPurposeConfig["reasoning"];
const P = (primary: string, fallback: string[], reasoning: Effort): CellPurposeConfig => ({ primary, fallback, no_fallback: false, reasoning, max_tokens: null });

const BRAIN = "gpt-6-luna";
const VISION = "gpt-4.1-mini";
const LIGHT = "gpt-4o-mini";

export const OPENAI_DEFAULT_PURPOSES: Readonly<Record<string, CellPurposeConfig>> = {
  // đầu não: hội thoại khách, agent, việc nền
  chat: P(BRAIN, [VISION], "low"),
  bot_zalo: P(BRAIN, [VISION], "low"),
  answer: P(BRAIN, [VISION], "low"),
  agent: P(BRAIN, [VISION], "low"),
  executor: P(BRAIN, [VISION], "low"),
  harness_job: P(BRAIN, [VISION], "low"),
  slide: P(BRAIN, [VISION], "low"),
  plan: P(BRAIN, [VISION], "medium"),
  review: P(BRAIN, [VISION], "medium"),
  code: P(BRAIN, [VISION], "medium"),
  reasoning: P(BRAIN, [VISION], "high"),
  // đọc ảnh / chữ trong ảnh / JSON có cấu trúc: model thường nhận ảnh, không tốn token suy nghĩ ẩn
  vision: P(VISION, [LIGHT], "off"),
  ocr: P(VISION, [LIGHT], "off"),
  json: P(VISION, [LIGHT], "off"),
  // tìm kiếm theo nghĩa (vector). Dùng khoá + Base URL của trang Providers.
  embedding: P("text-embedding-3-small", [], "off"),
  // việc nhẹ, cần nhanh và rẻ
  fast: P(LIGHT, [], "off"),
  router: P(LIGHT, [], "off"),
  summary: P(LIGHT, [], "off"),
  slot_extract: P(LIGHT, [], "off"),
};

/** Bản sao sâu (mọi nơi dùng bộ mặc định đều nhận bản riêng, không sửa nhầm hằng) */
export function openAiDefaultPurposes(): Record<string, CellPurposeConfig> {
  return structuredClone(OPENAI_DEFAULT_PURPOSES) as Record<string, CellPurposeConfig>;
}
