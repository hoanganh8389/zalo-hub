/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40/B41/B42/B43/C10 — cổng LLM của cell (cell-llm@1): auth, ánh xạ lỗi, JSON + SSE,
// danh tính hàng sổ, idempotency, trần đồng thời, cấu hình cell (nhập một lần, mục đích lạ, version), route dashboard.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, outboxRows, settle, type WpTestContext } from "../wp-surface/wp-test-harness.js";

type Json = Record<string, any>;
const KEY = 123;
const OR = "https://openrouter.ai/api/v1";
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let gw: typeof import("./gateway.js");
let cfg: typeof import("./cell-llm-config.js");
let imp: typeof import("./config-import.js");
let store: typeof import("../brain-core/entitlement/store.js");
let schema: typeof import("../brain-core/entitlement/schema.js");
let platform: typeof import("../brain-core/platform/config-store.js");
let settings: typeof import("../config/settings-cache.js");
let db: typeof import("../db/index.js");
let seqT = 0;

type Call = { url: string; headers: Headers; body: Json };
const calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => ok();

const usage = (p = 1000, c = 100): Json => ({ prompt_tokens: p, completion_tokens: c, total_tokens: p + c, cost: 0.002 });
const ok = (model = "openai/gpt-6-luna", u: Json = usage()): Response =>
  Response.json({ id: "gen-1", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content: "Sổ tay: Bảng giá." }, finish_reason: "stop" }], usage: u });
const err = (status: number, message: string): Response => Response.json({ error: { code: status, message } }, { status });

function sseBody(frames: (string | (() => Promise<void>))[], opts: { failAfter?: boolean } = {}): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(c) {
      for (const f of frames) {
        if (typeof f === "function") await f();
        else c.enqueue(enc.encode(`${f}\n\n`));
      }
      if (opts.failAfter) {
        await new Promise((r) => setTimeout(r, 25)); // để phía đọc nhận hết khung đã xếp hàng trước khi luồng hỏng
        c.error(new Error("stream reset"));
      }
      else c.close();
    },
  });
}
const chunk = (content: string, extra: Json = {}): string => `data: ${JSON.stringify({ id: "gen-or-1", object: "chat.completion.chunk", model: "openai/gpt-6-luna", choices: [{ index: 0, delta: { content }, finish_reason: null }], ...extra })}`;
const usageChunk = (p = 10, c = 4): string => `data: ${JSON.stringify({ id: "gen-or-1", object: "chat.completion.chunk", model: "openai/gpt-6-luna", choices: [], usage: usage(p, c) })}`;

async function snapshot(over: Json = {}): Promise<void> {
  await store.deleteSnapshot(KEY);
  const s = schema.tenantSnapshotSchema.parse({
    contract: schema.PROVIDER_PLANE_CONTRACT, key_id: KEY, allowed: true, model_policy: { mode: "all" }, budget: { state: "ok", remaining_usd: 10 },
    key: { hash: "h", domain: "tenant.example" }, updated_at: `2026-10-13T00:00:${String(10 + ++seqT).padStart(2, "0")}Z`, expires_at: "2099-01-01T00:00:00Z", ...over,
  });
  await store.putSnapshot(s);
  await store.getSnapshot(KEY);
}

const post = (p: string, body: unknown, extra: Record<string, string> = {}, key: number | string = KEY) =>
  ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", headers: hdr(key, extra), body: JSON.stringify(body) });
const chat = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  post("chat/completions", { model: "", purpose: "twinbrain_selector", messages: [{ role: "user", content: "Giá gói Pro?" }], ...extra }, headers);
let baseSeq = 0;
const ledger = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'llm' AND seq > ? ORDER BY seq", [KEY, baseSeq]);

before(async () => {
  ctx = await bootWpTest({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: OR, LLM_API_KEY: "sk-or-v1-secret-platform-key-0001", LLM_MODEL: "cell/default-model" });
  gw = await import("./gateway.js");
  cfg = await import("./cell-llm-config.js");
  imp = await import("./config-import.js");
  store = await import("../brain-core/entitlement/store.js");
  schema = await import("../brain-core/entitlement/schema.js");
  platform = await import("../brain-core/platform/config-store.js");
  settings = await import("../config/settings-cache.js");
  db = await import("../db/index.js");
  gw.setGatewayFetchForTest((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const c: Call = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) as Json };
    calls.push(c);
    return handler(c);
  }) as typeof fetch);
});
after(async () => {
  gw.setGatewayFetchForTest(undefined);
  await ctx.close();
});
beforeEach(async () => {
  calls.length = 0;
  handler = () => ok();
  gw.resetGatewayState();
  gw.setGatewayHeartbeatForTest(undefined);
  await settings.deleteSetting("llm_gateway_tenant_concurrency");
  await settings.deleteSetting("llm_provider");
  await settings.deleteSetting("llm_config_source");
  await settings.deleteSetting("llm_purposes");
  cfg.resetCellLlmConfigMemo();
  await snapshot();
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
  await cfg.saveCellLlmConfig({
    purposes: {
      chat: { primary: "openai/gpt-6-luna", fallback: ["anthropic/claude-fallback"], reasoning: "off", max_tokens: 800 },
      twinbrain_selector: { primary: "openai/selector-mini", fallback: [] },
      embedding: { primary: "openai/text-embedding-3-small" },
    },
    provider_prefs: { openrouter: { sort: "price" } },
  });
});

describe("auth + tenant + capabilities (B40)", () => {
  it("không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401 tenant_missing; capabilities không cần tenant", async () => {
    assert.equal((await ctx.app.request("/wp/llm/v1/chat/completions", { method: "POST", body: "{}" })).status, 401);
    const h = hdr(KEY);
    delete (h as Record<string, string>)["x-bizcity-key-id"];
    const r = await ctx.app.request("/wp/llm/v1/chat/completions", { method: "POST", headers: h, body: "{}" });
    assert.equal(r.status, 401);
    assert.equal((await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } })).status, 200);
    assert.equal((await ctx.app.request("/wp/llm/v1/capabilities")).status, 401);
  });

  it("capabilities khớp fixture; ready true khi có khoá + model; không lộ khoá / base URL", async () => {
    const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
    const text = await r.text();
    const body = JSON.parse(text) as Json;
    const f = fx("cell-llm.capabilities").response.body as Json;
    for (const k of Object.keys(f)) assert.ok(k in body, `thiếu khoá ${k}`); // [2026-10-13 08:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 - additive (W-R2/R3 thêm khoá)
    // [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — capabilities mở rộng CỘNG THÊM (W-R2): khoá wave 1 của fixture phải còn nguyên, khoá mới được thêm
    const supersetOf = (got: Json, want: Json): void => { for (const k of Object.keys(want)) assert.ok(k in got, `thiếu khoá ${k}`); };
    supersetOf(body.limits, f.limits);
    assert.deepEqual(Object.keys(body.config).sort(), Object.keys(f.config).sort());
    for (const k of Object.keys(f.areas)) assert.equal(body.areas[k], f.areas[k]);
    for (const k of ["chat", "stream", "embeddings"]) assert.equal(body.ready[k], true);
    assert.equal(body.config.config_source, "cell");
    assert.equal(body.config.config_version, cfg.cellConfigVersion());
    assert.equal(body.limits.tenant_concurrency, 4);
    assert.ok(!text.includes("sk-or") && !text.includes("openrouter.ai"), "không lộ khoá / base URL");
  });

  it("không có khoá dùng được ⇒ ready false cả ba vùng; chat ⇒ 503 llm_not_ready; không gọi nhà cung cấp", async () => {
    await settings.writeSetting("llm_provider", "anthropic");
    const body = (await (await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } })).json()) as Json;
    for (const [k, v] of Object.entries(fx("cell-llm.capabilities").variants.no_llm_key.ready as Json)) assert.equal(body.ready[k], v, k); // [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — additive
    const r = await chat();
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as Json).error.code, "llm_not_ready");
    assert.equal(calls.length, 0);
  });

  it("chưa chọn model embedding ⇒ embeddings chưa ready nhưng chat vẫn ready", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    const r = gw.readiness();
    assert.deepEqual(r, { chat: true, stream: true, embeddings: false });
  });
});

describe("ánh xạ lỗi trước khi gọi nhà cung cấp (B41)", () => {
  it("402 budget_exhausted TRƯỚC provider; tenant lạ ⇒ 403 tenant_not_on_cell; gói bị chặn ⇒ 403 entitlement_denied", async () => {
    await snapshot({ budget: { state: "exhausted" } });
    const r = await chat();
    assert.equal(r.status, 402);
    assert.deepEqual(((await r.json()) as Json).error.code, "budget_exhausted");
    assert.equal(calls.length, 0, "không gọi nhà cung cấp khi hết ví");
    await store.deleteSnapshot(KEY);
    assert.equal((await chat()).status, 403);
    await snapshot({ allowed: false, reason: "plan_suspended" });
    const d = (await (await chat()).json()) as Json;
    assert.equal(d.error.code, "entitlement_denied");
    assert.equal(calls.length, 0);
  });

  it("422: thiếu messages; embeddings > 256 đoạn hoặc > 300000 ký tự", async () => {
    assert.equal((await post("chat/completions", { messages: [] })).status, 422);
    assert.equal((await post("chat/completions", "x")).status, 422);
    const many = await post("embeddings", { input: Array.from({ length: 257 }, () => "a") });
    assert.equal(many.status, 422);
    assert.equal(((await many.json()) as Json).error.code, "invalid_request");
    assert.equal((await post("embeddings", { input: ["a".repeat(300_001)] })).status, 422);
    assert.equal((await post("embeddings", { input: 5 })).status, 422);
    assert.equal(calls.length, 0);
  });

  it("model ÉP mà gói không cho ⇒ rơi về model của mục đích (served_model báo); 403 chỉ khi X-BizCity-Model-Strict: 1", async () => {
    await snapshot({ model_policy: { mode: "deny_prefixes", prefixes: ["openai/o1"] } });
    const f = await chat({ model: "openai/o1-preview" });
    assert.equal(f.status, 200);
    assert.equal(calls[0]!.body.model, "openai/selector-mini");
    assert.equal(((await f.json()) as Json).x_bizcity.served_model, "openai/gpt-6-luna", "served_model = model nhà cung cấp trả");
    const r = await chat({ model: "openai/o1-preview" }, { "x-bizcity-model-strict": "1" });
    assert.equal(r.status, 403);
    assert.equal(((await r.json()) as Json).error.code, "model_not_allowed");
    assert.equal(calls.length, 1, "strict không gọi nhà cung cấp");
    await chat({ model: "anthropic/ok-model" });
    assert.equal(calls[1]!.body.model, "anthropic/ok-model", "model ép được phép thì thắng");
  });

  it("502 provider_error: thông điệp gọn, không lộ khoá; 4xx không thử dự phòng; không hàng sổ", async () => {
    handler = () => err(400, "bad request sk-or-v1-abcdef1234567890 echo");
    const r = await chat({ purpose: "chat" });
    assert.equal(r.status, 502);
    const b = (await r.json()) as Json;
    assert.equal(b.error.code, "provider_error");
    assert.match(b.error.message, /^openrouter 400:/);
    assert.ok(!b.error.message.includes("sk-or-v1-abcdef"), b.error.message);
    assert.equal(calls.length, 1, "400 không retry dự phòng");
    assert.equal((await ledger()).length, 0);
  });
});

describe("chat không stream (B41)", () => {
  it("200: câu trả lời nhà cung cấp + x_bizcity khớp fixture; hàng sổ danh tính cổng; event outbox cùng request_id", async () => {
    const r = await chat({}, { "x-bizcity-caller": "twinbrain_selector", "idempotency-key": "gw:123:7f3c1a9e", "x-bizcity-client-site": "tranghana.vn" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    const f = fx("cell-llm.chat").response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.deepEqual(Object.keys(b.x_bizcity).sort(), Object.keys(f.x_bizcity).sort());
    assert.deepEqual(Object.keys(b.x_bizcity.billed_usage).sort(), Object.keys(f.x_bizcity.billed_usage).sort());
    assert.equal(b.x_bizcity.lane, "cell");
    assert.equal(b.x_bizcity.contract, "cell-llm@1");
    assert.match(b.x_bizcity.request_id, /^gw-123-[0-9a-f]{12}$/);
    assert.deepEqual(b.usage, { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, cost: 0.002 }, "usage = token THẬT");
    // request tới nhà cung cấp: khoá của cell, model theo mục đích, trần = min(không, 800, snapshot), sort từ cấu hình cell
    const c = calls[0]!;
    assert.equal(c.url, `${OR}/chat/completions`);
    assert.equal(c.headers.get("authorization"), "Bearer sk-or-v1-secret-platform-key-0001");
    assert.equal(c.body.model, "openai/selector-mini");
    assert.equal(c.body.purpose, undefined);
    assert.deepEqual(c.body.provider, { sort: "price" });
    assert.deepEqual(c.body.usage, { include: true });
    assert.equal(c.body.max_tokens, undefined, "selector không có trần riêng");
    assert.equal(c.headers.get("http-referer"), "https://tenant.example");
    // hàng sổ
    const rows = await ledger();
    assert.equal(rows.length, 1);
    const row = rows[0]!;
    const fr = fx("cell-llm.chat").ledger_row as Json;
    assert.equal(row.platform, fr.platform);
    assert.equal(row.account_id, `web-${KEY}`);
    assert.equal(row.channel_ref, fr.channel_ref);
    assert.equal(row.thread_id, null);
    assert.equal(row.actor_role, fr.actor_role);
    assert.equal(row.surface, "gateway:twinbrain_selector", "ghi đủ, không cắt (migration 035: VARCHAR(96))");
    assert.equal(row.ref_request_id, b.x_bizcity.request_id);
    assert.equal(Number(row.seq), b.x_bizcity.ledger_seq);
    assert.equal(row.prompt_tokens, 1000);
    assert.equal(b.x_bizcity.billed_usage.prompt_tokens, Number(row.billed_prompt_tokens));
    assert.equal(b.x_bizcity.billed_usage.total_tokens, Number(row.billed_tokens));
    assert.equal(b.x_bizcity.served_model, "openai/gpt-6-luna");
    await settle();
    const ev = (await outboxRows()).find((o) => o.event === "llm_usage" && o.payload.request_id === b.x_bizcity.request_id);
    assert.ok(ev, "event llm_usage cùng giao dịch với hàng sổ");
    assert.equal(ev!.payload.ledger_seq, b.x_bizcity.ledger_seq);
  });

  it("trần max_tokens = min(body, mục đích, trần gói)", async () => {
    await snapshot({ max_tokens_cap: 500 });
    await chat({ purpose: "chat", max_tokens: 5000 });
    await chat({ purpose: "chat", max_tokens: 100 });
    assert.deepEqual(calls.map((c) => c.body.max_tokens), [500, 100]);
  });

  it("mục đích lạ ⇒ model của `chat`; purpose rỗng cũng vậy", async () => {
    await chat({ purpose: "mot_muc_dich_la" });
    assert.equal(calls[0]!.body.model, "openai/gpt-6-luna");
    await chat({ purpose: undefined });
    assert.equal(calls[1]!.body.model, "openai/gpt-6-luna");
  });

  it("dự phòng: 429 ở model chính ⇒ model dự phòng; MỘT hàng sổ cho lần gọi có usage, khoá `-a2`", async () => {
    handler = (c) => (c.body.model === "openai/gpt-6-luna" ? err(429, "rate limited") : ok("anthropic/claude-fallback"));
    const r = await chat({ purpose: "chat" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.deepEqual(calls.map((c) => c.body.model), ["openai/gpt-6-luna", "anthropic/claude-fallback"]);
    const rows = await ledger();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.ref_request_id, `${b.x_bizcity.request_id}-a2`);
    assert.equal(rows[0]!.model, "anthropic/claude-fallback");
    assert.equal(b.x_bizcity.served_model, "anthropic/claude-fallback");
  });

  it("mọi model đều 5xx ⇒ 502 provider_error, không hàng sổ", async () => {
    handler = () => err(503, "upstream timeout");
    const r = await chat({ purpose: "chat" });
    assert.equal(r.status, 502);
    assert.equal(calls.length, 2);
    assert.equal((await ledger()).length, 0);
  });

  it("idempotency: cùng Idempotency-Key ⇒ phát lại câu trả lời, nhà cung cấp gọi MỘT lần, MỘT hàng sổ", async () => {
    const h = { "idempotency-key": "k-replay-1" };
    const a = (await (await chat({}, h)).json()) as Json;
    const b = (await (await chat({}, h)).json()) as Json;
    assert.equal(calls.length, 1);
    assert.deepEqual(b, a);
    assert.equal((await ledger()).length, 1);
    assert.ok(a.x_bizcity.request_id.startsWith("gw-123-"));
    // khoá khác ⇒ lời gọi khác
    await chat({}, { "idempotency-key": "k-replay-2" });
    assert.equal(calls.length, 2);
    assert.equal((await ledger()).length, 2);
  });

  it("idempotency: lỗi KHÔNG bị đệm - gọi lại cùng khoá được thử lại", async () => {
    handler = () => err(400, "nope");
    assert.equal((await chat({ purpose: "chat" }, { "idempotency-key": "k-err" })).status, 502);
    handler = () => ok();
    assert.equal((await chat({ purpose: "chat" }, { "idempotency-key": "k-err" })).status, 200);
    assert.equal((await ledger()).length, 1);
  });

  it("trần đồng thời: vượt ⇒ 429 cell_busy + Retry-After; xong thì giải phóng", async () => {
    await settings.writeSetting("llm_gateway_tenant_concurrency", "1");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    handler = async () => {
      await gate;
      return ok();
    };
    const first = chat();
    await new Promise((r) => setTimeout(r, 30));
    const second = await chat();
    assert.equal(second.status, 429);
    assert.equal(second.headers.get("retry-after"), "2");
    assert.equal(((await second.json()) as Json).error.code, "cell_busy");
    release();
    assert.equal((await first).status, 200);
    handler = () => ok();
    assert.equal((await chat()).status, 200);
  });
});

describe("embeddings (B42)", () => {
  const embOk = (): Response => Response.json({ object: "list", model: "openai/text-embedding-3-small", data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }, { object: "embedding", index: 1, embedding: [0.3, 0.4] }], usage: { prompt_tokens: 12, total_tokens: 12 } });

  it("200: model của mục đích embedding, usage + x_bizcity, MỘT hàng sổ (completion 0)", async () => {
    handler = () => embOk();
    const r = await post("embeddings", { model: "", purpose: "embedding", input: ["Bảng giá gói Pro", "Chính sách đổi trả"] }, { "x-bizcity-caller": "kg_hub_embedding" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    const f = fx("cell-llm.embeddings").response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.equal(calls[0]!.url, `${OR}/embeddings`);
    assert.equal(calls[0]!.body.model, "openai/text-embedding-3-small");
    assert.deepEqual(b.usage, { prompt_tokens: 12, total_tokens: 12 });
    const rows = await ledger();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.completion_tokens, 0);
    assert.equal(rows[0]!.surface, "gateway:kg_hub_embedding");
    assert.equal(b.x_bizcity.billed_usage.completion_tokens, 0);
    assert.ok(b.x_bizcity.billed_usage.prompt_tokens >= 12);
  });

  it("chưa chọn model embedding ⇒ 503 llm_not_ready; hết ví ⇒ 402", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    const r = await post("embeddings", { input: "xin chào" });
    assert.equal(r.status, 503);
    await snapshot({ budget: { state: "exhausted" } });
    assert.equal((await post("embeddings", { input: "xin chào" })).status, 402);
    assert.equal(calls.length, 0);
  });
});

describe("SSE (B41)", () => {
  const streamReq = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => chat({ stream: true, purpose: "chat", ...extra }, { "x-bizcity-caller": "twinchat_stream", accept: "text/event-stream", ...headers });
  const frames = async (r: Response): Promise<string[]> => (await r.text()).split("\n\n").filter((f) => f.length > 0);

  it("thứ tự khung: nội dung → usage THẬT → ĐÚNG MỘT x_bizcity (billed) → [DONE]; hàng sổ có trước khung x_bizcity", async () => {
    handler = () => new Response(sseBody([chunk("Xin "), chunk("chào!"), usageChunk(10, 4), "data: [DONE]"]), { headers: { "content-type": "text/event-stream" } });
    const r = await streamReq();
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.equal(r.headers.get("x-accel-buffering"), "no");
    assert.equal(r.headers.get("cache-control"), "no-cache");
    const fr = await frames(r);
    assert.equal(fr.length, 5, fr.join("|"));
    assert.ok(fr[0]!.includes("Xin "));
    const u = JSON.parse(fr[2]!.slice(6)) as Json;
    assert.deepEqual(u.usage, usage(10, 4), "chunk usage nhà cung cấp đi nguyên (số thật)");
    const x = JSON.parse(fr[3]!.slice(6)) as Json;
    assert.deepEqual(Object.keys(x), ["x_bizcity"]);
    assert.deepEqual(Object.keys(x.x_bizcity).sort(), Object.keys((fx("cell-llm.chat.stream").response.frames as string[]).map((f) => (f.startsWith("data: {\"x_bizcity") ? JSON.parse(f.slice(6)) : null)).find(Boolean).x_bizcity).sort());
    assert.equal(fr[4], "data: [DONE]");
    const rows = await ledger();
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]!.is_error), 0);
    assert.equal(rows[0]!.prompt_tokens, 10);
    assert.equal(Number(rows[0]!.seq), x.x_bizcity.ledger_seq);
    assert.equal(x.x_bizcity.billed_usage.prompt_tokens, Number(rows[0]!.billed_prompt_tokens));
    assert.ok(x.x_bizcity.billed_usage.prompt_tokens >= 10);
    assert.equal(calls[0]!.body.stream, true);
    assert.deepEqual(calls[0]!.body.stream_options, { include_usage: true });
  });

  it("lỗi TRƯỚC byte nội dung ⇒ JSON thường (402/502...), kèm dự phòng; lỗi ở khung đầu ⇒ thử dự phòng", async () => {
    await snapshot({ budget: { state: "exhausted" } });
    const a = await streamReq();
    assert.equal(a.status, 402);
    assert.match(a.headers.get("content-type") ?? "", /json/);
    await snapshot();
    handler = (c) => (c.body.model === "openai/gpt-6-luna" ? err(502, "upstream") : new Response(sseBody([chunk("ok"), usageChunk(), "data: [DONE]"])));
    const b = await streamReq();
    assert.equal(b.status, 200);
    const fr = await frames(b);
    assert.ok(fr.some((f) => f.includes("x_bizcity")));
    handler = () => err(400, "bad");
    assert.equal((await streamReq()).status, 502);
  });

  it("stream bị cắt SAU nội dung ⇒ hàng sổ is_error TRƯỚC, khung lỗi rồi [DONE], không x_bizcity", async () => {
    handler = () => new Response(sseBody([chunk("Xin "), chunk("chào")], { failAfter: true }));
    const r = await streamReq();
    assert.equal(r.status, 200);
    const fr = await frames(r);
    assert.ok(fr[0]!.includes("Xin"));
    assert.equal(fr[fr.length - 1], "data: [DONE]");
    const e = JSON.parse(fr[fr.length - 2]!.slice(6)) as Json;
    assert.equal(e.error.code, "provider_error");
    assert.ok(!fr.some((f) => f.includes("x_bizcity")));
    const rows = await ledger();
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]!.is_error), 1);
  });

  it("stream cắt sau khi đã có chunk usage ⇒ hàng sổ giữ token đã thấy (is_error)", async () => {
    handler = () => new Response(sseBody([chunk("a"), usageChunk(20, 6)], { failAfter: true }));
    await frames(await streamReq());
    const rows = await ledger();
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]!.is_error), 1);
    assert.equal(rows[0]!.prompt_tokens, 20);
  });

  it("client ngắt giữa chừng ⇒ vẫn có hàng sổ (is_error)", async () => {
    let unblock: () => void = () => undefined;
    const hold = new Promise<void>((r) => (unblock = r));
    handler = () => new Response(sseBody([chunk("Xin "), async () => hold, chunk("chào"), usageChunk(), "data: [DONE]"]));
    const r = await streamReq();
    const reader = r.body!.getReader();
    const first = await reader.read();
    assert.ok(new TextDecoder().decode(first.value).includes("Xin"));
    await reader.cancel();
    unblock();
    await new Promise((res) => setTimeout(res, 80));
    const rows = await ledger();
    assert.equal(rows.length, 1, "hàng sổ phải có dù client bỏ đi");
    assert.equal(Number(rows[0]!.is_error), 1);
  });

  it("nhịp `: keep-alive` khi nhà cung cấp im lặng giữa chừng", async () => {
    gw.setGatewayHeartbeatForTest(40);
    handler = () => new Response(sseBody([chunk("a"), () => new Promise<void>((r) => setTimeout(r, 160)), chunk("b"), usageChunk(), "data: [DONE]"]));
    const text = await (await streamReq()).text();
    assert.ok(text.includes(": keep-alive"), text);
    assert.ok(text.indexOf(": keep-alive") < text.indexOf("x_bizcity"));
  });

  it("idempotency: cùng khoá ⇒ phát lại ĐÚNG các khung, nhà cung cấp gọi một lần, một hàng sổ", async () => {
    handler = () => new Response(sseBody([chunk("a"), usageChunk(), "data: [DONE]"]));
    const h = { "idempotency-key": "k-stream-1" };
    const a = await (await streamReq({}, h)).text();
    const b = await (await streamReq({}, h)).text();
    assert.equal(b, a);
    assert.equal(calls.length, 1);
    assert.equal((await ledger()).length, 1);
  });

  it("không log nội dung tin và không lộ khoá ra stdout/stderr", async () => {
    const out: string[] = [];
    const so = process.stdout.write.bind(process.stdout);
    const se = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((s: string | Uint8Array) => (out.push(String(s)), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string | Uint8Array) => (out.push(String(s)), true)) as typeof process.stderr.write;
    try {
      handler = (c) => (c.body.stream ? new Response(sseBody([chunk("BI-MAT-NOI-DUNG-TRA-LOI"), usageChunk(), "data: [DONE]"])) : err(500, "BI-MAT-NOI-DUNG-LOI"));
      await (await streamReq({ messages: [{ role: "user", content: "BI-MAT-NOI-DUNG-HOI" }] })).text();
      await chat({ messages: [{ role: "user", content: "BI-MAT-NOI-DUNG-HOI" }], purpose: "chat" });
      await settle();
    } finally {
      process.stdout.write = so;
      process.stderr.write = se;
    }
    const all = out.join("");
    assert.ok(!all.includes("BI-MAT-NOI-DUNG-HOI") && !all.includes("BI-MAT-NOI-DUNG-TRA-LOI"), "log chứa nội dung tin");
    assert.ok(!all.includes("sk-or-v1-secret"), "log lộ khoá");
  });
});

describe("cấu hình cell (B43)", () => {
  it("nhập MỘT lần từ bản C-2 đã kéo: kết quả đọc y hệt trước và sau; version 1; config_source = cell; C-2 sau đó không còn quyết mục đích", async () => {
    await settings.deleteSetting("llm_purposes");
    cfg.resetCellLlmConfigMemo();
    const pulled = platform.platformConfigSchema.parse({
      contract: schema.PROVIDER_PLANE_CONTRACT, version: 5, purposes: { bot_zalo: { primary: "x/bot", fallback: ["x/f1"], reasoning: "low", max_tokens: 900 }, chat: { primary: "x/chat" }, embeddings: { primary: "x/emb" } },
      provider_prefs: { openrouter: { sort: "latency" } }, tenant_default_persona: { instruction: "persona", greeting: "", faq: [], version: 2 },
    });
    await platform.putPlatformConfig(pulled);
    const before = JSON.stringify({ p: pulled.purposes, pr: platform.getPlatformConfig()?.purposes, pp: platform.getPlatformConfig()?.provider_prefs });
    assert.equal(cfg.readCellLlmConfig(), null);
    assert.equal(await imp.importCellLlmConfigOnce(), "imported");
    const cell = cfg.readCellLlmConfig()!;
    assert.equal(cell.version, 1);
    assert.equal(cfg.configSource(), "cell");
    const eff = platform.getPlatformConfig()!;
    for (const id of Object.keys(pulled.purposes)) assert.deepEqual(platform.purposeConfig(id), pulled.purposes[id], `mục đích ${id} lệch sau khi nhập`);
    assert.deepEqual(eff.provider_prefs, pulled.provider_prefs);
    assert.equal(eff.tenant_default_persona?.instruction, "persona", "persona vẫn của C-2");
    assert.equal(JSON.stringify({ p: pulled.purposes, pr: eff.purposes, pp: eff.provider_prefs }), before);
    assert.equal(await imp.importCellLlmConfigOnce(), "present", "nhập một lần");
    // C-2 đẩy bản mới hơn ⇒ KHÔNG đè mục đích của cell
    await platform.putPlatformConfig(platform.platformConfigSchema.parse({ ...pulled, version: 6, purposes: { chat: { primary: "x/HUB-CHANGED" } } }));
    assert.equal(platform.purposeConfig("chat")?.primary, "x/chat");
    // đường lùi: config_source = hub ⇒ lại thấy C-2
    await cfg.setConfigSource("hub");
    assert.equal(platform.purposeConfig("chat")?.primary, "x/HUB-CHANGED");
    assert.equal(await imp.importCellLlmConfigOnce(), "hub_source");
    await cfg.setConfigSource("cell");
  });

  it("trước khi nhập (cell chưa có bản) vẫn rơi về bản C-2 đã kéo - kết quả y hệt", async () => {
    await settings.deleteSetting("llm_purposes");
    cfg.resetCellLlmConfigMemo();
    const pulled = platform.platformConfigSchema.parse({ contract: schema.PROVIDER_PLANE_CONTRACT, version: 40, purposes: { vision: { primary: "v/model" } } });
    await platform.putPlatformConfig(pulled);
    assert.equal(platform.purposeConfig("vision")?.primary, "v/model");
    assert.equal(platform.platformConfigVersion(), 40);
  });

  it("config_version tăng 1 sau MỖI lần lưu", async () => {
    const v0 = cfg.cellConfigVersion();
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "a/b" } } });
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "a/c" } } });
    assert.equal(cfg.cellConfigVersion(), v0 + 2);
    assert.equal(platform.purposeConfig("chat")?.primary, "a/c");
  });

  it("danh sách mục đích: 20 tên theo chốt vòng 6 + plan · review (S127-B18a)", () => {
    assert.deepEqual(
      [...cfg.LLM_PURPOSES],
      ["chat", "fast", "router", "json", "reasoning", "answer", "agent", "vision", "image", "rerank", "embedding", "transcribe", "summary", "bot_zalo", "harness_job", "code", "planner", "executor", "slot_extract", "slide", "plan", "review", "ocr"],
    );
  });

  // [2026-10-21 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18a — the planner of background jobs reads "plan"; old data only has "planner"
  it("plan: own box wins; empty ⇒ the old planner box; neither ⇒ null (gateway falls back to chat); planModelOverride follows", async () => {
    const { planModelOverride } = await import("../agent/tool-router/router-model.js");
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "a/chat" }, planner: { primary: "a/planner-old" } } });
    assert.equal(platform.purposeConfig("plan")?.primary, "a/planner-old", "old data still steers the planner");
    assert.deepEqual(planModelOverride({ tenantId: 5, modelName: "x" }), { tenantId: 5, modelName: null, purpose: "plan" });
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "a/chat" }, planner: { primary: "a/planner-old" }, plan: { primary: "a/plan-new" } } });
    assert.equal(platform.purposeConfig("plan")?.primary, "a/plan-new");
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "a/chat" } } });
    assert.equal(platform.purposeConfig("plan"), null);
    assert.deepEqual(planModelOverride({ tenantId: 5, modelName: "x" }), { tenantId: 5, modelName: "x" }, "no plan model ⇒ the turn's model");
    assert.equal(platform.purposeConfig("review"), null, "review has no alias");
  });
});

describe("/api/llm-purposes (C10)", () => {
  it("GET trả đủ mục đích + version; POST lưu, version +1, mục đích rỗng bị bỏ, sort + trần đồng thời được áp", async () => {
    const { llmPurposesRoutes } = await import("../server/routes/llm-purposes-routes.js");
    const g = (await (await llmPurposesRoutes.request("/")).json()) as Json;
    assert.deepEqual(g.purposes.slice(0, 3).map((p: Json) => p.id), ["chat", "fast", "router"]);
    assert.ok(g.purposes.length >= 20);
    assert.equal(g.config_version, cfg.cellConfigVersion());
    const rows = Object.fromEntries(g.purposes.map((p: Json) => [p.id, { primary: p.primary, fallback: p.fallback, no_fallback: p.no_fallback, reasoning: p.reasoning, max_tokens: p.max_tokens }]));
    rows.fast = { primary: "x/fast", fallback: ["y/f"], no_fallback: false, reasoning: "low", max_tokens: 321 };
    rows.chat = { primary: "", fallback: [], no_fallback: false, reasoning: "off", max_tokens: null };
    const res = await llmPurposesRoutes.request("/", { method: "POST", body: JSON.stringify({ purposes: rows, sort: "latency", tenant_concurrency: 6 }), headers: { "content-type": "application/json" } });
    assert.equal(res.status, 200);
    const p = (await res.json()) as Json;
    assert.equal(p.config_version, g.config_version + 1);
    assert.equal(platform.purposeConfig("fast")?.max_tokens, 321);
    assert.equal(platform.purposeConfig("chat"), null, "mục đích trống không lưu");
    assert.equal(platform.getPlatformConfig()?.provider_prefs.openrouter?.sort, "latency");
    assert.equal(gw.tenantConcurrencyCap(), 6);
    // dữ liệu sai ⇒ 400
    assert.equal((await llmPurposesRoutes.request("/", { method: "POST", body: JSON.stringify({ purposes: { "Bad Id": {} } }), headers: { "content-type": "application/json" } })).status, 400);
    // đường lùi hub ⇒ 409
    await cfg.setConfigSource("hub");
    assert.equal((await llmPurposesRoutes.request("/", { method: "POST", body: JSON.stringify({ purposes: {} }), headers: { "content-type": "application/json" } })).status, 409);
    await cfg.setConfigSource("cell");
  });
});

// [2026-10-13 08:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — nhà cung cấp KHÔNG trả `usage.cost` (không phải OpenRouter) ⇒ cổng định giá bằng bảng giá tay, `cost_source = manual`
describe("S107-B57: cổng LLM định giá bằng bảng giá tay", () => {
  it("không có usage.cost + bảng tay khớp model ⇒ giá vốn = token × giá, cost_source manual", async () => {
    await settings.writeSetting("llm_manual_prices", JSON.stringify([{ model: "openai/selector-mini", input_usd_per_mtok: 2, output_usd_per_mtok: 10 }]));
    try {
      handler = () => ok("openai/selector-mini", { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 });
      const r = await chat({}, { "idempotency-key": "gw:123:manual-1" });
      assert.equal(r.status, 200);
      const rows = await ledger();
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.cost_source, "manual");
      assert.equal(Number(rows[0]!.cost_e8), Math.round(((1000 * 2 + 100 * 10) / 1e6) * 1e8));
    } finally {
      await settings.deleteSetting("llm_manual_prices");
    }
  });
});
