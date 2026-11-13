/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B1/B9 — proxy MCP /harness/mcp: token riêng, lát cắt việc đang chạy, thử khô trả fixture, trần tool, E3 lỗi lặp, relay thật qua Hub với principal lượt gốc
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import type { WpEnv } from "../middleware.js";
import { bootWpTest, type WpTestContext } from "../wp-test-harness.js";

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let store: typeof import("../../harness/harness-job-store.js");
let runner: typeof import("../../harness/harness-runner.js");
let hubCalls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
let hubReply: () => Response = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{\"total\":1}" }], structuredContent: { total: 1 } } }), { status: 200, headers: { "content-type": "application/json" } });

before(async () => {
  ctx = await bootWpTest({ HARNESS_ENABLED: "true", HARNESS_MCP_TOKEN: "proxy-token" });
  store = await import("../../harness/harness-job-store.js");
  runner = await import("../../harness/harness-runner.js");
  const { makeHarnessMcpRoutes } = await import("./harness-mcp.js");
  const { buildWpApp } = await import("../app.js");
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    hubCalls.push({ url: String(input), headers, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return hubReply();
  }) as typeof fetch;
  app = buildWpApp({ harnessMcp: makeHarnessMcpRoutes({ fetch: fakeFetch, token: () => "proxy-token" }) as unknown as Hono });
});
after(async () => {
  runner.resetHarnessRunnerForTest();
  await ctx.close();
});

const rpc = (method: string, params: Record<string, unknown> = {}, token = "proxy-token") =>
  app.request("/harness/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
const body = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T & { error?: { data: { code: string; retryable: boolean } }; result?: Record<string, unknown> };

async function startJob(mode: "dry" | "live", fixtures: Record<string, unknown> | null, caps: Partial<import("../../harness/harness-job-store.js").HarnessCaps> = {}) {
  const job = await store.createHarnessJob({ tenantId: 123, accountId: "1711111111111", userHash: "b".repeat(64), role: "owner", kind: "analysis@1", mode, caps });
  await store.markHarnessJobStarted(job.jobId);
  runner.registerHarnessJobInput((await store.getHarnessJob(job.jobId))!, { prompt: "p", fixtures, kind: "analysis@1" });
  return job.jobId;
}

describe("/harness/mcp (S101-B1/B9)", () => {
  it("token sai ⇒ 401; không có việc đang chạy ⇒ job_not_active; initialize/ping không cần việc", async () => {
    runner.resetHarnessRunnerForTest();
    assert.equal((await rpc("tools/list", {}, "wrong")).status, 401);
    assert.equal((await rpc("tools/list", {}, "")).status, 401);
    const init = await body(await rpc("initialize"));
    assert.equal((init.result as { serverInfo: { name: string } }).serverInfo.name, "twin-harness-proxy");
    const none = await body(await rpc("tools/list"));
    assert.equal(none.error?.data.code, "job_not_active");
    assert.equal(none.error?.data.retryable, false);
    assert.equal((await app.request("/harness/mcp", { method: "POST", headers: { authorization: "Bearer proxy-token" }, body: "nope" })).status, 400);
  });

  it("thử khô: tools/list = tên fixture; tools/call trả fixture, ghi sự kiện, không chạm Hub; tool ngoài lát cắt ⇒ tool_not_allowed", async () => {
    runner.resetHarnessRunnerForTest();
    hubCalls = [];
    const jobId = await startJob("dry", { "sales.summary": { total: 42 }, "inventory.check": { items: [] } });
    const list = await body(await rpc("tools/list"));
    assert.deepEqual((list.result as { tools: { name: string }[] }).tools.map((t) => t.name).sort(), ["inventory.check", "sales.summary"]);
    const call = await body(await rpc("tools/call", { name: "sales.summary", arguments: { period: "week" } }));
    assert.deepEqual((call.result as { structuredContent: unknown }).structuredContent, { total: 42 });
    assert.equal(hubCalls.length, 0);
    const denied = await body(await rpc("tools/call", { name: "crm.customer.update", arguments: {} }));
    assert.equal(denied.error?.data.code, "tool_not_allowed");
    const ev = await store.listHarnessEvents(jobId);
    assert.equal(ev.length, 2);
    assert.equal(ev[0].tool, "sales.summary");
    assert.equal(ev[0].status, "ok");
    assert.equal(ev[1].status, "denied");
    assert.match(ev[0].argsHash, /^[0-9a-f]{16}$/);
    assert.equal((await store.getHarnessJob(jobId))!.toolCalls, 2);
  });

  it("thử khô: $error retryable:false lần 2 ⇒ budget_exhausted + việc capped; $hang_ms chờ", async () => {
    runner.resetHarnessRunnerForTest();
    const jobId = await startJob("dry", { "sales.summary": { $error: { code: "upstream_error", retryable: false } }, "x.slow": { $hang_ms: 30, ok: true } });
    const e1 = await body(await rpc("tools/call", { name: "sales.summary", arguments: {} }));
    assert.equal(e1.error?.data.code, "upstream_error");
    assert.equal(e1.error?.data.retryable, false);
    const t0 = Date.now();
    const slow = await body(await rpc("tools/call", { name: "x.slow", arguments: {} }));
    assert.ok(Date.now() - t0 >= 25);
    assert.deepEqual((slow.result as { structuredContent: { ok: boolean } }).structuredContent.ok, true);
    const e2 = await body(await rpc("tools/call", { name: "sales.summary", arguments: {} }));
    assert.equal(e2.error?.data.code, "budget_exhausted");
    const j = (await store.getHarnessJob(jobId))!;
    assert.equal(j.status, "capped");
    assert.equal(j.capReason, "budget_exhausted");
    // việc đã cắt ⇒ không còn là việc đang chạy
    const after_ = await body(await rpc("tools/list"));
    assert.equal(after_.error?.data.code, "job_not_active");
  });

  it("trần max_tool_calls ⇒ cap_hit + capped", async () => {
    runner.resetHarnessRunnerForTest();
    const jobId = await startJob("dry", { "a.b": { v: 1 } }, { max_tool_calls: 2 });
    await rpc("tools/call", { name: "a.b", arguments: {} });
    await rpc("tools/call", { name: "a.b", arguments: {} });
    const third = await body(await rpc("tools/call", { name: "a.b", arguments: {} }));
    assert.equal(third.error?.data.code, "budget_exhausted");
    const j = (await store.getHarnessJob(jobId))!;
    assert.equal(j.status, "capped");
    assert.equal(j.capReason, "tool_calls");
    assert.ok((await store.listHarnessEvents(jobId)).some((e) => e.kind === "cap_hit"));
  });

  it("chạy thật: tools/list lọc tool đọc của site; tools/call relay Hub với principal lượt gốc và turn = job_id; lỗi ánh xạ vào danh mục", async () => {
    runner.resetHarnessRunnerForTest();
    hubCalls = [];
    const list = { jsonrpc: "2.0", id: 1, result: { tools: [
      { name: "sales.summary", title: "Doanh số", description: "d", inputSchema: { type: "object" }, annotations: { readOnlyHint: true }, _meta: { bizcity: { contract: "bizcity-mcp-tool@1.0.0", mode: "sales", scopes: ["sales.read"], confirm: "never", llm_alias: "sales_summary" } } },
      { name: "order.create", title: "Tạo đơn", description: "d", inputSchema: { type: "object" }, annotations: { readOnlyHint: false }, _meta: { bizcity: { contract: "bizcity-mcp-tool@1.0.0", mode: "orders", scopes: ["orders.write"], confirm: "always", llm_alias: "order_create" } } },
    ] } };
    let n = 0;
    hubReply = () => {
      n++;
      if (n === 1) return new Response(JSON.stringify(list), { status: 200, headers: { "content-type": "application/json" } });
      if (n === 2) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{\"total\":9}" }] } }), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "no permission", data: { mcp_code: "MCP_PERMISSION_DENIED" } } }), { status: 403, headers: { "content-type": "application/json" } });
    };
    const jobId = await startJob("live", null);
    const l = await body(await rpc("tools/list"));
    assert.deepEqual((l.result as { tools: { name: string }[] }).tools.map((t) => t.name), ["sales.summary"], "tool ghi không vào lát cắt");
    const c = await body(await rpc("tools/call", { name: "sales.summary", arguments: { period: "week" } }));
    assert.ok(c.result, JSON.stringify(c));
    const call = hubCalls.find((h) => (h.body as { method?: string }).method === "tools/call")!;
    assert.equal(call.headers["x-bizcity-principal"], "b".repeat(64));
    assert.equal(call.headers["x-bizcity-turn-id"], jobId);
    assert.ok(call.url.includes("/zalo-hub/mcp?"));
    const denied = await body(await rpc("tools/call", { name: "order.create", arguments: {} }));
    assert.equal(denied.error?.data.code, "tool_not_allowed", "tool ghi bị chặn trước khi relay");
    const perm = await body(await rpc("tools/call", { name: "sales.summary", arguments: { period: "month" } }));
    assert.equal(perm.error?.data.code, "permission_denied");
    assert.equal(perm.error?.data.retryable, false);
    const ev = await store.listHarnessEvents(jobId);
    assert.equal(ev.filter((e) => e.kind === "mcp_call").length, 3);
    assert.ok(!JSON.stringify(ev).includes("week"), "args không được lưu");
  });
});

// [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — proxy chỉ nhận việc ĐANG CHẠY; việc chờ của tenant khác không được "mượn" lời gọi tool
describe("/harness/mcp — không gán nhầm việc giữa tenant (hàng chờ công bằng S101-B17)", () => {
  it("việc CHỜ của tenant A đứng trước việc CHẠY của tenant B trong sổ ⇒ tools/list là của B", async () => {
    runner.resetHarnessRunnerForTest();
    const a = await store.createHarnessJob({ tenantId: 501, accountId: "acc_a", userHash: "a".repeat(64), role: "owner", kind: "analysis@1", mode: "dry" });
    runner.registerHarnessJobInput(a, { prompt: "a", fixtures: { "crm.secret_of_a": {} }, kind: "analysis@1" }); // queued, đứng trước
    const b = await store.createHarnessJob({ tenantId: 502, accountId: "acc_b", userHash: "b".repeat(64), role: "owner", kind: "analysis@1", mode: "dry" });
    await store.markHarnessJobStarted(b.jobId);
    runner.registerHarnessJobInput((await store.getHarnessJob(b.jobId))!, { prompt: "b", fixtures: { "sales.summary": { total: 1 } }, kind: "analysis@1" });
    const list = await body(await rpc("tools/list"));
    assert.deepEqual((list.result as { tools: { name: string }[] }).tools.map((t) => t.name), ["sales.summary"], "không lộ tool/việc của tenant A");
  });

  it("hai việc cùng chạy ⇒ từ chối (job_not_active), không đoán", async () => {
    runner.resetHarnessRunnerForTest();
    for (const [t, acc] of [[503, "acc_c"], [504, "acc_d"]] as const) {
      const j = await store.createHarnessJob({ tenantId: t, accountId: acc, role: "owner", kind: "analysis@1", mode: "dry" });
      await store.markHarnessJobStarted(j.jobId);
      runner.registerHarnessJobInput((await store.getHarnessJob(j.jobId))!, { prompt: "x", fixtures: { "a.b": {} }, kind: "analysis@1" });
    }
    const r = await body(await rpc("tools/list"));
    assert.equal(r.error?.data.code, "job_not_active");
  });
});
