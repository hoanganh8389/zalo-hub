import { env } from "../../config/env.js";
import { markOutboxFailed, markOutboxSent, NON_RETRYABLE_ATTEMPTS, type OutboxRow } from "../../hub-sink/outbox-store.js";
import { PROVIDER_PLANE_CONTRACT, PROVIDER_PLANE_CONTRACT_V11 } from "../entitlement/schema.js";
import { brainLogger } from "../log.js";
import type { LlmUsageEvent } from "./usage-event.js";
import type { ToolUsageEvent } from "./tool-usage.js";
import { applyHubCloses, type LedgerCloseEvent } from "../ledger/ledger-close.js"; // [2026-10-13 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8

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
/** [2026-10-13 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — lô mang trường sổ cái (billed_*, ledger_seq) hoặc ledger_close (fixture s107/usage-batch.v12.json) */
export const PROVIDER_PLANE_CONTRACT_V12 = "bizcity-provider-plane/1.2";

type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string };

type UsageEvent = LlmUsageEvent | ToolUsageEvent | LedgerCloseEvent;

/** Khoá ghép phản hồi `rejected[]` ↔ dòng outbox. ledger_close không có request_id trên wire ⇒ khoá nội bộ (không bao giờ khớp `rejected`). */
function rowKey(r: OutboxRow): string {
  const rid = (r.payload as { request_id?: unknown }).request_id;
  return typeof rid === "string" && rid ? rid : `outbox:${r.id}`;
}

/** Hợp đồng khai cho lô: 1.2 khi có trường sổ cái / ledger_close; còn lại như trước (1.1 khi có tool_usage, 1.0 khi chỉ llm_usage) */
export function batchContractOf(rows: OutboxRow[]): string {
  const v12 = rows.some((r) => r.event === "ledger_close" || typeof (r.payload as { ledger_seq?: unknown }).ledger_seq === "number");
  if (v12) return PROVIDER_PLANE_CONTRACT_V12;
  return rows.some((r) => r.event === "tool_usage") ? PROVIDER_PLANE_CONTRACT_V11 : PROVIDER_PLANE_CONTRACT;
}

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

type BatchJson = { ok?: boolean; accepted?: number; duplicate?: number; rejected?: { request_id?: string; reason?: string }[]; code?: string; closes?: unknown };

async function postBatch(rows: OutboxRow[], contract: string, deps: Deps): Promise<{ res: Response; json: BatchJson | null }> {
  const body = { contract, cell_id: env.CELL_ID, events: rows.map((r) => toWire(r.payload as unknown as UsageEvent)) };
  const res = await (deps.fetch ?? globalThis.fetch)(usageUrl(deps.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${deps.cellSecret ?? env.CELL_SECRET}`,
      "x-bizcity-cell-id": env.CELL_ID,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { res, json: (await res.json().catch(() => null)) as BatchJson | null };
}

async function sendOneBatch(rows: OutboxRow[], deps: Deps): Promise<number> {
  if (rows.length === 0) return 0;
  const byRequest = new Map<string, OutboxRow>();
  for (const r of rows) byRequest.set(rowKey(r), r);
  // Lô có tool_usage (§Z4.3, C85-2) ⇒ khai đúng 1.1; lô chỉ llm_usage (C-3) giữ nguyên 1.0 như trước.
  // [2026-10-13 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — lô có trường sổ cái ⇒ 1.2. Hub 1.1 chỉ nhận chuỗi 1.0/1.1 (400 invalid_batch)
  // ⇒ gửi lại MỘT lần cùng các event dưới nhãn cũ: Hub cũ bỏ qua trường lạ, `ledger_close` (không request_id) về `rejected` với id rỗng - vô hại.
  // Nhờ vậy deploy cell trước Hub (62 §7) không làm chết usage.
  const contract = batchContractOf(rows);
  const legacy = rows.some((r) => r.event === "tool_usage") ? PROVIDER_PLANE_CONTRACT_V11 : PROVIDER_PLANE_CONTRACT;
  let res: Response;
  let json: BatchJson | null;
  try {
    ({ res, json } = await postBatch(rows, contract, deps));
    if (contract === PROVIDER_PLANE_CONTRACT_V12 && res.status === 400 && json?.code === "invalid_batch") {
      log.info({ events: rows.length }, "Hub chưa nhận bizcity-provider-plane/1.2 - gửi lại lô dưới nhãn 1.1");
      ({ res, json } = await postBatch(rows, legacy, deps));
    }
  } catch (err) {
    await failAll(rows, true, `transport: ${err instanceof Error ? err.message : String(err)}`);
    log.warn({ events: rows.length }, "Gửi lô usage lỗi mạng - giữ lại, thử sau");
    return 0;
  }
  // 5xx / 429 / 408 / 404 (route Hub chưa có) / 401 (secret đang xoay) ⇒ cả lô thử lại
  if (res.status >= 500 || [401, 404, 408, 429].includes(res.status)) {
    // [2026-10-09 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-OUTBOX-503 — ghi cả `code` của Hub khi có (trước đây chỉ "hub 503": không phân biệt được `usage_store_unavailable` của relay với lỗi tầng hạ tầng)
    await failAll(rows, true, `hub ${res.status} ${json?.code ?? ""}`.trim());
    log.warn({ status: res.status, code: json?.code, events: rows.length }, "Hub chưa nhận lô usage - giữ lại, thử sau");
    return 0;
  }
  if (res.status >= 400 || !json || json.ok !== true) {
    await failAll(rows, false, `hub ${res.status} ${json?.code ?? ""}`.trim());
    log.error({ status: res.status, code: json?.code, events: rows.length }, "Hub từ chối cả lô usage - event chết");
    return 0;
  }
  // [2026-10-13 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — Hub đối soát chốt ngày ⇒ hub_ack_at + hub_status (Hub 1.1: không có `closes`, bỏ qua)
  if (json.closes !== undefined) await applyHubCloses(json.closes).catch((err) => log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không ghi được phản hồi đối soát chốt ngày"));
  const rejected = new Map<string, string>();
  for (const r of json.rejected ?? []) if (r?.request_id) rejected.set(String(r.request_id), String(r.reason ?? "rejected"));
  let delivered = 0;
  for (const [rid, row] of byRequest) {
    const why = rejected.get(rid);
    if (why) {
      await markOutboxFailed(row.id, NON_RETRYABLE_ATTEMPTS, `rejected: ${why}`);
      // [2026-10-13 02:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B14 — tool MCP chưa có đơn giá ở Hub: đã biết, không phải sự cố (hàng sổ vẫn ở cell)
      // [2026-10-25 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-H1 — the Hub has no price for the cell's own units "ocr" / "video_read" yet (0.138 slug ocr_vision): known, the cell ledger row stays
      const hubTool = String((row.payload as { tool?: unknown }).tool ?? "");
      if (why === "unknown_tool" && ((row.payload as { tool_kind?: unknown }).tool_kind === "mcp" || hubTool === "ocr" || hubTool === "video_read")) log.info({ requestId: rid }, "Hub chưa định giá tool MCP này - event bỏ, hàng sổ giữ");
      else log.error({ requestId: rid, reason: why }, "Hub từ chối một event usage - event chết");
    } else {
      await markOutboxSent(row.id);
      delivered++;
    }
  }
  return delivered;
}
