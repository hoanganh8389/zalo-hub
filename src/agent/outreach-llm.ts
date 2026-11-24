/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 01:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 D120-30 — lời gọi LLM NHỎ không tool cho luồng gửi thay: một system ngắn + một tin người dùng, ≤ 500 token ra.
 * Dùng `streamText` như phần còn lại của cell (đường chữ ra sớm byte đầu, tránh Cloudflare 524 trước 9Router), đọc hết rồi trả chuỗi. Usage đẩy vào `onStep` để vào sổ chi phí của lượt (R-TOKEN-LEDGER-CELL).
 */
import { streamText, type LanguageModel } from "ai";
import type { SmallLlm } from "./outreach-wording.js";

// [2026-10-19 09:30 PM Johnny Chu - Chu Hoàng Anh] + `providerOptions`: lời gọi nhỏ theo mục đích (router / fast) mang mức suy nghĩ + tuỳ chọn OpenRouter của CHÍNH mục đích đó.
// Ca 21:19 lượt 13067: model `fast` trả CHUỖI RỖNG (pending_reply.unparsable raw "") — model tự suy nghĩ theo mặc định, tiêu hết trần token trước khi viết chữ.
export function makeSmallLlm(model: LanguageModel, onStep?: (s: { usage?: unknown; providerMetadata?: unknown }) => void, abortSignal?: AbortSignal, providerOptions?: Record<string, unknown>): SmallLlm {
  return async (system, user, opts) => {
    // thời gian riêng cho lời gọi dài: huỷ khi quá hạn hoặc khi lượt bị huỷ, cái nào tới trước
    const signals = [abortSignal, opts?.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined].filter((s): s is AbortSignal => !!s);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const r = streamText({ model, system, messages: [{ role: "user", content: user }], maxOutputTokens: opts?.maxTokens ?? 500, maxRetries: 1, ...(providerOptions ? { providerOptions: providerOptions as never } : {}), ...(signal ? { abortSignal: signal } : {}) });
    const text = await r.text;
    try {
      onStep?.({ usage: await r.usage, providerMetadata: await r.providerMetadata });
    } catch {
      /* sổ chi phí là phụ: không làm hỏng lời gọi */
    }
    return text.trim();
  };
}
