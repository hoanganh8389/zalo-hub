// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";
import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";

/**
 * PHASE-0.88 L1-1 / L1-5 / L1-10 - site MCP tools in the cell's tool set (fixture `mcp/bridge.tools_list.owner.json`):
 * modes filter per principal, customers never trigger a request, Q88-5 canonical tools MCP-first with a degraded pack
 * fallback (fixture `bridge.tools_call.sales_summary`), the needs_confirmation text (fixture `confirm.flow`) and the
 * persona rule only when an action site tool is in the turn.
 */

type Json = Record<string, unknown>;
let dataDir: string;
let client: typeof import("../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../brain-core/mcp/site-tools.js");
let defs: typeof import("./site-tool-definitions.js");
let registry: typeof import("./tool-registry.js");
let rules: typeof import("../persona-tool-rules.js");
let prompt: typeof import("../persona-prompt.js");
let sales: typeof import("./owner-tools/biz-sales-tool.js");
let failure: typeof import("./tool-failure-result.js");
let checksum: typeof import("../../../contracts/checksum.js");

const KEY = 7;
const ACC = "100001";
const HASH = "aa11".repeat(16);
const PACK_AS_OF = "2026-10-01T08:00:00Z";

const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(checksum.mcpDir(), `${name}.json`), "utf8")) as Json;
let SITE_TOOLS: SiteToolDescriptor[] = [];

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["sales", "orders", "customers", "notebook"], blocks: ["base", "owner_agent"], userHash: HASH,
  traceId: "zh-7-100001-t1", tenantId: KEY, accountId: ACC, capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0,
  rememberCalls: 0, siteTools: SITE_TOOLS, ...over,
});
const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
const keys = (ax: TurnAxis | undefined, isolated = false) => registry.listAvailableTools(scope(), { axis: ax, isolated }).map((t) => t.key);
const call = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

/** Fake Hub: records every request; `answer` decides the response */
let requests: Json[] = [];
let answer: (body: Json) => { status: number; body: unknown } = () => ({ status: 500, body: {} });
const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Json;
  requests.push(body);
  const a = answer(body);
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv();
  checksum = await import("../../../contracts/checksum.js");
  client = await import("../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../brain-core/mcp/site-tools.js");
  defs = await import("./site-tool-definitions.js");
  registry = await import("./tool-registry.js");
  rules = await import("../persona-tool-rules.js");
  prompt = await import("../persona-prompt.js");
  sales = await import("./owner-tools/biz-sales-tool.js");
  failure = await import("./tool-failure-result.js");
  SITE_TOOLS = site.parseToolsList((fx("bridge.tools_list.owner").response as Json & { body: { result: Json } }).body.result);
  client.setHubMcpFetchForTest(fakeFetch);
  const store = await import("../../brain-core/packs/store.js");
  const items = await import("../../brain-core/packs/pack-items.js");
  await store.replacePack(KEY, ACC, {
    kind: "sales",
    userHash: HASH,
    version: "v-sales",
    asOf: PACK_AS_OF,
    items: items.cleanPackItems("sales", [
      { row: "period", grain: "day", date: sales.dayInTz(new Date(), "Asia/Ho_Chi_Minh"), order_count: 3, paid_count: 3, gross: 300000, net: 290000, refunds: 0, aov: 96667, currency: "VND" },
    ]),
  });
});

beforeEach(() => {
  requests = [];
  site.resetSiteToolsCacheForTest();
});

after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("site MCP tools in the tool set (L1-1)", () => {
  it("chủ (sales, orders, customers, notebook): biz_sales giữ key cũ (MCP-first) + crm_customer_update + order_create; không nhân đôi sales.summary", () => {
    const k = keys(axis());
    for (const want of ["biz_sales", "crm_customer_update", "order_create"]) assert.ok(k.includes(want), want);
    assert.ok(!k.includes("sales_summary") && !k.includes("sales.summary"), "canonical tool không thành tool động");
    const all = registry.listAvailableTools(scope(), { axis: axis() });
    assert.equal(all.find((d) => d.key === "order_create")?.group, "action");
    assert.equal(all.find((d) => d.key === "crm_customer_update")?.group, "action");
  });

  it("nhân sự không có mode orders ⇒ không có order_create; có customers ⇒ có crm_customer_update", () => {
    const k = keys(axis({ role: "staff", modes: ["sales", "customers"] }));
    assert.ok(!k.includes("order_create"));
    assert.ok(k.includes("crm_customer_update"));
  });

  it("khách / lượt lịch ⇒ không tool website nào (kể cả khi lỡ có siteTools)", () => {
    const cust = keys(axis({ role: "customer", modes: [], userHash: "" }));
    assert.ok(!cust.includes("order_create") && !cust.includes("crm_customer_update"));
    const iso = keys(axis(), true);
    assert.ok(!iso.includes("order_create") && !iso.includes("crm_customer_update"));
  });

  it("khách ⇒ attachSiteTools KHÔNG gửi request nào; chủ ⇒ đúng 1 tools/list rồi cache", async () => {
    answer = () => ({ status: 200, body: (fx("bridge.tools_list.owner").response as Json).body });
    const cust = axis({ role: "customer", modes: [], userHash: "", siteTools: undefined });
    await defs.attachSiteTools(cust);
    assert.equal(requests.length, 0);
    assert.equal(cust.siteTools, undefined);
    await defs.attachSiteTools(axis({ siteTools: undefined }), true);
    assert.equal(requests.length, 0, "lượt lịch cũng không");
    const own = axis({ siteTools: undefined });
    await defs.attachSiteTools(own);
    await defs.attachSiteTools(axis({ siteTools: undefined }));
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, "tools/list");
    assert.deepEqual(own.siteTools?.map((t) => t.name), ["sales.summary", "crm.customer.update", "order.create"]);
  });

  it("key trùng tool gốc của cell / tên cũ deprecated ⇒ bỏ; confirm=always luôn nhận confirm_token; *business theo mode nghiệp vụ bất kỳ", () => {
    const base = SITE_TOOLS[1]!;
    const clash = { ...base, name: "x.search", bizcity: { ...base.bizcity, llmAlias: "web_search" } };
    const old = { ...base, name: "commerce.get_customer", bizcity: { ...base.bizcity, llmAlias: "", deprecatedAliasOf: "crm.customer.lookup" } };
    const notify = { ...base, name: "staff.notify", bizcity: { ...base.bizcity, mode: "*business", llmAlias: "staff_notify" } };
    const out = defs.siteToolDefinitions([clash, old, notify], new Set(registry.TOOL_KEYS));
    assert.deepEqual(out.map((d) => d.key), ["staff_notify"]);
    const schema = defs.siteInputSchema(SITE_TOOLS[2]!);
    assert.ok((schema.properties as Json).confirm_token);
    const k = keys(axis({ role: "staff", modes: ["stock"], siteTools: [notify] }));
    assert.ok(k.includes("staff_notify"));
    assert.ok(!keys(axis({ role: "staff", modes: ["notebook"], siteTools: [notify] })).includes("staff_notify"));
  });

  it("order_create lần đầu ⇒ text có bản xem trước + expires_at + confirm_token + dặn hỏi trước; mcp_calls ghi tên chuẩn", async () => {
    const preview = (fx("confirm.flow").preview_call as Json).result;
    answer = () => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result: preview } });
    const ax = axis();
    const def = registry.listAvailableTools(scope(), { axis: ax }).find((d) => d.key === "order_create")!;
    const t = def.build({ axis: ax } as never);
    const out = await call(t, { contact_ref: "crm:731", items: [{ product_id: 42, qty: 2 }], hold_minutes: 30 });
    assert.equal(typeof out, "string");
    const text = String(out);
    assert.ok(text.includes("Tạo đơn nháp cho Lê Văn Hùng"));
    assert.ok(text.includes("mcp_confirm_EXAMPLE") && text.includes("2026-10-01T10:35:00Z"));
    assert.match(text, /CHỈ khi người dùng đồng ý mới gọi lại ĐÚNG tool order_create/);
    assert.equal((requests[0]!.params as Json).name, "order.create");
    assert.deepEqual(ax.mcpCalls?.map((c) => [c.tool, c.ok, c.degraded]), [["order.create", true, false]]);
  });

  it("lỗi tool (isError) ⇒ ketQuaLoi tiếng Việt kèm mã + gợi ý; ghi mà hết giờ ⇒ nói KHÔNG chắc đã ghi", async () => {
    const ax = axis();
    const t = registry.listAvailableTools(scope(), { axis: ax }).find((d) => d.key === "crm_customer_update")!.build({ axis: ax } as never);
    answer = () => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result: { isError: true, structuredContent: { success: false, code: "MCP_SCOPE_DENIED", message: "Khách này không được giao cho bạn.", hint: "Nhờ quản lý giao khách." } } } });
    const r = await call(t, { contact_ref: "crm:9" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.match((r as { loi: string }).loi, /MCP_SCOPE_DENIED: Khách này không được giao cho bạn\. Gợi ý: Nhờ quản lý giao khách\./);
    answer = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
    const r2 = await call(t, { contact_ref: "crm:9" });
    assert.match((r2 as { loi: string }).loi, /KHÔNG chắc/);
  });
});

describe("Q88-5 biz_sales MCP-first, pack fallback degraded", () => {
  it("site trả lời ⇒ dữ liệu website (as_of của site), mcp_calls ok; tham số from/to theo ngày", async () => {
    answer = () => ({ status: 200, body: (fx("bridge.tools_call.sales_summary").response as Json).body });
    const ax = axis();
    const out = String(await call(sales.createBizSalesTool({ axis: ax }), { range: "today" }));
    assert.match(out, /nguồn: website trực tiếp, as_of 2026-10-01T10:15:00Z/);
    assert.ok(out.includes("4250000"));
    const args = (requests[0]!.params as Json).arguments as Json;
    assert.match(String(args.from), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(args.from, args.to);
    assert.deepEqual(ax.mcpCalls?.map((c) => [c.tool, c.ok, c.degraded]), (fx("bridge.tools_call.sales_summary").trace_ok as { mcp_calls: Json[] }).mcp_calls.map((c) => [c.tool, c.ok, c.degraded]));
  });

  it("Hub 504 / 429 / lỗi tool ⇒ đọc gói sales, nói rõ số liệu từ bản sao lúc <as_of>, mcp_calls degraded", async () => {
    for (const a of [
      { status: 504, body: { ok: false, code: "site_timeout" } },
      { status: 429, body: { ok: false, code: "rate_limited" } },
      { status: 200, body: { jsonrpc: "2.0", id: 1, result: { isError: true, structuredContent: { success: false, code: "MCP_MODE_NOT_ALLOWED", message: "x" } } } },
    ]) {
      answer = () => a;
      const ax = axis();
      const out = String(await call(sales.createBizSalesTool({ axis: ax }), { range: "today" }));
      assert.ok(out.includes(`số liệu từ bản sao lúc ${PACK_AS_OF}`), out.slice(0, 200));
      assert.match(out, /degraded/);
      assert.match(out, /Doanh số hôm nay/);
      const want = (fx("bridge.tools_call.sales_summary").fallback as { trace: { mcp_calls: Json[] } }).trace.mcp_calls[0]!;
      assert.deepEqual(ax.mcpCalls?.map((c) => [c.tool, c.ok, c.degraded]), [[want.tool, want.ok, want.degraded]]);
    }
  });

  it("site không quảng bá sales.summary cho người này / lượt khách ⇒ đường gói như cũ, không request MCP", async () => {
    const ax = axis({ siteTools: SITE_TOOLS.filter((t) => t.name !== "sales.summary") });
    const out = String(await call(sales.createBizSalesTool({ axis: ax }), { range: "today" }));
    assert.match(out, /Doanh số \(as_of 2026-10-01T08:00:00Z/);
    const cust = axis({ role: "customer", modes: [], userHash: "" });
    const r = await call(sales.createBizSalesTool({ axis: cust }), { range: "today" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.equal(requests.length, 0);
    assert.equal(ax.mcpCalls, undefined);
  });
});

describe("L1-10 persona rule", () => {
  it("luật xem trước → hỏi → gọi lại kèm confirm_token chỉ có khi lượt có tool ghi của website", () => {
    const withAction = registry.listAvailableTools(scope(), { axis: axis() });
    assert.equal(defs.hasActionSiteTool(withAction, SITE_TOOLS), true);
    const readOnly = SITE_TOOLS.filter((t) => t.readOnly);
    const onlyRead = registry.listAvailableTools(scope(), { axis: axis({ siteTools: readOnly }) });
    assert.equal(defs.hasActionSiteTool(onlyRead, readOnly), false);
    const on = rules.toolPersonaSections(["biz_sales", rules.SITE_ACTION_RULE_KEY]).join("\n");
    const off = rules.toolPersonaSections(["biz_sales"]).join("\n");
    assert.ok(on.includes(rules.SITE_ACTION_CONFIRM_RULE));
    assert.ok(!off.includes("confirm_token"));
    assert.match(rules.SITE_ACTION_CONFIRM_RULE, /Không tự xác nhận thay người dùng/);
  });

  it("buildSystemPrompt: chủ có order_create ⇒ có luật; chủ chỉ có tool đọc / khách ⇒ không", async () => {
    const { fakeAgentProfile } = await import("../../shared/fake-agent-profile.js");
    const msg = { senderName: "Chủ", isGroup: false, senderId: "1", threadId: "t" } as never;
    const acc = { disabledTools: [] } as never;
    const p = (ax: TurnAxis) => prompt.buildSystemPrompt(fakeAgentProfile(), msg, undefined, acc, false, undefined, ax);
    assert.ok(p(axis()).includes(rules.SITE_ACTION_CONFIRM_RULE));
    assert.ok(!p(axis({ siteTools: SITE_TOOLS.filter((t) => t.readOnly) })).includes(rules.SITE_ACTION_CONFIRM_RULE));
    assert.ok(!p(axis({ role: "customer", modes: [], userHash: "" })).includes(rules.SITE_ACTION_CONFIRM_RULE));
  });
});
