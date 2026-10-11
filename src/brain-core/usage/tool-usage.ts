import { env } from "../../config/env.js";
import { getDb, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { emitHubEvent } from "../../hub-sink/hub-sink.js";
import { addSpend } from "../entitlement/spend-counter.js";
import { peekSnapshot } from "../entitlement/store.js";
import { brainLogger } from "../log.js";
import { addUnits } from "./counters.js";
import { dayKey } from "./day-key.js";

const log = brainLogger("tool-usage");

/**
 * Sổ vận hành theo lượt/tool (PHASE-0.85 §Z4.2, S85-A5/A6/C85-2) - MỘT hàm chung cho mọi tool
 * media/search: ghi 1 dòng `tool_usage` (mọi tenant, kể cả chủ cell - sổ vận hành nội bộ) + 1 event
 * Hub `tool_usage` (chỉ tenant > 0, KHÔNG BAO GIỜ kèm `thread_id`/nội dung - R-B2B2C).
 *
 * `callId` thay "stepIndex" trong phác thảo gốc của tài liệu: AI SDK đã cấp sẵn `toolCallId` DUY NHẤT
 * cho mỗi lần model gọi tool (kể cả nhiều lần cùng tool trong một lượt nhiều step) - dùng thẳng giá
 * trị đó cho `request_id` tránh phải luồn một bộ đếm step qua toàn bộ `agent-loop.ts` (rủi ro cao hơn
 * lợi ích, vì `tools` của AI SDK được dựng MỘT LẦN cho cả lượt streamText, không phải mỗi step - một
 * số step đọc lại `ctx.stepIndex` tại thời điểm build sẽ luôn thấy cùng một giá trị, không tăng lên
 * theo step thật). Tool không chạy trong lượt agent (STT tin thoại đến, sidecar đọc ảnh) tự đặt
 * `callId` sao cho duy nhất theo lời gọi (vd id tin nhắn).
 */

export type Unit = "image" | "char" | "second" | "track" | "query" | "run" | "item";

export type ToolUsageInput = {
  tenantId: number;
  accountId: string;
  threadId?: string;
  turnId?: number;
  callId: string;
  tool: string;
  provider: string;
  model?: string;
  unit: Unit;
  units: number;
  providerCostUsd: number | null;
  latencyMs: number;
  ok: boolean;
  errorCode?: string;
};

export type ToolUsagePurpose = "tool" | "stt";

/** C85-2 - event gửi Hub CÙNG LÔ với `llm_usage` (`batch-sender.ts` gộp cả hai loại `event`). */
export type ToolUsageEvent = {
  /** Discriminator NỘI BỘ của outbox/hub-sink (`row.event`) - KHÔNG lên wire, `toWire()` bóc trước khi gửi. */
  event: "tool_usage";
  /** Discriminator TRÊN WIRE theo C85-2 (`type`) - Hub phân biệt `tool_usage` với `llm_usage` (vắng `type`) bằng field này. */
  type: "tool_usage";
  request_id: string;
  key_id: number;
  account_id: number | string;
  service: "zalo_hub";
  purpose: ToolUsagePurpose;
  tool: string;
  provider: string;
  model: string;
  unit: Unit;
  units: number;
  provider_cost_usd: number | null;
  tokens_prompt: number;
  tokens_completion: number;
  latency_ms: number;
  is_error: boolean;
  error_code: string;
  ts: string;
};

export function toolUsageRequestId(tenantId: number, accountId: string, turnId: number | undefined, callId: string, tool: string): string {
  return `zh-${tenantId}-${accountId}-${turnId ?? "x"}-${callId}-${tool}`;
}

function buildToolUsageEvent(u: ToolUsageInput, requestId: string, at: Date): ToolUsageEvent {
  return {
    event: "tool_usage",
    type: "tool_usage",
    request_id: requestId,
    key_id: u.tenantId,
    account_id: /^\d{1,15}$/.test(u.accountId) ? Number(u.accountId) : u.accountId,
    service: "zalo_hub",
    purpose: u.tool === "stt" ? "stt" : "tool",
    tool: u.tool,
    provider: u.provider,
    model: u.model ?? "",
    unit: u.unit,
    units: u.units,
    provider_cost_usd: u.providerCostUsd,
    tokens_prompt: 0,
    tokens_completion: 0,
    latency_ms: Math.max(0, Math.round(u.latencyMs)),
    is_error: !u.ok,
    error_code: u.errorCode ?? "",
    ts: at.toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/**
 * Ghi MỘT lời gọi nhà cung cấp. Idempotent theo `request_id` (INSERT OR IGNORE) - gọi lại (retry ở
 * caller sau lỗi mạng giữa chừng) không nhân đôi dòng, không cộng units hai lần.
 *
 * KHÔNG throw: usage hỏng không được làm hỏng lượt agent đã trả lời (cùng nguyên tắc `recordLlmUsage`).
 */
export async function recordToolUsage(u: ToolUsageInput): Promise<void> {
  const requestId = toolUsageRequestId(u.tenantId, u.accountId, u.turnId, u.callId, u.tool);
  const now = new Date();
  const tz = u.tenantId > 0 ? (peekSnapshot(u.tenantId)?.tz ?? env.USAGE_TZ) : env.USAGE_TZ;
  const day = dayKey(now, tz);

  try {
    const db = getDb();
    const r = await db.run(
      upsertSql({ table: "tool_usage", insert: ["request_id", "tenant_id", "account_id", "thread_id", "turn_id", "step", "tool", "provider", "model", "unit", "units", "latency_ms", "ok", "error_code", "provider_cost_usd", "day", "created_at"], conflict: ["request_id"] }, db.dialect),
      [requestId, u.tenantId, u.accountId, u.threadId ?? null, u.turnId ?? null, u.callId, u.tool, u.provider, u.model ?? null, u.unit, u.units, Math.max(0, Math.round(u.latencyMs)), u.ok ? 1 : 0, u.errorCode ?? null, u.providerCostUsd, day, nowIso()],
    );
    if (r.changes === 0) {
      log.debug({ requestId }, "tool_usage đã có dòng này (gọi lại cùng request_id) - bỏ qua");
      return; // đã ghi ở lần gọi trước - không cộng lại counters/spend/event
    }
  } catch (err) {
    log.error({ err, requestId }, "Không ghi được tool_usage");
  }

  if (u.tenantId <= 0) return; // sổ vận hành của chủ cell dừng ở đây - không counters/spend/event (những thứ đó là cơ chế THEO TENANT)

  await addUnits({ tenantId: u.tenantId, tool: u.tool, units: u.units, isError: !u.ok, now, tz });
  if (typeof u.providerCostUsd === "number") addSpend(u.tenantId, u.providerCostUsd);
  await emitHubEvent(u.accountId, buildToolUsageEvent(u, requestId, now));
}

/**
 * Bọc một lời gọi nhà cung cấp: đo thời gian, ghi usage cả khi lỗi (`units:0`), NÉM LẠI lỗi gốc cho
 * caller xử lý như trước (không nuốt lỗi - `meterTool` chỉ thêm phép đo, không đổi luồng lỗi).
 */
export async function meterTool<T>(
  meta: Omit<ToolUsageInput, "latencyMs" | "ok" | "units" | "providerCostUsd" | "errorCode">,
  call: () => Promise<{ value: T; units: number; providerCostUsd: number | null; model?: string; provider?: string }>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const { value, units, providerCostUsd, model, provider } = await call();
    // `provider` ghi đè được: tool đọc/search có CHUỖI nhà cung cấp fallback, provider THẬT đã trả
    // kết quả chỉ biết được SAU khi gọi xong (vd web-search-tool.ts: brave hay duckduckgo mới thắng).
    await recordToolUsage({ ...meta, provider: provider ?? meta.provider, model: model ?? meta.model, units, providerCostUsd, latencyMs: Date.now() - startedAt, ok: true });
    return value;
  } catch (err) {
    await recordToolUsage({
      ...meta,
      units: 0,
      providerCostUsd: null,
      latencyMs: Date.now() - startedAt,
      ok: false,
      errorCode: err instanceof Error ? err.constructor.name || "error" : "error",
    });
    throw err;
  }
}
