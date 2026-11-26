/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Phần thuần của trang "Mô hình theo mục đích" (hai bảng: OpenRouter | OpenAI). Tách khỏi .tsx để test không cần trình duyệt.
 */

/** Id OpenRouter ⇒ id OpenAI: chỉ `openai/…` lấy được (bỏ tiền tố và hậu tố biến thể `:batch`…); id trần giữ nguyên; hãng khác ⇒ null. */
export function toOpenAiId(id: string): string | null {
  const s = id.trim();
  if (!s) return null;
  if (!s.includes("/")) return s;
  return /^openai\//i.test(s) ? s.replace(/^openai\//i, "").replace(/:[^:/]+$/, "") : null;
}

/** Base URL là OpenAI chính chủ (api.openai.com) - khớp `isOpenAiDirect` ở phía Cell. */
export function isOpenAiBase(baseUrl: string): boolean {
  try {
    return new URL(baseUrl.trim()).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}
