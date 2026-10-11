import type { UsageReading } from "./read-usage.js";

/**
 * C-3 - một event usage do CELL khởi tạo (01 §C-3). `request_id` duy nhất toàn cục: `zh-<key>-<account>-<turn>-<step>`
 * (step 0 = cả lượt). Đi outbox như mọi event, gửi theo lô bởi `batch-sender.ts`.
 */
// PHASE-0.87 BC-17 (NV-5): `chat_web` = lượt TwinChat / Twin GPT, `f2_api` = F2 (Hub HB-6 nhận cả hai)
export type UsagePurpose = "bot_zalo" | "summary" | "vision" | "test_turn" | "scheduled" | "embeddings" | "chat_web" | "f2_api";

export type LlmUsageEvent = {
  event: "llm_usage";
  request_id: string;
  key_id: number;
  account_id: number | string;
  service: "zalo_hub";
  purpose: UsagePurpose;
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  cost_usd: number;
  latency_ms: number;
  is_error: boolean;
  error_code: string;
  finish_reason: string;
  stream: boolean;
  ts: string;
  /** BC-17: "web" cho lượt web (Hub cho phép thiếu account_id khi channel=web); vắng = Zalo */
  channel?: "web";
};

export function usageRequestId(keyId: number, accountId: string, turnId: number | string, step = 0): string {
  return `zh-${keyId}-${accountId}-${turnId}-${step}`;
}

const PURPOSES: readonly string[] = ["bot_zalo", "summary", "vision", "test_turn", "scheduled", "embeddings", "chat_web", "f2_api"];

export function buildLlmUsageEvent(i: {
  keyId: number;
  accountId: string;
  turnId: number | string;
  step?: number;
  purpose: string;
  provider: string;
  model: string;
  usage: Partial<UsageReading> | null;
  latencyMs: number;
  isError?: boolean;
  errorCode?: string;
  finishReason?: string;
  stream?: boolean;
  at?: Date;
  channel?: "web";
}): LlmUsageEvent {
  const u = i.usage ?? {};
  return {
    event: "llm_usage",
    request_id: usageRequestId(i.keyId, i.accountId, i.turnId, i.step ?? 0),
    key_id: i.keyId,
    account_id: /^\d{1,15}$/.test(i.accountId) ? Number(i.accountId) : i.accountId,
    service: "zalo_hub",
    purpose: (PURPOSES.includes(i.purpose) ? i.purpose : "bot_zalo") as UsagePurpose,
    provider: i.provider,
    model: i.model,
    prompt_tokens: u.prompt_tokens ?? 0,
    completion_tokens: u.completion_tokens ?? 0,
    cached_tokens: u.cached_tokens ?? 0,
    reasoning_tokens: u.reasoning_tokens ?? 0,
    cost_usd: u.cost_usd ?? 0,
    latency_ms: Math.max(0, Math.round(i.latencyMs)),
    is_error: Boolean(i.isError),
    error_code: i.errorCode ?? "",
    finish_reason: i.finishReason ?? (i.isError ? "error" : "stop"),
    stream: i.stream ?? true,
    ts: (i.at ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    ...(i.channel ? { channel: i.channel } : {}),
  };
}
