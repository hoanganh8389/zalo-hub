/**
 * STT (speech-to-text) RIÊNG từng agent - phiên âm tin nhắn THOẠI người dùng
 * gửi ĐẾN thành chữ, trước khi lượt xử lý bắt đầu. Khác TTS: đây không phải
 * tool agent tự gọi, và chỉ 1 nhà cung cấp "openai-compatible" (qua 9router -
 * ảnh chụp Playground xác nhận: `POST {baseUrl}/v1/audio/transcriptions`,
 * multipart `file` + `model`, header `Authorization: Bearer`, trả về
 * `{"text": "..."}`) - không cần dispatcher theo provider như tts-client.ts.
 *
 * `fetchImpl` tiêm được để test không chạm mạng.
 */

/** Cấu hình STT riêng của agent (đọc từ AgentProfile) */
export type SttConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
};

const TIMEOUT_MS = 60_000;

export function isSttConfigured(cfg: Pick<SttConfig, "baseUrl" | "model" | "apiKey">): boolean {
  return Boolean(cfg.baseUrl && cfg.model && cfg.apiKey);
}

/**
 * Lấy câu lỗi từ body - cùng 2 dạng đã đo được ở tts-client.ts (router 9router
 * dùng chung khuôn lỗi cho mọi endpoint OpenAI-compatible):
 *   400 -> {"error":{"message":"..."}}   error là OBJECT
 *   401 -> {"error":"..."}               error là CHUỖI
 */
async function readErrorMessage(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; detail?: unknown };
    const err = parsed.error ?? parsed.detail;
    if (typeof err === "string" && err) return err;
    if (err && typeof err === "object") {
      const message = (err as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
  } catch {
    // Không phải JSON (HTML proxy, body rỗng) - dùng mã HTTP
  }
  return `HTTP ${response.status}${raw ? `: ${raw.slice(0, 200)}` : ""}`;
}

async function timeoutHoa<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error(`Phiên âm quá lâu (hơn ${Math.round(TIMEOUT_MS / 1000)} giây) nên đã dừng`);
    }
    throw err;
  }
}

/**
 * Phiên âm 1 file audio thành chữ. KHÔNG throw khi transcript rỗng (khác
 * `generateSpeech` của TTS ném lỗi khi audio rỗng) - "không nghe rõ nội dung"
 * là kết quả hợp lệ của STT, để tầng gọi (`transcribeBatchVoice`) tự quyết
 * định thông báo gì cho người dùng, không phải lỗi hệ thống.
 */
export async function transcribeAudio(
  audio: Buffer,
  filename: string,
  cfg: SttConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (!isSttConfigured(cfg)) {
    throw new Error("Chưa cấu hình đủ base URL + model + API key cho Speech to Text");
  }
  // [2026-11-26 Johnny Chu - Chu Hoàng Anh] chấp nhận base URL nhập kèm /v1 (https://api.openai.com/v1) - trước đây thành /v1/v1/… (404)
  const url = `${cfg.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/i, "")}/v1/audio/transcriptions`;

  const form = new FormData();
  // `Blob` từ Buffer - Node có sẵn (global), không cần thư viện multipart thêm.
  // KHÔNG tự set header Content-Type: fetch tự sinh boundary multipart đúng
  // khi thấy FormData - set tay dễ thiếu boundary và hỏng request.
  form.append("file", new Blob([new Uint8Array(audio)]), filename);
  form.append("model", cfg.model);
  // Gợi ý ngôn ngữ: voice ngắn (vài giây) mà để Whisper tự đoán thì hay đoán sai và "bịa" câu kiểu
  // "hãy đăng ký kênh…". Mặc định tiếng Việt; đường quay lại: STT_LANGUAGE=auto (hoặc mã ngôn ngữ khác, ví dụ en).
  const language = (process.env.STT_LANGUAGE ?? "vi").trim().toLowerCase();
  if (language && language !== "auto") form.append("language", language);

  return timeoutHoa(async () => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // Luôn kèm mã HTTP: câu lỗi JSON của nhà cung cấp không tự nói là 400 hay 5xx,
      // mà nhìn log terminal cần phân biệt "file sai định dạng" với "router sập".
      const message = await readErrorMessage(response);
      throw new Error(message.startsWith("HTTP ") ? message : `HTTP ${response.status}: ${message}`);
    }
    const parsed = (await response.json().catch(() => null)) as { text?: string } | null;
    return parsed?.text ?? "";
  });
}
