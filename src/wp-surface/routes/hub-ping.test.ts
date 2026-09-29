import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Hono } from "hono";
import { bootWpTest, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * POST /wp/hub-ping (tài liệu 19 §3): Hub gọi cell, cell gọi ngược Hub bằng HUB_BASE_URL + CELL_SECRET của nó.
 * Hub giả được tiêm qua fetch để không chạm mạng.
 */
let ctx: WpTestContext;
const auth = { authorization: "Bearer test-cell-secret", "content-type": "application/json" };
type Call = { url: string; headers: Record<string, string>; body: string };
let calls: Call[] = [];
let hubReply: (url: string, body: string) => Response | Promise<Response> = () => new Response("{}", { status: 500 });

before(async () => {
  ctx = await bootWpTest();
});
after(async () => {
  await ctx.close();
});

async function appWithFakeHub() {
  const { makeHubPingRoutes } = await import("./hub-ping.js");
  const { buildWpApp } = await import("../app.js");
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, headers, body });
    return hubReply(url, body);
  }) as typeof fetch;
  return buildWpApp({ hubPing: makeHubPingRoutes(() => fakeFetch) as unknown as Hono<WpEnv> });
}

const hubOk = (url: string, body: string) => {
  if (url.endsWith("/zalo-hub/cell-ping")) {
    const nonce = (JSON.parse(body) as { nonce: string }).nonce;
    return new Response(JSON.stringify({ ok: true, nonce, cell_id: "zh-test-1", cell_id_match: true, contract: "zalo-hub-bridge/1.0", hub_version: "1.3.4", router_schema: "3.3.0", secret: "MUST-NOT-LEAK" }), { status: 200 });
  }
  return new Response(JSON.stringify({ code: "rest_forbidden" }), { status: 401 });
};

describe("POST /wp/hub-ping", () => {
  it("cần cell secret như mọi /wp/*", async () => {
    const app = await appWithFakeHub();
    const r = await app.request("/wp/hub-ping", { method: "POST", body: "{}" });
    assert.equal(r.status, 401);
  });

  it("gọi ngược Hub bằng HUB_BASE_URL + CELL_SECRET, nonce khớp ⇒ ok; không lộ trường lạ của Hub", async () => {
    calls = [];
    hubReply = hubOk;
    const app = await appWithFakeHub();
    const r = await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-123" }) });
    assert.equal(r.status, 200);
    const b = await json<Record<string, any>>(r);
    assert.equal(b.ok, true);
    assert.equal(b.cell_id, "zh-test-1");
    assert.equal(b.hub_base_host, "127.0.0.1:1");
    assert.equal(b.cell_secret_set, true);
    assert.equal(b.hub_ping.status, 200);
    assert.equal(b.hub_ping.body.nonce, "n-123");
    assert.equal(b.hub_ping.body.router_schema, "3.3.0");
    assert.equal(b.hub_ping.body.secret, undefined, "chỉ chép các trường nhận diện");
    // PHASE-0.81 A8.4: C2 = OpenRouter của cell (bản test cấu hình anthropic ⇒ chưa cấu hình, không dò); không gọi Branch 21
    assert.deepEqual(b.openrouter, { configured: false, reachable: null, latency_ms: null, last_error: "" });
    assert.equal("branch21_models" in b, false);
    assert.equal(calls.length, 1, "chỉ gọi cell-ping");
    assert.equal(calls[0]!.url, "http://127.0.0.1:1/wp-json/bizcity/v1/zalo-hub/cell-ping");
    assert.equal(calls[0]!.headers.authorization, "Bearer test-cell-secret");
    assert.equal(calls[0]!.headers["x-bizcity-cell-id"], "zh-test-1");
    assert.equal(calls.some((c) => c.url.includes("/ai/openai/")), false, "không còn gọi Branch 21");
    assert.doesNotMatch(JSON.stringify(b), /test-cell-secret/);
  });

  it("nonce Hub trả về khác (cell đang trỏ Hub KHÁC) ⇒ ok=false", async () => {
    hubReply = (url) => url.endsWith("/cell-ping") ? new Response(JSON.stringify({ ok: true, nonce: "khac" }), { status: 200 }) : new Response("", { status: 404 });
    const app = await appWithFakeHub();
    const b = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-1" }) }));
    assert.equal(b.ok, false);
  });

  it("C2 OpenRouter cấu hình ⇒ dò /models bằng khoá nền tảng (cache 30 s), không lộ khoá", async () => {
    const { updateLlmSettings, clearLlmSettings } = await import("../../config/runtime-llm-settings.js");
    const { resetProviderProbe } = await import("../../brain-core/platform/providers-health.js");
    await updateLlmSettings({ provider: "openai-compatible", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", apiKey: "sk-or-v1-abcdef0123456789-0695" });
    resetProviderProbe();
    try {
      calls = [];
      hubReply = (url, body) => url.endsWith("/models") ? new Response(JSON.stringify({ data: [] }), { status: 200 }) : hubOk(url, body);
      const app = await appWithFakeHub();
      const b = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-5" }) }));
      assert.equal(b.openrouter.configured, true);
      assert.equal(b.openrouter.reachable, true);
      const dò = calls.find((c) => c.url === "https://openrouter.ai/api/v1/models")!;
      assert.equal(dò.headers.authorization, "Bearer sk-or-v1-abcdef0123456789-0695");
      assert.doesNotMatch(JSON.stringify(b), /abcdef0123456789/);
    } finally {
      await clearLlmSettings();
      resetProviderProbe();
    }
  });

  it("C3 probe ⇒ trạng thái snapshot C-1 của key + account có thuộc key trên cell không; không gọi model", async () => {
    calls = [];
    hubReply = hubOk;
    const app = await appWithFakeHub();
    const b = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-6", probe: { key_id: 123, account_id: "1711111111111" } }) }));
    assert.deepEqual(b.snapshot, { present: false, allowed: false, reason: "", budget_state: "", updated_at: "", expires_at: "", account_on_key: false, verdict: "ai_denied:snapshot_missing" });
    assert.equal(calls.some((c) => c.url.endsWith("/chat/completions") || c.url.includes("/ai/openai/")), false);
    // R7 (D-ZA-2): cùng probe ⇒ cell đối soát cấu hình key thử; tenant 123 chưa có trên cell ⇒ không gọi config-pull
    assert.deepEqual(b.config_reconcile, { code: "tenant_inactive" });
    const plain = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-8" }) }));
    assert.equal("snapshot" in plain, false);
    const junk = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "n-9", probe: { key_id: "x", account_id: "" } }) }));
    assert.equal("snapshot" in junk, false, "probe không hợp lệ bị bỏ qua");
  });

  it("Hub từ chối secret (401) hoặc không tới được ⇒ ok=false kèm status/error", async () => {
    hubReply = () => new Response(JSON.stringify({ code: "cell_secret_invalid" }), { status: 401 });
    const app = await appWithFakeHub();
    let b = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "x" }) }));
    assert.equal(b.ok, false);
    assert.equal(b.hub_ping.status, 401);
    assert.equal(b.hub_ping.body.code, "cell_secret_invalid");

    hubReply = () => { throw new TypeError("fetch failed"); };
    b = await json<Record<string, any>>(await app.request("/wp/hub-ping", { method: "POST", headers: auth, body: JSON.stringify({ nonce: "x" }) }));
    assert.equal(b.ok, false);
    assert.equal(b.hub_ping.status, 0);
    assert.match(b.hub_ping.error, /fetch failed/);
  });
});
