import { APICallError, type ModelMessage } from "ai";

/**
 * Điều kiện kích hoạt reactive fallback của agent-loop: lượt đang đính pixel
 * bị provider từ chối -> dựng lại input không pixel (describe/blind) thử lại.
 * Tách khỏi agent-loop để test thuần không cần dựng cả lượt agent.
 */

/**
 * Provider TỪ CHỐI request (4xx) - với lượt đang đính ảnh, khả năng áp đảo là
 * model không nhận ảnh (endpoint ngoài 9Router không khai capability nên
 * detect đoán lạc quan). KHÔNG tính: 401/403 (sai key - bỏ ảnh cũng không
 * cứu), 429 (hết quota - lỗi tạm), 5xx (SDK maxRetries đã lo).
 */
export function isImageRejectionError(err: unknown): boolean {
  if (!APICallError.isInstance(err)) return false;
  const status = err.statusCode ?? 0;
  return status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 429;
}

/**
 * [2026-10-18 07:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — ca thật 18/10 19:03: OpenRouter trả 4xx cho lượt có ảnh, log cắt 200 ký tự nên KHÔNG biết lý do; cell lại
 * ghi nhớ model "không đọc ảnh" ⇒ mọi lượt ảnh sau đó (cả số khác) chạy mù. Hai việc: (1) lấy mã + thân lỗi THẬT của provider để log; (2) 4xx nói rõ lý do KHÔNG
 * phải ảnh (ngữ cảnh / token quá dài, hết credit, chặn nội dung) thì vẫn thử lại không pixel nhưng KHÔNG đánh dấu model mù ảnh.
 */
export function providerReason(err: unknown): { status: number | null; body: string } {
  if (!APICallError.isInstance(err)) return { status: null, body: err instanceof Error ? err.message.slice(0, 600) : String(err).slice(0, 600) };
  const body = typeof err.responseBody === "string" && err.responseBody ? err.responseBody : err.message;
  return { status: err.statusCode ?? null, body: (body ?? "").replace(/\s+/g, " ").slice(0, 600) };
}

const NOT_IMAGE = /context(?:[ _]length| window)|maximum context|too many tokens|token limit|prompt is too long|max_tokens|insufficient|credits?|quota|balance|payment|moderation|content policy|safety|flagged/i;

export function looksNotAboutImage(err: unknown): boolean {
  return NOT_IMAGE.test(providerReason(err).body);
}

/** Lượt này có part ảnh nào không - điều kiện để reactive fallback dám retry */
export function hasImageParts(messages: ModelMessage[]): boolean {
  return messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "file"),
  );
}
