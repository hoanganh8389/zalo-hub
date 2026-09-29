import { Hono } from "hono";

/**
 * mock-hub (P-2): Router Hub giả cho Track A/C.
 *
 *   - `POST {base}/zalo-personal-bridge/inbound`    - nhận mọi `event` của cell
 *     (Bearer = cell secret), ghi vào bộ nhớ, dedupe như Hub thật
 *     (inbound_forward: account+event+message_id; bot_reply: idempotency_key),
 *     có nút hỏng: `failRate` (⇒ 502), `outageUntil` (⇒ 503), `rejectEvents` (⇒ 400).
 *   - `POST {base}/zalo-personal-bridge/superseded` - route riêng của
 *     `supersede_notify` (parity zca `postSuperseded`).
 *   - `POST {base}/ai/openai/chat/completions`      - Branch 21 giả: kiểm Bearer
 *     cell secret + `X-BizCity-On-Behalf-Of` + `X-BizCity-Account`; `deniedKeys`
 *     ⇒ 403 WP_Error `{code:'on_behalf_denied', message, data:{status, reason, help_code}}`;
 *     còn lại trả OpenAI-compatible (SSE khi `stream:true`, có tool_call khi
 *     request có `tools` và nút `toolCall` bật, chunk `usage` cuối).
 *   - `GET {base}/ai/openai/models`.
 *   - `/__mock/*` - đọc/xoá event, đổi nút hỏng lúc chạy (cho CI track khác).
 *
 * Thuần Hono: test gọi `hub.app.request()` in-process (không mở cổng);
 * `scripts/mock-hub.ts` mở cổng `MOCK_HUB_PORT` (3990).
 * `now`/`random` tiêm được để test dùng thời gian giả + RNG cố định.
 */

export type MockHubToolCall = { name: string; arguments: Record<string, unknown> };

export type MockHubOptions = {
  /** Bearer mà cell phải gửi (mặc định `mock-cell-secret`) */
  cellSecret?: string;
  /** Gốc REST của Hub (mặc định `/wp-json/bizcity/v1`) */
  basePath?: string;
  /** Xác suất 0..1 trả 502 cho `/inbound` (vd 0.01) */
  failRate?: number;
  /** Epoch ms: khi `now() < outageUntil` mọi `/inbound` trả 503 (Hub tắt) */
  outageUntil?: number;
  /** Tên event bị từ chối 400 (Hub không nhận hợp đồng) */
  rejectEvents?: string[];
  /** key_id → reason: Branch 21 từ chối on-behalf 403 */
  deniedKeys?: Record<string, string>;
  /** Có tool_call trong câu trả lời khi request có `tools` */
  toolCall?: MockHubToolCall | null;
  replyText?: string;
  models?: string[];
  usage?: { prompt_tokens: number; completion_tokens: number };
  now?: () => number;
  random?: () => number;
};

export type RecordedHubEvent = {
  seq: number;
  receivedAt: string;
  route: "inbound" | "superseded";
  event: string;
  keyId: number | null;
  clientInstanceId: string;
  cellId: string;
  correlationId: string;
  requestId: string;
  duplicate: boolean;
  body: Record<string, unknown>;
};

export type RecordedChatRequest = {
  seq: number;
  receivedAt: string;
  keyId: string;
  accountId: string;
  cellId: string;
  stream: boolean;
  hasTools: boolean;
  model: string;
  denied: string | null;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};

export type MockHubStats = {
  inbound_total: number;
  inbound_ok: number;
  inbound_duplicate: number;
  inbound_400: number;
  inbound_401: number;
  inbound_502: number;
  inbound_503: number;
  superseded_ok: number;
  chat_total: number;
  chat_denied: number;
};

export type MockHub = {
  app: Hono;
  /** Đọc/ghi trực tiếp - handler đọc lúc mỗi request */
  options: MockHubOptions;
  setOptions(patch: Partial<MockHubOptions>): void;
  events(): RecordedHubEvent[];
  chatRequests(): RecordedChatRequest[];
  stats(): MockHubStats;
  reset(): void;
};

type SseChunk = Record<string, unknown> | "[DONE]";

const DEFAULT_MODELS = ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4"];
const DEFAULT_REPLY = "Dạ shop còn hàng ạ, anh/chị cần size nào?";
const DEFAULT_USAGE = { prompt_tokens: 120, completion_tokens: 18 };
const MESSAGE_ID_REQUIRED = new Set(["inbound_forward", "bot_reply"]);

function emptyStats(): MockHubStats {
  return {
    inbound_total: 0,
    inbound_ok: 0,
    inbound_duplicate: 0,
    inbound_400: 0,
    inbound_401: 0,
    inbound_502: 0,
    inbound_503: 0,
    superseded_ok: 0,
    chat_total: 0,
    chat_denied: 0,
  };
}

function bearerOf(auth: string | undefined): string {
  const h = auth ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

/** Chuỗi chunk SSE mà Branch 21 giả phát - cùng hình với fixture `openai.chat.stream` */
export function openaiStreamChunks(input: {
  model: string;
  text: string;
  toolCall: MockHubToolCall | null;
  usage: { prompt_tokens: number; completion_tokens: number };
  id?: string;
  created?: number;
}): SseChunk[] {
  const id = input.id ?? "gen-mock-1";
  const created = input.created ?? 1790000000;
  const base = { id, object: "chat.completion.chunk", created, model: input.model };
  const delta = (d: Record<string, unknown>, finish: string | null = null) => ({
    ...base,
    choices: [{ index: 0, delta: d, finish_reason: finish }],
  });
  const chunks: SseChunk[] = [delta({ role: "assistant", content: "" })];
  const cut = Math.max(1, Math.floor(input.text.length / 2));
  const parts = input.text.length > 1 ? [input.text.slice(0, cut), input.text.slice(cut)] : [input.text];
  for (const p of parts) if (p) chunks.push(delta({ content: p }));
  if (input.toolCall) {
    chunks.push(delta({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: input.toolCall.name, arguments: "" } }] }));
    chunks.push(delta({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(input.toolCall.arguments) } }] }));
  }
  chunks.push(delta({}, input.toolCall ? "tool_calls" : "stop"));
  chunks.push({
    ...base,
    choices: [],
    usage: { ...input.usage, total_tokens: input.usage.prompt_tokens + input.usage.completion_tokens },
  });
  chunks.push("[DONE]");
  return chunks;
}

/** Thân SSE dạng dây: `data: <json>\n\n` … `data: [DONE]\n\n` */
export function sseBody(chunks: SseChunk[]): string {
  return chunks.map((ch) => `data: ${typeof ch === "string" ? ch : JSON.stringify(ch)}\n\n`).join("");
}

export function sseResponse(chunks: SseChunk[]): Response {
  return new Response(sseBody(chunks), {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
  });
}

export function buildMockHub(init: MockHubOptions = {}): MockHub {
  const options: MockHubOptions = {
    cellSecret: "mock-cell-secret",
    basePath: "/wp-json/bizcity/v1",
    failRate: 0,
    rejectEvents: [],
    deniedKeys: {},
    toolCall: null,
    replyText: DEFAULT_REPLY,
    models: DEFAULT_MODELS,
    usage: DEFAULT_USAGE,
    ...init,
  };
  const now = () => (options.now ?? Date.now)();
  const random = () => (options.random ?? Math.random)();

  let events: RecordedHubEvent[] = [];
  let chats: RecordedChatRequest[] = [];
  let seen = new Set<string>();
  let stats = emptyStats();
  let seq = 0;

  const base = options.basePath!;
  const app = new Hono();

  const wpError = (code: string, message: string, status: 400 | 401 | 403 | 404 | 502 | 503, extra: Record<string, unknown> = {}) =>
    Response.json({ code, message, data: { status, ...extra } }, { status });

  // ── /__mock admin ──
  app.get("/__mock/events", (c) => c.json({ ok: true, events, chat_requests: chats, stats }));
  app.delete("/__mock/events", (c) => {
    reset();
    return c.json({ ok: true });
  });
  app.get("/__mock/options", (c) => c.json({ ok: true, options: publicOptions() }));
  app.put("/__mock/options", async (c) => {
    const patch = (await c.req.json().catch(() => null)) as Partial<MockHubOptions> | null;
    if (!patch || typeof patch !== "object") return c.json({ ok: false, code: "invalid_json" }, 400);
    setOptions(patch);
    return c.json({ ok: true, options: publicOptions() });
  });

  // ── cell → Hub: /inbound ──
  app.post(`${base}/zalo-personal-bridge/inbound`, async (c) => {
    stats.inbound_total++;
    if (options.outageUntil !== undefined && now() < options.outageUntil) {
      stats.inbound_503++;
      return wpError("hub_unavailable", "mock-hub: outage", 503);
    }
    if ((options.failRate ?? 0) > 0 && random() < (options.failRate ?? 0)) {
      stats.inbound_502++;
      return wpError("bad_gateway", "mock-hub: random 502", 502);
    }
    if (bearerOf(c.req.header("authorization")) !== options.cellSecret) {
      stats.inbound_401++;
      return wpError("cell_secret_invalid", "cell secret sai", 401);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const event = body && typeof body.event === "string" ? body.event : "";
    const accountId = Number(body?.account_id ?? 0);
    const keyRaw = (c.req.header("x-bizcity-key-id") ?? "").trim();
    if (!body || !event) {
      stats.inbound_400++;
      return wpError("invalid_payload", "thiếu event", 400);
    }
    if (!Number.isInteger(accountId) || accountId <= 0) {
      stats.inbound_400++;
      return wpError("invalid_payload", "account_id phải là số nguyên > 0", 400, { field: "account_id" });
    }
    if (!/^[1-9]\d*$/.test(keyRaw)) {
      stats.inbound_400++;
      return wpError("tenant_missing", "thiếu X-BizCity-Key-Id", 400);
    }
    if ((options.rejectEvents ?? []).includes(event)) {
      stats.inbound_400++;
      return wpError("event_rejected", `mock-hub từ chối event ${event}`, 400, { event });
    }
    if (MESSAGE_ID_REQUIRED.has(event) && !(typeof body.message_id === "string" && body.message_id)) {
      stats.inbound_400++;
      return wpError("message_id_required", `${event} cần message_id`, 400, { event });
    }
    const dedupeKey =
      event === "bot_reply" && typeof body.idempotency_key === "string"
        ? `idem|${body.idempotency_key}`
        : event === "inbound_forward"
          ? `msg|${accountId}|${event}|${String(body.message_id)}`
          : typeof body.idempotency_key === "string"
            ? `idem|${body.idempotency_key}`
            : null;
    const duplicate = dedupeKey !== null && seen.has(dedupeKey);
    if (dedupeKey && !duplicate) seen.add(dedupeKey);
    const requestId = (typeof body.request_id === "string" && body.request_id) || c.req.header("x-bizcity-request-id") || `mock-${seq + 1}`;
    events.push({
      seq: ++seq,
      receivedAt: new Date(now()).toISOString(),
      route: "inbound",
      event,
      keyId: Number(keyRaw),
      clientInstanceId: c.req.header("x-bizcity-client-instance") ?? "",
      cellId: c.req.header("x-bizcity-cell-id") ?? "",
      correlationId: c.req.header("x-correlation-id") ?? "",
      requestId,
      duplicate,
      body,
    });
    if (duplicate) {
      stats.inbound_duplicate++;
      return c.json({ ok: true, accepted: true, duplicate: true, recorded: false, relayed: false, request_id: requestId });
    }
    stats.inbound_ok++;
    return c.json({ ok: true, accepted: true, recorded: true, relayed: event !== "usage", request_id: requestId });
  });

  // ── cell → Hub: /superseded (supersede_notify) ──
  app.post(`${base}/zalo-personal-bridge/superseded`, async (c) => {
    if (options.outageUntil !== undefined && now() < options.outageUntil) return wpError("hub_unavailable", "mock-hub: outage", 503);
    if (bearerOf(c.req.header("authorization")) !== options.cellSecret) return wpError("cell_secret_invalid", "cell secret sai", 401);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !body.superseded_account_id || !body.new_account_id) {
      return wpError("invalid_payload", "cần superseded_account_id + new_account_id", 400);
    }
    const keyRaw = (c.req.header("x-bizcity-key-id") ?? "").trim();
    events.push({
      seq: ++seq,
      receivedAt: new Date(now()).toISOString(),
      route: "superseded",
      event: "supersede_notify",
      keyId: /^[1-9]\d*$/.test(keyRaw) ? Number(keyRaw) : null,
      clientInstanceId: c.req.header("x-bizcity-client-instance") ?? "",
      cellId: c.req.header("x-bizcity-cell-id") ?? "",
      correlationId: c.req.header("x-correlation-id") ?? "",
      requestId: c.req.header("x-bizcity-request-id") ?? "",
      duplicate: false,
      body,
    });
    stats.superseded_ok++;
    return c.json({ ok: true, accepted: true });
  });

  // ── cell → Hub: Branch 21 giả ──
  app.get(`${base}/ai/openai/models`, (c) => {
    if (bearerOf(c.req.header("authorization")) !== options.cellSecret) return wpError("cell_secret_invalid", "cell secret sai", 401);
    return c.json({ object: "list", data: (options.models ?? DEFAULT_MODELS).map((id) => ({ id, object: "model", owned_by: "bizcity" })) });
  });

  app.post(`${base}/ai/openai/chat/completions`, async (c) => {
    stats.chat_total++;
    if (bearerOf(c.req.header("authorization")) !== options.cellSecret) return wpError("cell_secret_invalid", "cell secret sai", 401);
    const keyId = (c.req.header("x-bizcity-on-behalf-of") ?? "").trim();
    const accountId = (c.req.header("x-bizcity-account") ?? "").trim();
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const stream = body.stream === true;
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    const model = typeof body.model === "string" && body.model ? body.model : (options.models ?? DEFAULT_MODELS)[0]!;
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const record = (denied: string | null) =>
      chats.push({ seq: ++seq, receivedAt: new Date(now()).toISOString(), keyId, accountId, cellId: headers["x-bizcity-cell-id"] ?? "", stream, hasTools, model, denied, headers, body });

    if (!keyId || !accountId) {
      record("header_missing");
      return wpError("header_missing", "Thiếu X-BizCity-On-Behalf-Of hoặc X-BizCity-Account", 400, { reason: "header_missing", help_code: "on_behalf_denied" });
    }
    const reason = (options.deniedKeys ?? {})[keyId];
    if (reason) {
      stats.chat_denied++;
      record(reason);
      return wpError("on_behalf_denied", "Tài khoản này đã ngừng AI (vượt hạn mức gói hoặc chủ site tắt).", 403, { reason, help_code: "on_behalf_denied" });
    }
    record(null);

    const toolCall = hasTools ? (options.toolCall ?? null) : null;
    const text = options.replyText ?? DEFAULT_REPLY;
    const usage = options.usage ?? DEFAULT_USAGE;
    if (stream) {
      return sseResponse(openaiStreamChunks({ model, text, toolCall, usage, id: `gen-mock-${seq}`, created: Math.floor(now() / 1000) }));
    }
    return c.json({
      id: `gen-mock-${seq}`,
      object: "chat.completion",
      created: Math.floor(now() / 1000),
      model,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: toolCall ? null : text,
            ...(toolCall ? { tool_calls: [{ id: "call_1", type: "function", function: { name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) } }] } : {}),
          },
          finish_reason: toolCall ? "tool_calls" : "stop",
        },
      ],
      usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
    });
  });

  app.all("*", (c) => wpError("rest_no_route", `mock-hub: không có route ${c.req.method} ${new URL(c.req.url).pathname}`, 404));

  function publicOptions() {
    const { now: _n, random: _r, ...rest } = options;
    return rest;
  }
  function setOptions(patch: Partial<MockHubOptions>): void {
    Object.assign(options, patch);
  }
  function reset(): void {
    events = [];
    chats = [];
    seen = new Set();
    stats = emptyStats();
    seq = 0;
  }

  return {
    app,
    options,
    setOptions,
    events: () => events.slice(),
    chatRequests: () => chats.slice(),
    stats: () => ({ ...stats }),
    reset,
  };
}
