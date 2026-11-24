// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * PHASE-0.88 L1-1 - Hub MCP client (typed failures, ceilings, headers) and the per-principal tools/list cache
 * (60 s, short negative cache, invalidation by the Hub's notices incl. the two routes).
 */

let dataDir: string;
let client: typeof import("./hub-mcp-client.js");
let site: typeof import("./site-tools.js");

const HASH = "ab".repeat(32);
const scope = { keyId: 7, accountId: "100001", principalHash: HASH, turnId: "zh-7-t1" };
const opts = { ...scope, timeoutMs: 5000 };
const body = { jsonrpc: "2.0" as const, id: 1, method: "tools/list" };

type Seen = { url: string; init: RequestInit };
function respond(status: number, json: unknown, seen: Seen[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const LIST = {
  jsonrpc: "2.0",
  id: 1,
  result: {
    tools: [
      { name: "sales.summary", inputSchema: { type: "object" }, annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "sales", llm_alias: "biz_sales", confirm: "never" } } },
      { name: "order.create", inputSchema: { type: "object" }, annotations: { readOnlyHint: false }, _meta: { bizcity: { mode: "orders", llm_alias: "order_create", confirm: "always" } } },
      { name: "document.create", inputSchema: { type: "object" } },
    ],
  },
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "cell-secret-test", HUB_BASE_URL: "https://hub.test/wp-json/bizcity/v1" });
  client = await import("./hub-mcp-client.js");
  site = await import("./site-tools.js");
});

after(() => {
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});

describe("hub-mcp-client", () => {
  it("200 + result ⇒ ok; gửi Bearer + cell id + principal/turn/timeout, timeout kẹp 1000..8000", async () => {
    const seen: Seen[] = [];
    const r = await client.postHubMcp(body, { ...opts, timeoutMs: 99_000 }, { fetch: respond(200, LIST, seen) });
    assert.equal(r.ok, true);
    assert.equal(seen[0]!.url, "https://hub.test/wp-json/bizcity/v1/zalo-hub/mcp?key_id=7&account_id=100001");
    const h = seen[0]!.init.headers as Record<string, string>;
    assert.equal(h.authorization, "Bearer cell-secret-test");
    assert.equal(h["x-bizcity-principal"], HASH);
    assert.equal(h["x-bizcity-turn-id"], "zh-7-t1");
    assert.equal(h["x-bizcity-timeout-ms"], "8000");
    assert.ok(seen[0]!.init.signal, "có AbortSignal");
    assert.equal(seen[0]!.init.method, "POST");
  });

  it("Hub 429 ⇒ kind hub rate_limited; 502 ⇒ hub callback_unreachable; 504 ⇒ timeout site_timeout", async () => {
    const r429 = await client.postHubMcp(body, opts, { fetch: respond(429, { ok: false, code: "rate_limited", message: "x" }) });
    assert.deepEqual(r429.ok ? null : [r429.kind, r429.status, r429.code], ["hub", 429, "rate_limited"]);
    const r502 = await client.postHubMcp(body, opts, { fetch: respond(502, { ok: false, code: "callback_unreachable" }) });
    assert.deepEqual(r502.ok ? null : [r502.kind, r502.code], ["hub", "callback_unreachable"]);
    const r504 = await client.postHubMcp(body, opts, { fetch: respond(504, { ok: false, code: "site_timeout" }) });
    assert.deepEqual(r504.ok ? null : [r504.kind, r504.code], ["timeout", "site_timeout"]);
    const rRaw = await client.postHubMcp(body, opts, { fetch: (async () => new Response("<html>", { status: 500 })) as typeof fetch });
    assert.deepEqual(rRaw.ok ? null : [rRaw.kind, rRaw.code], ["hub", "http_500"]);
  });

  it("hết giờ (AbortSignal) ⇒ kind timeout; lỗi mạng ⇒ network", async () => {
    const slow = (async (_u: unknown, init?: RequestInit) => {
      throw Object.assign(new Error("aborted"), { name: init?.signal ? "TimeoutError" : "Error" });
    }) as typeof fetch;
    const t = await client.postHubMcp(body, opts, { fetch: slow });
    assert.deepEqual(t.ok ? null : [t.kind, t.status, t.code], ["timeout", 0, "cell_timeout"]);
    const n = await client.postHubMcp(body, opts, { fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    assert.deepEqual(n.ok ? null : [n.kind, n.code], ["network", "hub_unreachable"]);
  });

  it("lỗi JSON-RPC trong thân 200 ⇒ kind jsonrpc (mcp_code nếu có)", async () => {
    const r = await client.postHubMcp(body, opts, { fetch: respond(200, { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } }) });
    assert.deepEqual(r.ok ? null : [r.kind, r.code, r.message], ["jsonrpc", "jsonrpc_-32601", "Method not found"]);
    const r2 = await client.postHubMcp(body, opts, { fetch: respond(200, { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "x", data: { mcp_code: "MCP_SCOPE_DENIED" } } }) });
    assert.equal(!r2.ok && r2.code, "MCP_SCOPE_DENIED");
  });
});

describe("site-tools cache + invalidation", () => {
  beforeEach(() => site.resetSiteToolsCacheForTest());

  it("tools/list: descriptor không có _meta.bizcity bị bỏ; lần 2 trong 60 s lấy cache, quá 60 s hỏi lại", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(200, LIST, seen) };
    const t0 = 1_000_000;
    const a = await site.listSiteTools(scope, deps, t0);
    assert.deepEqual(a.tools.map((t) => t.name), ["sales.summary", "order.create"]);
    assert.equal(a.cached, false);
    assert.equal(JSON.parse(String(seen[0]!.init.body)).method, "tools/list");
    const b = await site.listSiteTools(scope, deps, t0 + 59_000);
    assert.equal(b.cached, true);
    assert.equal(seen.length, 1);
    await site.listSiteTools(scope, deps, t0 + 61_000);
    assert.equal(seen.length, 2);
    // principal khác ⇒ khoá cache khác
    await site.listSiteTools({ ...scope, principalHash: "cd".repeat(32) }, deps, t0 + 61_000);
    assert.equal(seen.length, 3);
  });

  it("listing hỏng ⇒ nhớ 15 s (không thêm chờ mỗi lượt), rồi hỏi lại", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(502, { ok: false, code: "callback_unreachable" }, seen) };
    const a = await site.listSiteTools(scope, deps, 0);
    assert.deepEqual([a.ok, a.tools.length], [false, 0]);
    await site.listSiteTools(scope, deps, 10_000);
    assert.equal(seen.length, 1);
    await site.listSiteTools(scope, deps, 16_000);
    assert.equal(seen.length, 2);
  });

  // [2026-10-09 08:30 PM Johnny Chu - Chu Hoàng Anh] ca tranghana.vn 20:04: tools/list 504 site_timeout ⇒ mất công cụ kịch bản cả lượt
  it("site CHẬM (504 timeout) sau một lần liệt kê tốt ⇒ giữ danh sách cũ; site TỪ CHỐI (policy) ⇒ vẫn rỗng", async () => {
    const okDeps = { fetch: respond(200, LIST) };
    await site.listSiteTools(scope, okDeps, 0);
    const slow = { fetch: respond(504, { ok: false, code: "site_timeout" }) };
    const a = await site.listSiteTools(scope, slow, 61_000);
    assert.equal(a.ok, true);
    assert.deepEqual(a.tools.map((t) => t.name), ["sales.summary", "order.create"]);
    site.invalidateSiteTools(7, "100001");
    const b = await site.listSiteTools(scope, slow, 200_000);
    assert.equal(b.ok, true, "vẫn dùng bản tốt gần nhất sau khi cache bị xoá");
    const refused = { fetch: respond(403, { ok: false, code: "scope_denied" }) };
    site.invalidateSiteTools(7, "100001");
    const c = await site.listSiteTools(scope, refused, 300_000);
    assert.deepEqual([c.ok, c.tools.length], [false, 0]);
  });

  // [2026-10-10 12:35 AM Johnny Chu - Chu Hoàng Anh] cell khởi động lại (deploy) giữa hai lượt: bộ nhớ trống, bản trong volume dữ liệu còn
  it("cell khởi động lại + site chậm ⇒ dùng danh sách tốt đã lưu trên đĩa", async () => {
    await site.listSiteTools(scope, { fetch: respond(200, LIST) }, 0);
    site.forgetSiteToolsMemoryForTest();
    const r = await site.listSiteTools(scope, { fetch: respond(504, { ok: false, code: "site_timeout" }) }, 61_000);
    assert.equal(r.ok, true);
    assert.deepEqual(r.tools.map((t) => t.name), ["sales.summary", "order.create"]);
    site.forgetSiteToolsMemoryForTest();
    const refused = await site.listSiteTools(scope, { fetch: respond(403, { ok: false, code: "scope_denied" }) }, 62_000);
    assert.deepEqual([refused.ok, refused.tools.length], [false, 0], "site từ chối ⇒ không dùng bản đĩa");
  });

  it("chưa từng liệt kê tốt + site chậm ⇒ rỗng như cũ (không có gì để giữ)", async () => {
    const r = await site.listSiteTools(scope, { fetch: respond(504, { ok: false, code: "site_timeout" }) }, 0);
    assert.deepEqual([r.ok, r.tools.length], [false, 0]);
  });

  it("invalidateSiteTools(key, account) chỉ xoá số đó; (key) xoá mọi số của key", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(200, LIST, seen) };
    await site.listSiteTools(scope, deps, 0);
    await site.listSiteTools({ ...scope, accountId: "100002" }, deps, 0);
    await site.listSiteTools({ ...scope, keyId: 8 }, deps, 0);
    assert.equal(site.invalidateSiteTools(7, "100001"), 1);
    assert.equal(site.invalidateSiteTools(7), 1);
    assert.equal(site.invalidateSiteTools(8, "100001"), 1);
  });

  it("callSiteTool: đọc trần 5000, ghi trần 8000, idempotency_key turn:tool:n trong params._meta", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(200, { jsonrpc: "2.0", id: 2, result: { structuredContent: { success: true, data: { as_of: "x" } } } }, seen) };
    await site.callSiteTool(scope, "sales.summary", { from: "2026-10-01" }, { readOnly: true }, deps);
    await site.callSiteTool(scope, "order.create", { items: [] }, { readOnly: false, seq: 3 }, deps);
    assert.equal((seen[0]!.init.headers as Record<string, string>)["x-bizcity-timeout-ms"], "5000");
    assert.equal((seen[1]!.init.headers as Record<string, string>)["x-bizcity-timeout-ms"], "8000");
    const p = JSON.parse(String(seen[1]!.init.body)).params;
    assert.deepEqual([p.name, p._meta.idempotency_key], ["order.create", "zh-7-t1:order.create:3"]);
  });

  it("mcpEligible: chỉ owner/staff, không lượt lịch, tenant > 0, principal 64 hex", () => {
    const t = { role: "owner", tenantId: 7, accountId: "100001", userHash: HASH, traceId: "t" };
    assert.equal(site.mcpEligible(t), true);
    assert.equal(site.mcpEligible({ ...t, role: "staff" }), true);
    assert.equal(site.mcpEligible({ ...t, role: "customer", userHash: "" }), false);
    assert.equal(site.mcpEligible(t, true), false);
    assert.equal(site.mcpEligible({ ...t, tenantId: 0 }), false);
    assert.equal(site.mcpEligible({ ...t, userHash: "x" }), false);
    assert.equal(site.mcpEligible(undefined), false);
  });

  it("route /wp/guru/invalidate xoá cache tool của mọi số thuộc key (packs/invalidate gọi invalidateSiteTools(key, account) cùng chỗ markPacksStale)", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(200, LIST, seen) };
    const { Hono } = await import("hono");
    const { guruInvalidateRoutes } = await import("../../wp-surface/routes/guru-invalidate.js");
    const app = new Hono<import("../../wp-surface/middleware.js").WpEnv>();
    app.use("*", async (c, next) => {
      c.set("tenant", { keyId: 7 } as never);
      await next();
    });
    app.route("/wp", guruInvalidateRoutes);
    await site.listSiteTools(scope, deps, Date.now());
    await site.listSiteTools({ ...scope, accountId: "100002" }, deps, Date.now());
    const res = await app.request("/wp/guru/invalidate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key_id: 7, refs: ["guru:1"], reason: "guru_changed" }) });
    assert.equal(res.status, 202);
    assert.equal(site.invalidateSiteTools(7), 0, "guru/invalidate đã xoá mọi số của key 7");
  });
});
