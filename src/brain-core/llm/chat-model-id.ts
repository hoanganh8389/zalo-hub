/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-10 12:05 AM Johnny Chu - Chu Hoàng Anh] Id model cho endpoint CHAT. OpenRouter có biến thể `:batch` chỉ dùng được với
 * Batch API; gửi nó tới `chat/completions` là 404 "cannot be used with the chat/completions endpoint (adapter OpenAIBatchAdapter)".
 * Ca thật 2026-10-09: purpose tóm tắt ở console vận hành mang `openai/gpt-5.6-luna:batch` ⇒ thread-summarizer hỏng MỌI lượt.
 * Cell mọi lời gọi đều là chat ⇒ bỏ `:batch`. Các hậu tố khác (`:free`, `:nitro`, `:online`, `:floor`…) hợp lệ với chat, giữ nguyên.
 * Module THUẦN.
 */
export function bizcityChatModelId(id: string): string {
  return id.replace(/:batch$/i, "");
}
