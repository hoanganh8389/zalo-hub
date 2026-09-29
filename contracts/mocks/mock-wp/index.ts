import { Hono } from "hono";

/**
 * mock-wp (P-2): site WP giả nhận callback mà Hub relay
 * `POST /wp-json/bizcity-channel/v1/zalo-bridge/inbound` (và `/session-event`).
 * Ghi lại MỌI event (kể cả lạ) để test đối chiếu; event lạ trả
 * `200 {ok:true, ignored:true}` (01 §5.3 - tương thích tiến).
 *
 * `callbackToken` rỗng = nhận mọi Bearer (dev). Có = sai token ⇒ 401.
 * Thuần Hono: test gọi `app.request()`, runner `scripts/mock-wp.ts` mở cổng.
 */

export type MockWpOptions = {
  callbackToken?: string;
  /** Mặc định `/wp-json/bizcity-channel/v1/zalo-bridge` */
  basePath?: string;
  knownEvents?: string[];
};

export type RecordedWpEvent = {
  seq: number;
  receivedAt: string;
  route: "inbound" | "session-event";
  event: string;
  ignored: boolean;
  headers: {
    managed_bridge: string;
    correlation_id: string;
    request_id: string;
    token_present: boolean;
  };
  body: Record<string, unknown> | null;
};

export type MockWp = {
  app: Hono;
  options: MockWpOptions;
  events(): RecordedWpEvent[];
  reset(): void;
};

export const DEFAULT_KNOWN_EVENTS = [
  "inbound_forward",
  "bot_reply",
  "thread_state",
  "supersede_notify",
  "memory_upsert",
  "tenant_deleted",
  "session_superseded",
  "session_event",
];

export function buildMockWp(init: MockWpOptions = {}): MockWp {
  const options: MockWpOptions = { basePath: "/wp-json/bizcity-channel/v1/zalo-bridge", ...init };
  const known = new Set(options.knownEvents ?? DEFAULT_KNOWN_EVENTS);
  let recorded: RecordedWpEvent[] = [];
  let seq = 0;

  const app = new Hono();

  app.get("/received", (c) => c.json({ ok: true, events: recorded }));
  app.delete("/received", (c) => {
    recorded = [];
    return c.json({ ok: true });
  });

  app.post(`${options.basePath}/:route{inbound|session-event}`, async (c) => {
    const route = c.req.param("route") as "inbound" | "session-event";
    const auth = c.req.header("authorization") ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (options.callbackToken && given !== options.callbackToken) {
      return c.json({ ok: false, code: "unauthorized", error: "unauthorized" }, 401);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const event = body && typeof body.event === "string" ? body.event : route === "inbound" ? "inbound_forward" : "session_event";
    const ignored = !known.has(event);
    recorded.push({
      seq: ++seq,
      receivedAt: new Date().toISOString(),
      route,
      event,
      ignored,
      headers: {
        managed_bridge: c.req.header("x-bizcity-managed-bridge") ?? "",
        correlation_id: c.req.header("x-correlation-id") ?? "",
        request_id: c.req.header("x-bizcity-request-id") ?? "",
        token_present: given !== "",
      },
      body,
    });
    return c.json(ignored ? { ok: true, ignored: true } : { ok: true });
  });

  app.all("*", (c) => c.json({ ok: false, code: "not_found" }, 404));

  return {
    app,
    options,
    events: () => recorded.slice(),
    reset: () => {
      recorded = [];
    },
  };
}
