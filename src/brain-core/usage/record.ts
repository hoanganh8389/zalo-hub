import { emitHubEvent, isHubAccount } from "../../hub-sink/hub-sink.js";
import { addSpend } from "../entitlement/spend-counter.js";
import { brainLogger } from "../log.js";
import type { UsageReading } from "./read-usage.js";
import { buildLlmUsageEvent } from "./usage-event.js";

const log = brainLogger("usage");

/**
 * A3.3 - chốt usage của MỘT lời gọi do cell khởi tạo cho tenant: cộng chi tiêu cục bộ (A2.5) và ghi event `llm_usage`
 * (C-3) vào outbox. Cell-local (tenant 0) ⇒ không làm gì. Không ném: usage hỏng không được làm hỏng lượt đã trả lời.
 */
export async function recordLlmUsage(i: {
  tenantId: number;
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
  /** BC-17: lượt web (TwinChat, Twin GPT) */
  channel?: "web";
}): Promise<void> {
  if (i.tenantId <= 0) return;
  try {
    addSpend(i.tenantId, i.usage?.cost_usd ?? 0);
    if (!isHubAccount(i.accountId)) return;
    await emitHubEvent(
      i.accountId,
      buildLlmUsageEvent({
        keyId: i.tenantId,
        accountId: i.accountId,
        turnId: i.turnId,
        step: i.step,
        purpose: i.purpose,
        provider: i.provider,
        model: i.model,
        usage: i.usage,
        latencyMs: i.latencyMs,
        isError: i.isError,
        errorCode: i.errorCode,
        finishReason: i.finishReason,
        stream: i.stream,
        channel: i.channel,
      }),
    );
  } catch (err) {
    log.warn({ tenantId: i.tenantId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được usage của lời gọi");
  }
}

/**
 * A3.5 - usage của lời gọi KHÔNG thuộc lượt tin nhắn (tóm tắt, Thử bot, lịch hẹn): cùng event C-3, `turn` là id lượt nếu có,
 * không thì mốc ms (duy nhất đủ dùng cho `request_id`). `steps` = các step AI SDK (đọc `providerMetadata` qua read-usage).
 */
export async function recordSideCallUsage(i: {
  tenantId: number;
  accountId: string;
  purpose: "summary" | "test_turn" | "scheduled" | "vision" | "embeddings";
  model: string;
  usage: Partial<UsageReading> | null;
  startedAt: number;
  turnId?: number;
  isError?: boolean;
  errorCode?: string;
  provider?: string;
}): Promise<void> {
  await recordLlmUsage({
    tenantId: i.tenantId,
    accountId: i.accountId,
    turnId: i.turnId && i.turnId > 0 ? i.turnId : i.startedAt,
    purpose: i.purpose,
    provider: i.provider ?? "openrouter",
    model: i.model,
    usage: i.usage,
    latencyMs: Date.now() - i.startedAt,
    isError: i.isError,
    errorCode: i.errorCode,
  });
}
