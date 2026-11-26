/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Gọi OpenAI TRỰC TIẾP (Base URL https://api.openai.com/v1) thay vì qua OpenRouter.
 *
 * Ca thật 2026-11-25: OpenRouter trả `400 "Request path cannot be relayed"` cho mọi lời gọi chat (khoá, model, mạng nào cũng vậy);
 * chủ Cell chuyển trang Providers sang OpenAI trực tiếp. Cell dựng cho OpenRouter nên có bốn chỗ lệch khi gặp OpenAI:
 *   1. OpenAI từ chối `max_tokens` với nhóm model mới (gpt-5.x / gpt-6.x / o-series): đòi `max_completion_tokens`
 *      (đo thật: "Unsupported parameter: 'max_tokens' is not supported with this model"). `gpt-4.1` / `gpt-4o` nhận cả hai.
 *   2. Id model: OpenRouter viết `openai/gpt-4.1-mini`, OpenAI viết `gpt-4.1-mini`. Id của hãng khác (`deepseek/…`, `google/…`) OpenAI không có.
 *   3. `reasoning_effort` chỉ model suy nghĩ mới nhận; model thường (gpt-4.1, gpt-4o) trả 400. Danh mục OpenRouter không biết id trần
 *      nên `cachedSupportsReasoning` trả null ("giữ mức, không đoán") ⇒ Cell vẫn gửi tham số này.
 *   4. Lượt tenant chọn model theo MỤC ĐÍCH của cấu hình nền tảng (id OpenRouter, có thể là hãng khác hoặc model tài khoản OpenAI không có):
 *      ở chế độ trực tiếp, chỉ nhận id của OpenAI (id trần hoặc `openai/…`), bỏ id hãng khác; model của trang Providers là chốt cuối,
 *      và nếu OpenAI báo `model_not_found` cho model mục đích (tài khoản chưa có quyền) thì tự gọi lại bằng model của Providers.
 * Module THUẦN (không import env): test không cần setupTestEnv.
 */
import type { ModelPolicy } from "../entitlement/schema.js";
import type { ChooseModelResult } from "./choose-model.js";
import { isAllowed } from "./model-allowed.js";

/** Base URL là OpenAI chính chủ (không phải OpenRouter, 9Router, LiteLLM…). */
export function isOpenAiDirect(baseUrl: string | null | undefined): boolean {
  try {
    return new URL((baseUrl ?? "").trim()).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

/**
 * `transformRequestBody` của `@ai-sdk/openai-compatible`: body chat/completions ⇒ dạng OpenAI hiện hành.
 * `max_completion_tokens` được mọi model chat của OpenAI nhận, nên đổi cho tất cả (không phải đoán model nào cần).
 */
export function openAiBodyCompat(args: Record<string, unknown>): Record<string, unknown> {
  if (!("max_tokens" in args)) return args;
  const { max_tokens: maxTokens, ...rest } = args;
  if (maxTokens === undefined || maxTokens === null || "max_completion_tokens" in rest) return rest;
  return { ...rest, max_completion_tokens: maxTokens };
}

/** Id trần của OpenAI: bỏ tiền tố `openai/` và hậu tố biến thể của OpenRouter (`:batch`, `:online`…). */
export function openAiModelId(model: string): string {
  return model.trim().replace(/^openai\//i, "").replace(/:[^:/]+$/, "");
}

/**
 * Id ở DẠNG OPENROUTER (`openai/<id>`) để đối chiếu `model_policy` của gói (chính sách viết theo id OpenRouter), hoặc null nếu
 * id thuộc hãng khác (OpenAI không phục vụ được). Id trần (không có "/") coi là của OpenAI.
 */
export function openAiPolicyForm(model: string | null | undefined): string | null {
  const s = (model ?? "").trim();
  if (!s) return null;
  if (!s.includes("/")) return `openai/${s}`;
  return /^openai\//i.test(s) ? s : null;
}

/** Phần của `PurposeConfig` mà bộ chọn cần (khai tại chỗ để module không kéo cả config-store) */
export type DirectPurpose = { primary?: string; fallback?: readonly string[]; no_fallback?: boolean };

export type DirectChooseInput = {
  agentModel?: string | null;
  purpose?: DirectPurpose | null;
  policy?: ModelPolicy | null;
  cellDefault?: string | null;
};

type DirectSource = "agent" | "purpose_primary" | "purpose_fallback" | "cell_default";

/**
 * Cùng thứ tự `chooseModel` (agent → primary của mục đích → dự phòng → model của Providers) nhưng chỉ nhận id mà OpenAI phục vụ được
 * (id trần hoặc `openai/…`; `deepseek/…`, `google/…`, `qwen/…` bị bỏ qua), và đối chiếu `model_policy` theo dạng OpenRouter.
 * Trả id ở dạng OpenRouter; caller đổi sang id trần bằng `openAiModelId`.
 */
export function chooseOpenAiDirectModel(input: DirectChooseInput): ChooseModelResult {
  const tried: string[] = [];
  const steps: { model: string | null | undefined; source: DirectSource }[] = [
    { model: input.agentModel, source: "agent" },
    { model: input.purpose?.primary, source: "purpose_primary" },
    ...(input.purpose?.no_fallback ? [] : (input.purpose?.fallback ?? []).map((f) => ({ model: f, source: "purpose_fallback" as DirectSource }))),
    { model: input.cellDefault, source: "cell_default" },
  ];
  for (const s of steps) {
    const form = openAiPolicyForm(s.model);
    if (!form) continue;
    tried.push(form);
    if (isAllowed(form, input.policy)) return { ok: true, model: form, source: s.source };
  }
  return { ok: false, code: "model_not_allowed", tried };
}

/**
 * `fetch` cho lượt OpenAI trực tiếp: OpenAI trả 404 `model_not_found` (tài khoản chưa có quyền model của mục đích) ⇒ gọi lại ĐÚNG yêu cầu đó
 * một lần với model của trang Providers. Lỗi 404 của OpenAI tới ngay (không phải luồng SSE) nên đọc được trước khi stream bắt đầu.
 * Bỏ `reasoning_effort` nếu model dự phòng không phải model suy nghĩ (gpt-4.1 / gpt-4o trả 400 với tham số này).
 *
 * Thêm: OpenAI trả 400 `unsupported_parameter` / `unsupported_value` vì chính `reasoning_effort` (model suy nghĩ chưa thử đầu-cuối, mức không nhận) ⇒ gọi lại
 * CÙNG model một lần, bỏ tham số đó: lượt vẫn trả lời (mức suy nghĩ mặc định của OpenAI) thay vì lỗi.
 */
export function withOpenAiModelFallback(
  baseFetch: typeof globalThis.fetch,
  fallbackModel: string,
  onFallback?: (from: string, to: string) => void,
): typeof globalThis.fetch {
  return async (input, init) => {
    const res = await baseFetch(input, init);
    if ((res.status !== 404 && res.status !== 400) || typeof init?.body !== "string") return res;
    let sent: Record<string, unknown>;
    try {
      sent = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return res;
    }
    let code = "";
    let param = "";
    try {
      const e = ((await res.clone().json()) as { error?: { code?: unknown; param?: unknown } } | null)?.error;
      code = String(e?.code ?? "");
      param = String(e?.param ?? "");
    } catch {
      return res;
    }
    if (res.status === 400) {
      // tham số suy nghĩ bị từ chối ⇒ cùng model, bỏ reasoning_effort (chỉ khi lượt có gửi nó và lỗi chỉ đúng tham số đó)
      if (!("reasoning_effort" in sent) || param !== "reasoning_effort" || (code !== "unsupported_parameter" && code !== "unsupported_value")) return res;
      const { reasoning_effort: _dropped, ...rest } = sent;
      onFallback?.(`${String(sent.model)}+reasoning_effort`, String(sent.model));
      return baseFetch(input, { ...init, body: JSON.stringify(rest) });
    }
    if (!fallbackModel || sent.model === fallbackModel || code !== "model_not_found") return res;
    const retry: Record<string, unknown> = { ...sent, model: fallbackModel };
    if (!openAiSupportsReasoning(fallbackModel)) delete retry.reasoning_effort;
    onFallback?.(String(sent.model), fallbackModel);
    return baseFetch(input, { ...init, body: JSON.stringify(retry) });
  };
}

/** Model suy nghĩ của OpenAI (nhận `reasoning_effort`): o-series, gpt-5.x, gpt-6.x. `gpt-5-chat*` không suy nghĩ. */
export function openAiSupportsReasoning(modelId: string): boolean {
  const m = openAiModelId(modelId).toLowerCase();
  if (/chat/.test(m)) return false;
  return /^(o\d|gpt-5|gpt-6)/.test(m);
}

/** Mức của Cell ⇒ giá trị `reasoning_effort` OpenAI nhận (low | medium | high); off ⇒ không gửi; xhigh hạ về high. */
export function openAiReasoningEffort(effort: "off" | "low" | "medium" | "high" | "xhigh"): "low" | "medium" | "high" | undefined {
  if (effort === "off") return undefined;
  return effort === "xhigh" ? "high" : effort;
}
