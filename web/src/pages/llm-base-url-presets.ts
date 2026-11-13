/**
 * Base URL dựng sẵn cho các nhà cung cấp nói giao thức OpenAI.
 *
 * Vì sao cần: ô "Kiểu kết nối" chỉ có 2 lựa chọn (OpenAI-compatible / Anthropic)
 * nên nhìn vào tưởng bot chỉ chạy được 2 hãng. Thật ra mọi endpoint nói giao
 * thức OpenAI đều dùng được - thiếu mỗi việc người dùng phải tự đi tra URL.
 *
 * Mỗi dòng kèm link tài liệu gốc đã tra ngày 2026-08-03. URL của các hãng CÓ
 * đổi (Moonshot vừa dời tài liệu từ platform.moonshot.ai sang platform.kimi.ai),
 * nên khi nghi ngờ hãy mở lại link rồi sửa ở đây, đừng đoán.
 *
 * `@ai-sdk/openai-compatible` nối `baseURL + "/chat/completions"` sau khi cắt
 * dấu gạch cuối (đọc `dist/index.js`: `withoutTrailingSlash`), nên URL dưới đây
 * ghi KHÔNG kèm gạch cuối và phải là phần gốc đứng trước `/chat/completions`.
 */

export type BaseUrlPreset = {
  /** Tên hãng hiện trên danh sách */
  label: string;
  baseUrl: string;
};

export const BASE_URL_PRESETS: BaseUrlPreset[] = [
  // https://openrouter.ai/docs/quickstart
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  // Gemini CỐ Ý không có ở đây nữa - chọn kiểu kết nối "Google (Gemini)".
  // Lớp giả OpenAI của Google (`/v1beta/openai`) chạy được chat chay nhưng HỎNG
  // mọi lượt có gọi tool: Gemini 3 bắt gửi lại `thought_signature` kèm mỗi
  // function call, mà lớp giả đưa nó ở `tool_calls[].extra_content` - trường
  // ngoài chuẩn OpenAI nên client bỏ mất, và lượt sau ăn 400. Đã dính thật
  // 06/08/2026. Bot này gọi tool ở gần như mọi lượt nên preset đó là cái bẫy.
  // https://api-docs.deepseek.com - tài liệu ghi ĐÚNG dạng không có /v1
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com" },
  // https://platform.kimi.ai/docs/api/chat (platform.moonshot.ai đã 301 sang đây)
  { label: "Kimi (Moonshot)", baseUrl: "https://api.moonshot.ai/v1" },
  // https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope
  { label: "Qwen (Alibaba, quốc tế)", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1" },
  { label: "Qwen (Alibaba, Trung Quốc)", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  // https://docs.z.ai/guides/develop/openai/python - gói Coding Plan dùng URL
  // khác (/api/coding/paas/v4), không đưa vào đây để khỏi chọn nhầm
  { label: "GLM (Z.ai)", baseUrl: "https://api.z.ai/api/paas/v4" },
  // https://docs.x.ai/docs/api-reference
  { label: "Grok (xAI)", baseUrl: "https://api.x.ai/v1" },
  // https://docs.mistral.ai/api
  { label: "Mistral", baseUrl: "https://api.mistral.ai/v1" },
  // https://console.groq.com/docs/openai
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { label: "Ollama (máy nhà)", baseUrl: "http://localhost:11434/v1" },
  // [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C12 — thêm hãng, mỗi URL đã tra tài liệu gốc 2026-10-13
  // https://docs.together.ai/docs/openai-api-compatibility
  { label: "Together AI", baseUrl: "https://api.together.ai/v1" },
  // https://docs.fireworks.ai/tools-sdks/openai-compatibility
  { label: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1" },
  // https://inference-docs.cerebras.ai/resources/openai
  { label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1" },
  // https://docs.sambanova.ai/docs/en/get-started/api-keys-urls
  { label: "SambaNova", baseUrl: "https://api.sambanova.ai/v1" },
  // https://docs.api.nvidia.com/nim/reference/llm-apis - tài liệu ghi host + POST /v1/chat/completions
  { label: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1" },
  // https://docs.deepinfra.com/chat/overview
  { label: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai" },
  // https://huggingface.co/docs/inference-providers/index
  { label: "Hugging Face (router)", baseUrl: "https://router.huggingface.co/v1" },
  // https://docs.tokenfactory.nebius.com/api-reference/introduction (tài liệu ghi kèm gạch cuối, đã cắt)
  { label: "Nebius Token Factory", baseUrl: "https://api.tokenfactory.nebius.com/v1" },
  // https://docs.siliconflow.com/en/api-reference/chat-completions/chat-completions (siliconflow.com = quốc tế)
  { label: "SiliconFlow", baseUrl: "https://api.siliconflow.com/v1" },
  // https://platform.minimax.io/docs/api-reference/text-openai-api (quốc tế)
  { label: "MiniMax", baseUrl: "https://api.minimax.io/v1" },
  // https://platform.stepfun.ai/docs/api-reference/chat/chat-completion-create
  { label: "StepFun", baseUrl: "https://api.stepfun.ai/v1" },
  // https://lmstudio.ai/docs/developer/openai-compat - cổng mặc định 1234, đổi được trong app
  { label: "LM Studio (máy nhà)", baseUrl: "http://localhost:1234/v1" },
];

/** Giá trị của mục "Tự nhập" - chuỗi rỗng để không đụng vào base URL đang có */
export const TU_NHAP = "";

/**
 * Base URL này có trỏ vào Gemini không - để cảnh báo người đang cấu hình sai.
 *
 * Ai đã lưu preset Gemini cũ (hoặc tự dán URL đó) thì cấu hình vẫn nằm nguyên
 * trong DB và vẫn hỏng ở mọi lượt gọi tool. Im lặng bỏ preset đi chỉ chặn người
 * mới; người cũ cần một câu chỉ đúng việc phải làm.
 */
export function laUrlGemini(baseUrl: string): boolean {
  return /generativelanguage\.googleapis\.com/i.test(baseUrl.trim());
}

/**
 * [2026-10-13 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — base URL đã nhập mà KHÔNG phải OpenRouter ⇒ hãng không trả giá từng lượt
 * (`usage.cost`), sổ cái ghi giá 0 nếu cell không có bảng giá tay. Để trống thì không nhắc (chưa chọn hãng nào).
 */
export function canBangGiaTay(baseUrl: string): boolean {
  const u = baseUrl.trim();
  if (!u) return false;
  try {
    const h = new URL(u).hostname.toLowerCase();
    return !(h === "openrouter.ai" || h.endsWith(".openrouter.ai"));
  } catch {
    return false;
  }
}

/**
 * Tên hãng khớp với base URL đang nhập, hoặc `TU_NHAP` khi không khớp mục nào.
 *
 * So sánh sau khi cắt gạch cuối và hạ chữ thường: người dùng dán URL từ tài liệu
 * hay kèm gạch cuối (tài liệu Gemini ghi hẳn `.../openai/`), mà lệch mỗi dấu đó
 * thì danh sách nhảy về "Tự nhập" trong khi rõ ràng đang là Gemini.
 */
export function timPreset(baseUrl: string): string {
  const chuan = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  const can = chuan(baseUrl);
  if (!can) return TU_NHAP;
  return BASE_URL_PRESETS.find((p) => chuan(p.baseUrl) === can)?.baseUrl ?? TU_NHAP;
}
