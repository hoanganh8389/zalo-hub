import { env } from "../../config/env.js";
import { markOutboxFailed, markOutboxSent, NON_RETRYABLE_ATTEMPTS, type OutboxRow } from "../../hub-sink/outbox-store.js";
import { PROVIDER_PLANE_CONTRACT, PROVIDER_PLANE_CONTRACT_V11 } from "../entitlement/schema.js";
import { brainLogger } from "../log.js";
import type { LlmUsageEvent } from "./usage-event.js";
import type { ToolUsageEvent } from "./tool-usage.js";

const log = brainLogger("usage-batch");

/**
 * A3.4 (C-3) + PHASE-0.85 §Z4.3 (C85-2) - gom event `llm_usage`/`tool_usage` của outbox thành lô ≤ 200
 * và POST `<HUB>/zalo-hub/usage` (Bearer cell secret), TRỘN CẢ HAI LOẠI trong cùng lô (đúng C85-2: "Lô
 * có thể trộn llm_usage và tool_usage"). Outbox vẫn là nơi giữ bền (ghi trước, gửi sau): lô 5xx/mạng/429
 * ⇒ mọi dòng giữ `pending` + backoff; event bị Hub liệt kê trong `rejected` ⇒ dòng đó `dead` + log;
 * `accepted`/`duplicate` ⇒ `sent`. Route chưa có (404) cũng thử lại tới khi hết tuổi outbox - Hub B1
 * deploy sau cell không làm mất usage.
 */

export const USAGE_BATCH_MAX = 200;
const TIMEOUT_MS = 15_000;

type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string };

type UsageEvent = LlmUsageEvent | ToolUsageEvent;

export function usageUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-hub/usage`;
}

/** `event` là discriminator NỘI BỘ của outbox - `llm_usage` không có `type` trên wire (C-3), `tool_usage` giữ `type` (C85-2) */
function toWire(e: UsageEvent): Record<string, unknown> {
  const { event: _e, ...rest } = e;
  return rest;
}

async function failAll(rows: OutboxRow[], retryable: boolean, why: string): Promise<void> {
  for (const r of rows) await markOutboxFailed(r.id, retryable ? r.attempts + 1 : NON_RETRYABLE_ATTEMPTS, why);
}

/** Gửi các dòng outbox `llm_usage`. Trả số event Hub đã nhận (accepted + duplicate). Không ném. */
export async function sendUsageRows(rows: OutboxRow[], deps: Deps = {}): Promise<number> {
  let delivered = 0;
  for (let i = 0; i < rows.length; i += USAGE_BATCH_MAX) {
    delivered += await sendOneBatch(rows.slice(i, i + USAGE_BATCH_MAX), deps);
  }
  return delivered;
}

async function sendOneBatch(rows: OutboxRow[], deps: Deps): Promise<number> {
  if (rows.length === 0) return 0;
  const byRequest = new Map<string, OutboxRow>();
  for (const r of rows) byRequest.set((r.payload as unknown as UsageEvent).request_id, r);
  // Lô có tool_usage (§Z4.3, C85-2) ⇒ khai đúng 1.1; lô chỉ llm_usage (C-3) giữ nguyên 1.0 như trước.
  const hasToolUsage = rows.some((r) => r.event === "tool_usage");
  const body = {
    contract: hasToolUsage ? PROVIDER_PLANE_CONTRACT_V11 : PROVIDER_PLANE_CONTRACT,
    cell_id: env.CELL_ID,
    events: rows.map((r) => toWire(r.payload as unknown as UsageEvent)),
  };
  let res: Response;
  try {
    res = await (deps.fetch ?? globalThis.fetch)(usageUrl(deps.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${deps.cellSecret ?? env.CELL_SECRET}`,
        "x-bizcity-cell-id": env.CELL_ID,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    await failAll(rows, true, `transport: ${err instanceof Error ? err.message : String(err)}`);
    log.warn({ events: rows.length }, "Gửi lô usage lỗi mạng - giữ lại, thử sau");
    return 0;
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; accepted?: number; duplicate?: number; rejected?: { request_id?: string; reason?: string }[]; code?: string } | null;
  // 5xx / 429 / 408 / 404 (route Hub chưa có) / 401 (secret đang xoay) ⇒ cả lô thử lại
  if (res.status >= 500 || [401, 404, 408, 429].includes(res.status)) {
    await failAll(rows, true, `hub ${res.status}`);
    log.warn({ status: res.status, events: rows.length }, "Hub chưa nhận lô usage - giữ lại, thử sau");
    return 0;
  }
  if (res.status >= 400 || !json || json.ok !== true) {
    await failAll(rows, false, `hub ${res.status} ${json?.code ?? ""}`.trim());
    log.error({ status: res.status, code: json?.code, events: rows.length }, "Hub từ chối cả lô usage - event chết");
    return 0;
  }
  const rejected = new Map<string, string>();
  for (const r of json.rejected ?? []) if (r?.request_id) rejected.set(String(r.request_id), String(r.reason ?? "rejected"));
  let delivered = 0;
  for (const [rid, row] of byRequest) {
    const why = rejected.get(rid);
    if (why) {
      await markOutboxFailed(row.id, NON_RETRYABLE_ATTEMPTS, `rejected: ${why}`);
      log.error({ requestId: rid, reason: why }, "Hub từ chối một event usage - event chết");
    } else {
      await markOutboxSent(row.id);
      delivered++;
    }
  }
  return delivered;
}
