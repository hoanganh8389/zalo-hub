import { createHash } from "node:crypto";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import type { HubEvent } from "./events.js";

const log = createLogger("hub-client");

/**
 * Lời gọi HTTP cell → Hub cho `/zalo-personal-bridge/inbound` (01 §5.3). Hub
 * nhận diện cell qua **cell secret** (Bearer), không qua header tự khai; header
 * tenant kèm theo để Hub relay tới đúng `callback_url`.
 *
 * Tiêm được `fetch` để test không chạm mạng và để `mock-hub` chạy in-process.
 */

export type HubFetch = typeof fetch;

export type HubClientOptions = {
  baseUrl?: string;
  cellSecret?: string;
  fetchImpl?: HubFetch;
  timeoutMs?: number;
};

export class HubClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "HubClientError";
  }
}

export function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

export function inboundUrl(baseUrl = env.HUB_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/zalo-personal-bridge/inbound`;
}

/**
 * URL theo event: `supersede_notify` đi route riêng `/superseded` của Hub
 * (parity zca `wpSink.postSuperseded`, Hub đọc `superseded_account_id`), mọi
 * event khác đi `/inbound` với trường `event`.
 */
export function eventUrl(event: HubEvent["event"], baseUrl = env.HUB_BASE_URL): string {
  // PHASE-0.87 SEAM-3/SEAM-7: hai route riêng của Hub (Bearer cell secret như /inbound)
  const root = baseUrl.replace(/\/+$/, "");
  if (event === "twin_agent_turn_complete") return `${root}/zalo-hub/turn-complete`;
  if (event === "owner_capture") return `${root}/zalo-hub/owner-capture`;
  if (event === "deep_analysis_job") return `${root}/zalo-hub/deep-analysis`;
  if (event === "channel_record") return `${root}/zalo-hub/channel-record`; // [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B12
  if (event === "cell_output_ready") return `${root}/zalo-hub/cell-output-ready`;
  if (event === "bizcity_touch") return `${root}/zalo-hub/touch`; // [2026-11-26 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-3
  if (event === "job_event") return `${root}/zalo-hub/job-event`; // [2026-10-17 02:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 // [2026-10-14 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B8
  const base = inboundUrl(baseUrl);
  return event === "supersede_notify" ? base.replace(/\/inbound$/, "/superseded") : base;
}

/**
 * Gửi MỘT event. Ném `HubClientError` với `retryable` để outbox quyết định
 * thử lại: 5xx/429/mạng = thử lại; 4xx khác = dead ngay (Hub từ chối hợp đồng,
 * thử thêm cũng vậy). WP nhận event lạ trả 200 `{ok:true, ignored:true}` -
 * coi là đã gửi.
 */
/** owner-capture@1 and deep-analysis-job@1 have no `event` field on the wire (fixture bodies); every other event keeps it */
export function wireBody(event: HubEvent): unknown {
  if (event.event === "owner_capture" || event.event === "deep_analysis_job" || event.event === "bizcity_touch") { // PHASE-018: thân touch đúng hợp đồng bizcity_touch@1, không có `event`
    const { event: _e, ...body } = event;
    return body;
  }
  return event;
}

/** W3C traceparent ổn định theo eventId (gửi lại cùng trace) + khoá chống trùng của Hub. */
export function touchHeaders(event: Extract<HubEvent, { event: "bizcity_touch" }>, accountId: string): Record<string, string> {
  const h = createHash("sha256").update(event.eventId).digest("hex");
  return {
    "x-bizcity-account-id": accountId,
    "x-bizcity-contract": "bizcity_touch@1",
    "idempotency-key": `${event.docKey}|${event.version}`,
    traceparent: `00-${h.slice(0, 32)}-${h.slice(32, 48)}-01`,
  };
}

export async function postHubEvent(
  event: HubEvent,
  tenant: { keyId: number; clientInstanceId: string; accountId?: string },
  options: HubClientOptions = {},
): Promise<{ status: number; body: unknown }> {
  const url = eventUrl(event.event, options.baseUrl);
  const secret = options.cellSecret ?? env.CELL_SECRET;
  const f = options.fetchImpl ?? fetch;
  const traceId = "trace_id" in event && typeof event.trace_id === "string" ? event.trace_id : hashIdentifier(JSON.stringify(event));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), options.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
        "x-bizcity-key-id": String(tenant.keyId),
        "x-bizcity-client-instance": tenant.clientInstanceId,
        "x-bizcity-cell-id": env.CELL_ID,
        "x-correlation-id": traceId,
        // Hub đọc `body.request_id` HOẶC header này (01 §5.3) để gắn
        // X-BizCity-Request-Id khi relay - cell không có request_id riêng
        // nên dùng trace_id/hash event, ổn định qua các lần thử lại.
        "x-bizcity-request-id": traceId,
        // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5 — bizcity_touch@1: thân không mang id nội bộ ⇒ Hub tra số bằng header (router PHASE-0.3 H2)
        ...(event.event === "bizcity_touch" ? touchHeaders(event, tenant.accountId ?? "") : {}),
      },
      body: JSON.stringify(wireBody(event)),
      signal: ctl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw new HubClientError(`transport: ${err instanceof Error ? err.message : String(err)}`, 0, true);
  }
  clearTimeout(timer);

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status >= 500 || res.status === 429 || res.status === 408) {
    // [2026-10-09 04:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-OUTBOX-503 — kèm `code` của Hub khi có (trước đây chỉ "hub 500": không biết lỗi từ relay hay hạ tầng); body không được log
    const code5 = body && typeof body === "object" ? String((body as { code?: unknown }).code ?? "") : "";
    throw new HubClientError(`hub ${res.status} ${code5}`.trim(), res.status, true);
  }
  if (res.status >= 400) {
    // Không log body (có thể chứa nội dung); mã lỗi là đủ để chẩn đoán
    const code = body && typeof body === "object" ? String((body as { code?: unknown }).code ?? "") : "";
    log.warn({ event: event.event, status: res.status, code, keyIdHash: hashIdentifier(String(tenant.keyId)) }, "Hub từ chối event");
    throw new HubClientError(`hub ${res.status} ${code}`.trim(), res.status, false);
  }
  const ok = !(body && typeof body === "object" && ((body as { ok?: unknown }).ok === false || (body as { accepted?: unknown }).accepted === false));
  if (!ok) throw new HubClientError("hub rejected", res.status, false);
  return { status: res.status, body };
}
