// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";

/**
 * PHASE-0.91 R-AGENT-PRINCIPALS R-AP-6 (Q91-24, doc 92 G-C) - a customer turn reads the Guru's PUBLIC notebooks over MCP
 * with principal `guru:public`, only the read-only knowledge tools the Guru opened (`scope.customer_tools`) and the site
 * shows to customers; never a business tool, never without the Guru opening it. R-AP-4: the person in charge of number A
 * is a customer on number B.
 */

type Json = Record<string, unknown>;
let dataDir: string;
let client: typeof import("../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../brain-core/mcp/site-tools.js");
let defs: typeof import("./site-tool-definitions.js");
let registry: typeof import("./tool-registry.js");
let search: typeof import("./owner-tools/notebook-search-tool.js");
let knowledge: typeof import("../../brain-core/knowledge/store.js");
let cache: typeof import("../../brain-core/knowledge/mcp-cache.js");
let role: typeof import("../turn-role.js");

const KEY = 9;
const ACC = "900001";
const NB = 701;
const OPENED = ["knowledge.search", "knowledge.get_passage"];

const meta = (over: Json = {}) => ({ bizcity: { mode: "notebook", scopes: ["brain.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff", "customer"], scope: "thread", ...over } });
const TOOLS_LIST = {
  tools: [
    { name: "knowledge.search", title: "Tìm", description: "Tìm", inputSchema: { type: "object", properties: { query: { type: "string" } } }, annotations: { readOnlyHint: true }, _meta: meta({ llm_alias: "notebook_search" }) },
    { name: "knowledge.get_passage", title: "Lấy đoạn", description: "Lấy đoạn", inputSchema: { type: "object", properties: { citation_id: { type: "string" } } }, annotations: { readOnlyHint: true }, _meta: meta() },
    { name: "knowledge.list_notebooks", title: "Danh sách sổ", description: "Danh sách", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, _meta: meta() },
    // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-1 — 2 tool automation khách được Guru mở + 1 tool ghi khác (không bao giờ tới lượt khách)
    { name: "automation.list_scenarios", title: "Kịch bản", description: "Danh sách kịch bản", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, _meta: meta({ mode: "automation", group: "action" }) },
    { name: "automation.run_scenario", title: "Chạy kịch bản", description: "Chạy", inputSchema: { type: "object", properties: { scenario: { type: "string" } } }, annotations: { readOnlyHint: false }, _meta: meta({ mode: "automation", group: "action" }) },
    { name: "orders.create", title: "Tạo đơn", description: "Tạo đơn", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false }, _meta: meta({ mode: "orders", group: "action" }) },
    { name: "sales.summary", title: "Doanh số", description: "Doanh số", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "sales", scopes: [], confirm: "never", group: "action", roles: ["owner", "staff"] } } },
  ],
};
const SEARCH_RESULT = {
  structuredContent: {
    success: true,
    data: { passages: [{ citation_id: "src:3#p7", notebook_id: NB, title: "Chính sách", content: "Đổi trả trong 7 ngày (bản trên website).", score: { final: 0.9 } }] },
  },
};

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "customer", modes: [], blocks: ["base"], userHash: "", traceId: "zh-9-t1", tenantId: KEY, accountId: ACC,
  capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0, customerTools: [...OPENED], ...over,
});
const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [], tenantId: KEY } as never });
const keys = (ax: TurnAxis) => registry.listAvailableTools(scope(), { axis: ax, guruNotebooks: true }).map((t) => t.key);
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

let requests: { body: Json; principal: string; guest?: string; channel?: string; customer?: string }[] = [];
let answer: (body: Json) => { status: number; body: unknown } = () => ({ status: 500, body: {} });
const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Json;
  const h = (init?.headers ?? {}) as Record<string, string>;
  requests.push({ body, principal: h["x-bizcity-principal"] ?? "", guest: h["x-bizcity-guest-hash"], channel: h["x-bizcity-channel"], customer: h["x-bizcity-customer"] });
  const a = answer(body);
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const rpc = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result } });
const hubAnswers = (body: Json) => (body.method === "tools/list" ? rpc(TOOLS_LIST) : rpc(SEARCH_RESULT));

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../brain-core/mcp/site-tools.js");
  defs = await import("./site-tool-definitions.js");
  registry = await import("./tool-registry.js");
  search = await import("./owner-tools/notebook-search-tool.js");
  knowledge = await import("../../brain-core/knowledge/store.js");
  cache = await import("../../brain-core/knowledge/mcp-cache.js");
  role = await import("../turn-role.js");
  client.setHubMcpFetchForTest(fakeFetch);
  await knowledge.replaceNotebookChunks(KEY, NB, [
    { chunk_id: `${NB}:1`, source_id: 9, source_title: "Chính sách", text: "Đổi trả trong 7 ngày (bản sao ở cell).", hash: "", updated_at: "" } as never,
  ]);
  await knowledge.markNotebookSynced(KEY, { notebookId: NB, guruRef: "guru:5", title: "Chính sách shop", version: "v-k" });
});

beforeEach(() => {
  requests = [];
  answer = hubAnswers;
  site.resetSiteToolsCacheForTest();
  cache.resetKnowledgeMcpCacheForTest();
});

after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("customer turn · Guru-public knowledge over MCP (G-C)", () => {
  it("customerToolsOf keeps only the allowed knowledge read tools, in a stable order", () => {
    assert.deepEqual(site.customerToolsOf(["sales.summary", "knowledge.get_passage", "knowledge.search", "knowledge.search"]), ["knowledge.search", "knowledge.get_passage"]);
    assert.deepEqual(site.customerToolsOf(undefined), []);
    assert.deepEqual(site.customerToolsOf("knowledge.search"), []);
  });

  it("the listing goes with principal guru:public; only the opened read tools the site shows customers stay", async () => {
    const ax = axis();
    await defs.attachSiteTools(ax);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.principal, "guru:public");
    assert.deepEqual(ax.siteTools?.map((d) => d.name), ["knowledge.search", "knowledge.get_passage"]);
    const k = keys(ax);
    assert.ok(k.includes("notebook_search"), "shop scope stays");
    assert.ok(k.includes("knowledge_get_passage"));
    assert.ok(!k.includes("knowledge_list_notebooks"), "not opened by the Guru");
    assert.ok(!k.includes("sales_summary") && !k.includes("biz_sales"), "never a business tool");
  });

  it("a Guru that opened nothing ⇒ no MCP request at all, the local copy answers as before", async () => {
    const ax = axis({ customerTools: [] });
    await defs.attachSiteTools(ax);
    assert.equal(requests.length, 0);
    assert.equal(ax.siteTools, undefined);
    const t = search.createNotebookSearchTool({ axis: ax, account: { id: ACC, tenantId: KEY } as never, guruNotebookIds: [NB] });
    assert.match(String(await run(t, { query: "đổi trả", scope: "shop" })), /bản sao ở cell/);
    assert.equal(requests.length, 0);
  });

  it("a scheduled (isolated) turn never lists", async () => {
    const ax = axis();
    await defs.attachSiteTools(ax, true);
    assert.equal(requests.length, 0);
  });

  it("notebook_search scope shop reads the site first with guru:public and records the call", async () => {
    const ax = axis();
    const t = search.createNotebookSearchTool({ axis: ax, account: { id: ACC, tenantId: KEY } as never, guruNotebookIds: [NB] });
    const out = String(await run(t, { query: "đổi trả", scope: "shop" }));
    assert.match(out, /bản trên website/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.principal, "guru:public");
    assert.equal((requests[0]!.body.params as Json).name, "knowledge.search");
    // [2026-10-12 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — the row now also carries masked args + result summary (never a sample for a guest)
    const { args: _args, bytes: _bytes, items: _items, ...base } = ax.mcpCalls![0]!;
    assert.deepEqual([base], [{ tool: "knowledge.search", ms: ax.mcpCalls![0]!.ms, ok: true, degraded: false }]);
    assert.ok(_args && typeof _args === "object", "tham số đã che có trong dòng trace");
  });

  it("an owner turn reads the Guru's notebooks with guru:public too (their own principal reaches only their notebooks)", async () => {
    const ax = axis({ role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: "ab".repeat(32) });
    const t = search.createNotebookSearchTool({ axis: ax, account: { id: ACC, tenantId: KEY } as never, guruNotebookIds: [NB] });
    assert.match(String(await run(t, { query: "đổi trả", scope: "shop" })), /bản trên website/);
    assert.equal(requests.at(-1)!.principal, "guru:public");
  });

  it("the site refuses (policy) ⇒ an honest refusal, never the cell copy", async () => {
    answer = () => rpc({ isError: true, structuredContent: { success: false, code: "MCP_SCOPE_DENIED", message: "no" } });
    const ax = axis();
    const t = search.createNotebookSearchTool({ axis: ax, account: { id: ACC, tenantId: KEY } as never, guruNotebookIds: [NB] });
    const out = JSON.stringify(await run(t, { query: "đổi trả", scope: "shop" }));
    assert.ok(!out.includes("bản sao ở cell"), out);
    assert.match(out, /chưa tra được/);
  });

  it("calling a site tool the Guru did not open is refused even if the model names it", async () => {
    const ax = axis({ customerTools: ["knowledge.search"] });
    ax.siteTools = site.parseToolsList(TOOLS_LIST as never);
    const d = ax.siteTools.find((x) => x.name === "knowledge.get_passage")!;
    const def = defs.siteToolDefinition(d, new Set())!;
    assert.equal(def.turnAvailable!({ axis: ax, guruNotebooks: true, tenantId: KEY, catalog: false }), false);
    const out = await run(def.build({ axis: ax, isolated: false } as never), { citation_id: "src:3#p7" });
    assert.match(JSON.stringify(out), /not_owner_turn/);
    assert.equal(requests.length, 0);
  });

  it("R-AP-4: the person in charge of number A is a customer on number B", () => {
    const staffBlock = {
      enabled: true,
      principal: { userHash: "cd".repeat(32), modes: ["notebook"] },
      capture: { files: true, remember: true },
      staff: [{ uid: "555", userHash: "ef".repeat(32), modes: ["notebook"], capture: { files: false, remember: false } }],
    } as never;
    const onA = role.resolveTurnRole({ account: { ownerUserId: "111", ownerAgent: staffBlock }, latest: { senderId: "555", isGroup: false, isSelf: false } });
    const onB = role.resolveTurnRole({ account: { ownerUserId: "222", ownerAgent: { ...(staffBlock as object), staff: [] } as never }, latest: { senderId: "555", isGroup: false, isSelf: false } });
    assert.equal(onA.turn && onA.role, "staff");
    assert.equal(onB.turn && onB.role, "customer");
  });
});

// [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-1/BC-2/BC-4 — khách vãng lai gọi kịch bản tự động qua guru:public
describe("customer turn · automation scenarios (S92-BC-1/2/4)", () => {
  const GUEST = "9f".repeat(32);
  const AUTO = ["automation.list_scenarios", "automation.run_scenario"];
  const runDef = (ax: TurnAxis) => {
    ax.siteTools = site.parseToolsList(TOOLS_LIST as never);
    return defs.siteToolDefinition(ax.siteTools.find((x) => x.name === "automation.run_scenario")!, new Set())!;
  };
  const RUN_OK = rpc({ structuredContent: { success: true, data: { status: "queued", run_id: "r1" } } });

  it("BC-1: CUSTOMER_TOOLS_ALLOWED carries the two automation tools; customerToolsOf keeps them", () => {
    for (const n of AUTO) assert.ok(site.CUSTOMER_TOOLS_ALLOWED.has(n) && site.CUSTOMER_AUTOMATION_TOOLS.has(n));
    assert.equal(site.CUSTOMER_AUTOMATION_TOOLS.size, 2);
    assert.deepEqual(site.customerToolsOf(["automation.run_scenario", "orders.create", "knowledge.search"]), ["knowledge.search", "automation.run_scenario"]);
  });

  it("BC-1: Guru opened run_scenario ⇒ offered; not opened ⇒ not; any other write tool ⇒ never", async () => {
    const ax = axis({ customerTools: [...OPENED, ...AUTO, "orders.create"] });
    await defs.attachSiteTools(ax);
    const names = ax.siteTools?.map((d) => d.name) ?? [];
    assert.ok(names.includes("automation.run_scenario") && names.includes("automation.list_scenarios"), names.join());
    assert.ok(!names.includes("orders.create"), "a write tool outside the two never reaches a customer turn");
    const k = keys(ax);
    assert.ok(k.includes("automation_run_scenario") && k.includes("automation_list_scenarios"), k.join());
    assert.ok(!k.includes("orders_create"));

    const closed = axis({ customerTools: [...OPENED] });
    await defs.attachSiteTools(closed);
    assert.ok(!(closed.siteTools ?? []).some((d) => AUTO.includes(d.name)));
    assert.ok(!keys(closed).includes("automation_run_scenario"));

    const forced = axis({ customerTools: ["orders.create"] });
    forced.siteTools = site.parseToolsList(TOOLS_LIST as never);
    assert.equal(defs.customerSiteToolAllowed(forced.siteTools.find((x) => x.name === "orders.create")!, forced), false);
  });

  it("BC-2: a customer call carries x-bizcity-guest-hash; the shared listing does not", async () => {
    const ax = axis({ customerTools: [...AUTO], guestHash: GUEST, traceId: "zh-9-g1" });
    await defs.attachSiteTools(ax);
    assert.equal(requests[0]!.body.method, "tools/list");
    assert.equal(requests[0]!.guest, undefined);
    answer = (b) => (b.method === "tools/list" ? rpc(TOOLS_LIST) : RUN_OK);
    await run(runDef(ax).build({ axis: ax, isolated: false } as never), { scenario: "dat_lich" });
    const call = requests.at(-1)!;
    assert.equal(call.principal, "guru:public");
    assert.equal(call.guest, GUEST);
  });

  it("S70-1: a chat-page customer turn tells the site WHICH page (x-bizcity-channel) on tools/list AND on the call; wrong shape / owner principal ⇒ no header", async () => {
    const ax = axis({ customerTools: [...AUTO], traceId: "zh-9-ch1", channelRef: "messenger:109638961896174" });
    await defs.attachSiteTools(ax);
    assert.equal(requests[0]!.body.method, "tools/list");
    assert.equal(requests[0]!.channel, "messenger:109638961896174");
    assert.deepEqual(client.bizcityChannelHeader({ principalHash: "ab".repeat(32), channel: "messenger:109638961896174" }), {});
    for (const bad of ["", "messenger", "Messenger:12345", "messenger:12", "messenger:1234x", "a:12345"]) assert.deepEqual(client.bizcityChannelHeader({ principalHash: "guru:public", channel: bad }), {}, bad);
    assert.equal(site.guruPublicScopeOf({ tenantId: KEY, accountId: ACC, traceId: "t", customerTools: [...AUTO], channelRef: "bad" })!.channel, undefined);
    // S70-3b: the customer uid rides only with a valid channel and only as digits
    assert.equal(site.guruPublicScopeOf({ tenantId: KEY, accountId: ACC, traceId: "t", customerTools: [...AUTO], channelRef: "messenger:109638961896174", customerUid: "24681357" })!.customer, "24681357");
    assert.equal(site.guruPublicScopeOf({ tenantId: KEY, accountId: ACC, traceId: "t", customerTools: [...AUTO], customerUid: "24681357" })!.customer, undefined);
    assert.equal(site.guruPublicScopeOf({ tenantId: KEY, accountId: ACC, traceId: "t", customerTools: [...AUTO], channelRef: "messenger:109638961896174", customerUid: "2x" })!.customer, undefined);
  });

  it("S70-3b: send_order_payment calls order.pay_info as guru:public WITH the channel + customer headers, queues the payment from the SITE answer; a site refusal queues nothing", async () => {
    const { createSendOrderPaymentTool } = await import("./channel-order-payment-tool.js");
    const ax = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-pay1", channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    answer = () => rpc({ structuredContent: { success: true, data: { contract: "order-pay-info@1.0.0", order_id: 901, number: "901", total: 420000, currency: "VND", pay_url: "https://s.test/pay/901", qr_image_url: "https://api.vietqr.io/970436/1/420000/ABC901/qr_only.jpg", bank: { name: "VCB", account_number: "0011", account_name: "A" }, transfer_note: "ABC901" } } });
    const t = createSendOrderPaymentTool({ axis: ax, isolated: false } as never);
    const out = String(await run(t, { order_id: 901 }));
    const call = requests.at(-1)!;
    assert.equal((call.body.params as { name: string }).name, "order.pay_info");
    assert.equal(call.principal, "guru:public");
    assert.equal(call.channel, "messenger:109638961896174");
    assert.equal(requests.at(-1) && (requests.at(-1) as unknown as { customer?: string }).customer, "24681357");
    assert.equal(ax.outboundPayment?.orderId, 901);
    assert.equal(ax.outboundPayment?.note, "ABC901");
    assert.deepEqual((ax as TurnAxis).mcpCalls?.map((c) => c.tool), ["order.pay_info"], "S116-B5: payment info leaves a ledger-bound call"); // [2026-10-16 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
    assert.ok(!out.includes("0011") && !out.includes("s.test/pay"), "the model is never told the account or the link");
    // site refuses (someone else's order) ⇒ nothing queued
    const ax2 = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-pay2", channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    answer = () => rpc({ isError: true, structuredContent: { success: false, error: { code: "MCP_NOT_FOUND", message: "Không tìm thấy đơn hàng của bạn." } } });
    const out2 = JSON.stringify(await run(createSendOrderPaymentTool({ axis: ax2, isolated: false } as never), { order_id: 5 }));
    assert.match(out2, /order_not_found/);
    assert.equal(ax2.outboundPayment, undefined);
  });

  it("S115: place_order = preview then confirm; the confirm replays the previewed arguments with the site's token; the payment comes from the site and is queued; one confirmation = one attempt", async () => {
    const { createPlaceOrderTool, bizcityResetPendingOrders } = await import("./channel-place-order-tool.js");
    bizcityResetPendingOrders();
    const mkAxis = () => axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-po" + Math.random(), channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    const ax = mkAxis();
    const tctx = (a: unknown) => ({ axis: a, isolated: false, account: { id: "web-k" }, message: { threadId: "messenger:109638961896174:24681357" } }) as never;
    const t = createPlaceOrderTool(tctx(ax));
    const args = { items: [{ ref: "product:42", qty: 2 }], customer: { name: "Nguyễn Lan", phone: "0912345678", address: "12 Lê Lợi, Q1" } };
    answer = () => rpc({ structuredContent: { success: true, data: { status: "needs_confirmation", preview: { summary: "Đặt hàng: 2 × Áo A = 450.000đ. Giao: Nguyễn Lan, •••••••678, 12 Lê Lợi, Q1." }, confirm_token: "mcp_confirm_TOKEN123" } } });
    const out1 = String(await run(t, args));
    assert.match(out1, /BẢN XEM TRƯỚC/);
    assert.match(out1, /450.000đ/);
    const first = requests.at(-1)!;
    assert.equal((first.body.params as { name: string }).name, "order.place");
    assert.equal(first.principal, "guru:public");
    assert.equal(first.channel, "messenger:109638961896174");
    assert.equal(first.customer, "24681357");
    assert.equal(ax.outboundPayment, undefined, "nothing is queued by a preview");
    assert.deepEqual((ax as TurnAxis).mcpCalls?.map((c) => [c.tool, c.ok]), [["order.place.preview", true]], "S116-B5: the preview leaves a ledger-bound call under its OWN name (not a job)"); // [2026-10-16 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
    // confirm without a preview, or from another conversation ⇒ refused, no site call
    const before = requests.length;
    const other = createPlaceOrderTool({ axis: mkAxis(), isolated: false, account: { id: "web-k" }, message: { threadId: "messenger:109638961896174:99999999" } } as never);
    assert.match(JSON.stringify(await run(other, { confirm: true })), /order_confirm_missing/);
    assert.equal(requests.length, before);
    // the model cannot change the order between preview and confirm: the confirm sends the PREVIEWED arguments + the site token
    answer = () => rpc({ structuredContent: { success: true, data: { status: "done", order_id: 901, total: 450000, currency: "VND", payment: { order_id: 901, number: "901", total: 450000, currency: "VND", pay_url: "https://s.test/pay/901", qr_image_url: "https://api.vietqr.io/x.jpg", bank: { name: "VCB", account_number: "0011", account_name: "A" }, transfer_note: "ABC901" } } } });
    const out2 = String(await run(t, { confirm: true, items: [{ ref: "product:42", qty: 1 }] }));
    const second = requests.at(-1)!;
    const sent = (second.body.params as { arguments: Record<string, unknown> }).arguments;
    assert.equal(sent.confirm_token, "mcp_confirm_TOKEN123");
    assert.deepEqual(sent.items, [{ ref: "product:42", qty: 2 }], "previewed arguments, not the ones the model passed now");
    const queued = (ax as TurnAxis).outboundPayment;
    assert.equal(queued?.orderId, 901);
    assert.equal(queued?.note, "ABC901");
    assert.deepEqual((ax as TurnAxis).mcpCalls?.map((c) => [c.tool, c.ok]), [["order.place.preview", true], ["order.place", true]], "S116-B5: the real placement leaves exactly one more ledger-bound call"); // [2026-10-16 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
    assert.ok(!out2.includes("0011") && !out2.includes("s.test/pay"), "the model is never told the account or the link");
    // one confirmation = one attempt
    assert.match(JSON.stringify(await run(t, { confirm: true })), /order_confirm_missing/);
  });

  it("S115: place_order names the product from what was OFFERED (no new search) and retries a slow website once at the preview", async () => {
    const { createPlaceOrderTool, bizcityResetPendingOrders } = await import("./channel-place-order-tool.js");
    const off = await import("../consult/offered-products.js");
    bizcityResetPendingOrders();
    off.bizcityResetOffered();
    const ax = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-off", channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    const t = createPlaceOrderTool({ axis: ax, isolated: false, account: { id: "web-k" }, message: { threadId: "m:off" } } as never);
    // no id/name at all: asks, never guesses, never calls the site
    const before = requests.length;
    assert.match(JSON.stringify(await run(t, { items: [{ qty: 2 }] })), /order_product_unknown/);
    assert.equal(requests.length, before);
    // nothing offered yet but a NAME: the website finds the product itself
    answer = () => rpc({ structuredContent: { success: true, data: { status: "needs_confirmation", preview: { summary: "x" }, confirm_token: "mcp_confirm_N1" } } });
    await run(t, { items: [{ name: "Kem Da Bon Bon", qty: 2 }], customer: { name: "Chu", phone: "0931576886", address: "Yên Phụ, Hà Nội" } });
    assert.deepEqual((requests.at(-1)!.body.params as { arguments: { items: unknown } }).arguments.items, [{ name: "Kem Da Bon Bon", qty: 2 }]);
    bizcityResetPendingOrders();
    off.bizcityRememberOffered(off.offeredKey(ax), [{ ref: "product:412", title: "Kem Da Bon Bon" }]);
    let calls = 0;
    answer = () => {
      calls++;
      return calls === 1 ? { status: 504, body: {} } : rpc({ structuredContent: { success: true, data: { status: "needs_confirmation", preview: { summary: "Đặt hàng: 2 × Kem = 160.000đ" }, confirm_token: "mcp_confirm_T9" } } });
    };
    const out = String(await run(t, { items: [{ name: "kem da bon bon", qty: 2 }], customer: { name: "Chu", phone: "0931576886", address: "Yên Phụ, Hà Nội" } }));
    assert.match(out, /BẢN XEM TRƯỚC/);
    assert.equal(calls, 2, "one retry after the timeout");
    const sent = (requests.at(-1)!.body.params as { arguments: { items: unknown } }).arguments.items;
    assert.deepEqual(sent, [{ ref: "product:412", qty: 2 }]);
  });

  it("S115 (prod 2026-10-15): two place_order calls in ONE turn use different idempotency keys; an invented product_id is replaced by the NAME", async () => {
    const { createPlaceOrderTool, bizcityResetPendingOrders } = await import("./channel-place-order-tool.js");
    const off = await import("../consult/offered-products.js");
    bizcityResetPendingOrders();
    off.bizcityResetOffered();
    const ax = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-seq", channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    const t = createPlaceOrderTool({ axis: ax, isolated: false, account: { id: "web-k" }, message: { threadId: "m:seq" } } as never);
    const keys: string[] = [];
    answer = (b) => { keys.push(String(((b.params as { _meta?: { idempotency_key?: string } })._meta ?? {}).idempotency_key)); return rpc({ structuredContent: { success: true, data: { status: "needs_confirmation", preview: { summary: "x" }, confirm_token: "mcp_confirm_S" + keys.length } } }); };
    const cust = { name: "Chu", phone: "0931576886", address: "Yên Phụ, Hà Nội" };
    // the model invents product_id 1 and also gives the name: the cell sends the NAME, not the invented id
    await run(t, { items: [{ product_id: 1, name: "Kem Bon Bon", qty: 2 }], customer: cust });
    assert.deepEqual((requests.at(-1)!.body.params as { arguments: { items: unknown } }).arguments.items, [{ name: "Kem Bon Bon", qty: 2 }]);
    // an id the search of THIS turn returned is trusted
    ax.consultItems = [{ ref: "product:6611", title: "Kem" } as never];
    await run(t, { items: [{ product_id: 6611, qty: 2 }], customer: cust });
    assert.deepEqual((requests.at(-1)!.body.params as { arguments: { items: unknown } }).arguments.items, [{ product_id: 6611, qty: 2 }]);
    assert.equal(keys.length, 2);
    assert.notEqual(keys[0], keys[1], "the site replays a stored answer for a repeated key - each call needs its own");
    // an invented id with no name at all: asks, no call
    const n = requests.length;
    assert.match(JSON.stringify(await run(t, { items: [{ product_id: 1, qty: 2 }], customer: cust })), /order_product_unknown/);
    assert.equal(requests.length, n);
  });

  it("S115: place_order without a recognised channel customer asks for staff, never calls the site; a site refusal keeps no pending", async () => {
    const { createPlaceOrderTool, bizcityResetPendingOrders, bizcityPendingOrderOf } = await import("./channel-place-order-tool.js");
    bizcityResetPendingOrders();
    const noCustomer = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-po2", channelRef: "messenger:109638961896174" });
    const before = requests.length;
    const t0 = createPlaceOrderTool({ axis: noCustomer, isolated: false, account: { id: "web-k" }, message: { threadId: "m:1" } } as never);
    assert.match(JSON.stringify(await run(t0, { items: [{ ref: "product:42", qty: 1 }] })), /order_unavailable/);
    assert.equal(requests.length, before);
    const ax = axis({ surface: "channel", customerTools: [...AUTO], traceId: "zh-9-po3", channelRef: "messenger:109638961896174", channelCustomerUid: "24681357" });
    const t = createPlaceOrderTool({ axis: ax, isolated: false, account: { id: "web-k" }, message: { threadId: "m:2" } } as never);
    answer = () => rpc({ isError: true, structuredContent: { success: false, code: "MCP_QUERY_INVALID", message: "Cần đủ tên người nhận, số điện thoại và địa chỉ giao hàng (thiếu: phone).", error: { code: "MCP_QUERY_INVALID", retryable: false, details: [] } } });
    const out = JSON.stringify(await run(t, { items: [{ ref: "product:42", qty: 1 }], customer: { name: "Lan" } }));
    assert.match(out, /thiếu: phone/);
    assert.equal(bizcityPendingOrderOf("web-k:m:2"), undefined);
  });

  it("BC-2: never on an owner principal; a malformed hash is never sent", () => {
    assert.deepEqual(client.bizcityGuestHashHeader({ principalHash: "ab".repeat(32), guestHash: GUEST }), {});
    assert.deepEqual(client.bizcityGuestHashHeader({ principalHash: "guru:public", guestHash: "xyz" }), {});
    assert.deepEqual(client.bizcityGuestHashHeader({ principalHash: "guru:public" }), {});
    assert.deepEqual(client.bizcityGuestHashHeader({ principalHash: "guru:public", guestHash: GUEST.toUpperCase() }), { "x-bizcity-guest-hash": GUEST });
    assert.equal(site.guruPublicScopeOf({ tenantId: KEY, accountId: ACC, traceId: "t", customerTools: [...AUTO], guestHash: "12" })!.guestHash, undefined);
    const owner = axis({ role: "owner", modes: ["automation"], blocks: ["base", "owner_agent"], userHash: "ab".repeat(32), guestHash: GUEST });
    assert.equal(site.turnSiteScopeOf(owner)!.guestHash, undefined, "owner/staff scope never carries a guest hash");
  });

  it("BC-2: an owner turn's site call sends no guest header", async () => {
    const owner = axis({ role: "owner", modes: ["automation"], blocks: ["base", "owner_agent"], userHash: "ab".repeat(32) });
    answer = () => RUN_OK;
    await run(runDef(owner).build({ axis: owner, isolated: false } as never), { scenario: "dat_lich" });
    assert.equal(requests.at(-1)!.principal, "ab".repeat(32));
    assert.equal(requests.at(-1)!.guest, undefined);
  });

  it("BC-2: bizcityGuestHash is 64 hex, stable per (tenant, uid), different across tenants", async () => {
    const { bizcityGuestHash } = await import("../../brain-core/mcp/guest-hash.js");
    assert.match(bizcityGuestHash(KEY, "123"), /^[0-9a-f]{64}$/);
    assert.equal(bizcityGuestHash(KEY, "123"), bizcityGuestHash(KEY, " 123 "));
    assert.notEqual(bizcityGuestHash(KEY, "123"), bizcityGuestHash(KEY + 1, "123"));
  });

  it("BC-4: over the per-number daily cap ⇒ refusal text, no site call; only successful site calls count", async () => {
    const tuning = await import("../../config/runtime-tuning-settings.js");
    const capAcc = "900077";
    await tuning.setAccountTuning(capAcc, 0, "AUTOMATION_GUEST_RUNS_PER_DAY", 2);
    try {
      const ax = axis({ accountId: capAcc, customerTools: [...AUTO], guestHash: GUEST });
      const exec = runDef(ax).build({ axis: ax, isolated: false } as never);
      answer = () => ({ status: 502, body: { ok: false, code: "site_down", message: "x" } });
      await run(exec, { scenario: "dat_lich" }); // failed ⇒ refunded, not counted
      answer = () => RUN_OK;
      await run(exec, { scenario: "dat_lich" });
      await run(exec, { scenario: "dat_lich" });
      const before = requests.length;
      assert.equal(before, 3);
      const out = await run(exec, { scenario: "dat_lich" });
      assert.equal(requests.length, before, "over the cap ⇒ the site is not called");
      assert.deepEqual(out, { ok: false, loi: "Hôm nay cửa hàng đã nhận đủ yêu cầu tự động, bạn thử lại ngày mai nhé." });
      const other = axis({ accountId: "900078", customerTools: [...AUTO], guestHash: GUEST });
      await run(runDef(other).build({ axis: other, isolated: false } as never), { scenario: "dat_lich" });
      assert.equal(requests.length, before + 1, "the cap is per number");
    } finally {
      await tuning.setAccountTuning(capAcc, 0, "AUTOMATION_GUEST_RUNS_PER_DAY", null);
    }
  });
});
