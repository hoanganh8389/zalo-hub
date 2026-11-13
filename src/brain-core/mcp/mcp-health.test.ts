// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/** PHASE-0.88 L3-5 - rolling 5-minute MCP counter of C-6 `/wp/providers/health`, fed by every Hub MCP hop. */

let dataDir: string;
let client: typeof import("./hub-mcp-client.js");
let health: typeof import("./mcp-health.js");

const opts = { keyId: 7, accountId: "100001", principalHash: "ab".repeat(32), turnId: "t1", timeoutMs: 5000 };
const body = { jsonrpc: "2.0" as const, id: 1, method: "tools/list" };
const respond = (status: number, json: unknown) => (async () => new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } })) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "cell-secret-test" });
  client = await import("./hub-mcp-client.js");
  health = await import("./mcp-health.js");
});

beforeEach(() => health.resetMcpHealthForTest());

after(() => cleanupTestEnv(dataDir));

describe("mcp health block (L3-5)", () => {
  it("postHubMcp đếm mọi lượt: ok / Hub từ chối / 504 hết giờ / site 401; last_error_code = mã gần nhất", async () => {
    await client.postHubMcp(body, opts, { fetch: respond(200, { jsonrpc: "2.0", id: 1, result: { tools: [] } }) });
    await client.postHubMcp(body, opts, { fetch: respond(429, { ok: false, code: "rate_limited" }) });
    await client.postHubMcp(body, opts, { fetch: respond(504, { ok: false, code: "site_timeout" }) });
    let h = health.mcpHealthBlock();
    assert.deepEqual(h, { calls_5m: 3, failures_5m: 2, timeouts_5m: 1, last_error_code: "site_timeout", pending_late_writes: 0 });
    await client.postHubMcp(body, opts, { fetch: respond(401, { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "x", data: { mcp_code: "MCP_AUTH_INVALID" } } }) });
    h = health.mcpHealthBlock();
    assert.equal(h.failures_5m, 3);
    assert.equal(h.last_error_code, "MCP_AUTH_INVALID");
  });

  it("lỗi của chính tool (isError, vd MCP_WRITE_IN_PROGRESS) là một lượt gọi, không phải lỗi MCP", async () => {
    await client.postHubMcp(body, opts, { fetch: respond(200, { jsonrpc: "2.0", id: 1, result: { isError: true, structuredContent: { success: false, code: "MCP_WRITE_IN_PROGRESS" } } }) });
    assert.deepEqual([health.mcpHealthBlock().calls_5m, health.mcpHealthBlock().failures_5m], [1, 0]);
  });

  it("cửa sổ 5 phút trượt: sự kiện cũ rơi ra, last_error_code vẫn giữ; pending_late_writes theo hàng chờ", () => {
    const t0 = 1_000_000;
    health.noteMcpHop({ ok: false, timeout: true, code: "cell_timeout" }, t0);
    health.noteMcpHop({ ok: true }, t0 + 60_000);
    assert.deepEqual([health.mcpHealthBlock(t0 + 60_000).calls_5m, health.mcpHealthBlock(t0 + 60_000).timeouts_5m], [2, 1]);
    const later = health.mcpHealthBlock(t0 + health.MCP_HEALTH_WINDOW_MS + 1);
    assert.deepEqual([later.calls_5m, later.failures_5m, later.timeouts_5m, later.last_error_code], [1, 0, 0, "cell_timeout"]);
    health.notePendingLateWrites(3);
    assert.equal(health.mcpHealthBlock(t0).pending_late_writes, 3);
  });

  // [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — đếm theo (key, số); hop không mang số chỉ vào tổng toàn cell
  it("mcpHealthOf: chỉ hop của đúng (key, số), lỗi cuối của số đó", () => {
    health.resetMcpHealthForTest();
    const t = Date.now();
    health.noteMcpHop({ ok: true, keyId: 7, accountId: "a" }, t);
    health.noteMcpHop({ ok: false, timeout: true, code: "site_timeout", keyId: 7, accountId: "a" }, t);
    health.noteMcpHop({ ok: false, code: "rate_limited", keyId: 7, accountId: "b" }, t);
    health.noteMcpHop({ ok: true }, t);
    assert.deepEqual(health.mcpHealthOf(7, "a", t), { calls_5m: 2, failures_5m: 1, timeouts_5m: 1, last_error_code: "site_timeout" });
    assert.deepEqual(health.mcpHealthOf(7, "b", t), { calls_5m: 1, failures_5m: 1, timeouts_5m: 0, last_error_code: "rate_limited" });
    assert.equal(health.mcpHealthOf(8, "a", t).calls_5m, 0);
    assert.equal(health.mcpHealthBlock(t).calls_5m, 4);
    assert.equal(health.mcpHealthOf(7, "a", t + 6 * 60_000).calls_5m, 0, "qua 5 phút thì rơi");
  });
});
