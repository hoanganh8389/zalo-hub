import type { MetadataExtractor } from "@ai-sdk/openai-compatible";

/**
 * A3.1 (C-3) - đọc `usage` THẬT của OpenRouter ở chunk SSE cuối: `cost` (USD), `prompt_tokens_details.cached_tokens`,
 * `completion_tokens_details.reasoning_tokens`. `@ai-sdk/openai-compatible` chỉ đưa token ra `usage` chuẩn và bỏ `cost`,
 * nên cắm một `metadataExtractor` vào provider: nó thấy từng chunk thô và trả kết quả vào `providerMetadata[BRAIN_USAGE_KEY]`
 * của mỗi step. Không đổi request, không đọc body lần hai.
 */

export const BRAIN_USAGE_KEY = "brainCore";

export type UsageReading = {
  cost_usd: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
};

type RawUsage = {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  cost?: unknown;
  prompt_tokens_details?: { cached_tokens?: unknown } | null;
  completion_tokens_details?: { reasoning_tokens?: unknown } | null;
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** `usage` thô của OpenAI/OpenRouter → UsageReading; không có `usage` ⇒ null */
export function readRawUsage(usage: unknown): UsageReading | null {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as RawUsage;
  const cost = typeof u.cost === "number" || typeof u.cost === "string" ? num(u.cost) : null;
  return {
    cost_usd: cost,
    prompt_tokens: num(u.prompt_tokens),
    completion_tokens: num(u.completion_tokens),
    cached_tokens: num(u.prompt_tokens_details?.cached_tokens),
    reasoning_tokens: num(u.completion_tokens_details?.reasoning_tokens),
  };
}

function toMetadata(r: UsageReading | null) {
  if (!r) return undefined;
  return { [BRAIN_USAGE_KEY]: { ...r } };
}

/** Extractor cắm vào `createOpenAICompatible({ metadataExtractor })` */
export const usageMetadataExtractor: MetadataExtractor = {
  extractMetadata: async ({ parsedBody }) => toMetadata(readRawUsage((parsedBody as { usage?: unknown } | null)?.usage)),
  createStreamExtractor: () => {
    let last: UsageReading | null = null;
    return {
      processChunk(chunk: unknown) {
        const u = (chunk as { usage?: unknown } | null)?.usage;
        if (u) last = readRawUsage(u) ?? last;
      },
      buildMetadata: () => toMetadata(last),
    };
  },
};

/** UsageReading của một step (hoặc kết quả) từ `providerMetadata`; không có ⇒ null */
export function usageFromMetadata(providerMetadata: unknown): UsageReading | null {
  const m = (providerMetadata as Record<string, unknown> | null | undefined)?.[BRAIN_USAGE_KEY];
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  return {
    cost_usd: typeof r.cost_usd === "number" ? r.cost_usd : null,
    prompt_tokens: num(r.prompt_tokens),
    completion_tokens: num(r.completion_tokens),
    cached_tokens: num(r.cached_tokens),
    reasoning_tokens: num(r.reasoning_tokens),
  };
}

/** Cộng dồn qua mọi step của lượt. `cost_usd` null khi KHÔNG step nào báo cost (provider không phải OpenRouter). */
export function sumUsage(steps: readonly { providerMetadata?: unknown }[]): UsageReading & { steps_with_cost: number } {
  const out = { cost_usd: null as number | null, prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, reasoning_tokens: 0, steps_with_cost: 0 };
  for (const s of steps) {
    const r = usageFromMetadata(s.providerMetadata);
    if (!r) continue;
    out.prompt_tokens += r.prompt_tokens;
    out.completion_tokens += r.completion_tokens;
    out.cached_tokens += r.cached_tokens;
    out.reasoning_tokens += r.reasoning_tokens;
    if (r.cost_usd !== null) {
      out.cost_usd = (out.cost_usd ?? 0) + r.cost_usd;
      out.steps_with_cost++;
    }
  }
  if (out.cost_usd !== null) out.cost_usd = Math.round(out.cost_usd * 1e6) / 1e6;
  return out;
}

/**
 * [2026-10-13 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30 (G1) — usage của một lượt HỎNG: cộng các bước đã xong (`stepSink` của agent-loop).
 * Ưu tiên số thô của provider (`providerMetadata`, có cả `cost`); thiếu (không có extractor) thì lấy token chuẩn của AI SDK (`step.usage`) - không có cost ⇒ để
 * `recordLlmUsage` định giá theo bảng giá. Không có bước nào / toàn số 0 ⇒ null (không có gì đã đốt để ghi).
 */
export function partialUsageOfSteps(steps: readonly { providerMetadata?: unknown; usage?: unknown }[] | null | undefined): Partial<UsageReading> | null {
  if (!steps || steps.length === 0) return null;
  const meta = sumUsage(steps);
  if (meta.prompt_tokens + meta.completion_tokens > 0) {
    return { cost_usd: meta.cost_usd, prompt_tokens: meta.prompt_tokens, completion_tokens: meta.completion_tokens, cached_tokens: meta.cached_tokens, reasoning_tokens: meta.reasoning_tokens };
  }
  let p = 0;
  let c = 0;
  let cached = 0;
  let reasoning = 0;
  for (const s of steps) {
    const u = (s.usage ?? null) as { inputTokens?: unknown; outputTokens?: unknown; inputTokenDetails?: { cacheReadTokens?: unknown }; outputTokenDetails?: { reasoningTokens?: unknown } } | null;
    if (!u) continue;
    p += num(u.inputTokens);
    c += num(u.outputTokens);
    cached += num(u.inputTokenDetails?.cacheReadTokens);
    reasoning += num(u.outputTokenDetails?.reasoningTokens);
  }
  if (p + c === 0) return null;
  return { cost_usd: meta.cost_usd, prompt_tokens: p, completion_tokens: c, cached_tokens: cached, reasoning_tokens: reasoning };
}
