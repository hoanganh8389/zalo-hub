/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B7/A5/G2/B4/D2 — khách thấy commerce.search_products khi Guru mở; contact ở mức trên cùng;
// kết quả tư vấn ⇒ khối đã chọn + consultItems; send_product_card chỉ ref của lượt; job_due 4 tool đọc, một `_degraded` ⇒ "chưa có dữ liệu", không số
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";
import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";

type Json = Record<string, unknown>;
let dataDir: string;
let client: typeof import("../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../brain-core/mcp/site-tools.js");
let defs: typeof import("./site-tool-definitions.js");
let registry: typeof import("./tool-registry.js");
let card: typeof import("./send-product-card-tool.js");
let failure: typeof import("./tool-failure-result.js");
let checksum: typeof import("../../../contracts/checksum.js");

const KEY = 11;
const ACC = "110001";
const UID = "8409998887776";
const HASH = "ab12".repeat(16);

const meta = (over: Json = {}) => ({ bizcity: { mode: "stock", scopes: ["commerce.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff", "customer"], scope: "thread", ...over } });
const SEARCH = { name: "commerce.search_products", title: "Tìm sản phẩm", description: "Tìm sản phẩm theo nhu cầu", inputSchema: { type: "object", properties: { q: { type: "string" }, need: { type: "object" } } }, annotations: { readOnlyHint: true }, _meta: meta() };
const READS = ["report.revenue_daily", "order.list_recent", "stock.low_items", "crm.report"].map((name) => ({ name, title: name, description: name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "sales", scopes: [], confirm: "never", group: "action", roles: ["owner", "staff"], llm_alias: `x_${name.replace(/\./g, "_")}` } } }));

let requests: { body: Json; principal: string }[] = [];
let answer: (body: Json) => { status: number; body: unknown } = () => ({ status: 500, body: {} });
const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Json;
  const h = (init?.headers ?? {}) as Record<string, string>;
  requests.push({ body, principal: h["x-bizcity-principal"] ?? "" });
  const a = answer(body);
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const rpc = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result } });
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

let PRODUCT: Json;
let D_SEARCH: SiteToolDescriptor;
let D_READS: SiteToolDescriptor[];

const customer = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "customer", modes: [], blocks: ["base"], userHash: "", traceId: "zh-11-t1", tenantId: KEY, accountId: ACC,
  capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  customerTools: ["commerce.search_products"], consult: { enabled: true, minScore: 60 }, ...over,
});
const owner = (over: Partial<TurnAxis> = {}): TurnAxis => customer({ role: "owner", modes: ["sales", "orders", "stock"], blocks: ["base", "owner_agent"], userHash: HASH, customerTools: [], ...over });
const ctxOf = (ax: TurnAxis, msg: Json = {}) => ({ axis: ax, isolated: false, account: { id: ACC, tenantId: KEY }, message: { threadId: UID, senderId: UID, senderName: "Lan 0912345678", isGroup: false, text: "sữa cho bé 1 tuổi", ...msg } }) as never;
const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [], tenantId: KEY } as never });

before(async () => {
  dataDir = setupTestEnv();
  checksum = await import("../../../contracts/checksum.js");
  client = await import("../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../brain-core/mcp/site-tools.js");
  defs = await import("./site-tool-definitions.js");
  registry = await import("./tool-registry.js");
  card = await import("./send-product-card-tool.js");
  failure = await import("./tool-failure-result.js");
  client.setHubMcpFetchForTest(fakeFetch);
  PRODUCT = (JSON.parse(fs.readFileSync(path.join(checksum.consultDir(), "consult.product.json"), "utf8")) as { example: Json }).example;
  D_SEARCH = site.parseSiteToolDescriptor(SEARCH)!;
  D_READS = READS.map((r) => site.parseSiteToolDescriptor(r)!);
});

beforeEach(() => {
  requests = [];
  site.resetSiteToolsCacheForTest();
});

after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});

describe("S95-B7 — khách thấy commerce.search_products chỉ khi Guru mở", () => {
  it("Guru mở ⇒ có trong schema khách; không mở ⇒ không", () => {
    assert.equal(defs.customerSiteToolAllowed(D_SEARCH, customer()), true);
    assert.equal(defs.customerSiteToolAllowed(D_SEARCH, customer({ customerTools: [] })), false);
    const keys = (ax: TurnAxis) => registry.listAvailableTools(scope(), { axis: ax }).map((t) => t.key);
    assert.ok(keys(customer({ siteTools: [D_SEARCH] })).includes("commerce_search_products"));
    assert.ok(!keys(customer({ siteTools: [D_SEARCH], customerTools: [] })).includes("commerce_search_products"));
  });
});

describe("S95-A5 + S95-G2 — lời gọi tìm của khách: contact ở mức trên cùng, model đọc khối đã chọn", () => {
  it("args.contact = (số, UID, tên bỏ SĐT); không trong need/input; kết quả = khối, không JSON thô; consultItems = món đã chọn", async () => {
    answer = (b) => (b.method === "tools/call" ? rpc({ structuredContent: { success: true, data: PRODUCT } }) : rpc({ tools: [SEARCH] }));
    const ax = customer({ siteTools: [D_SEARCH] });
    const def = defs.siteToolDefinition(D_SEARCH, new Set())!;
    const out = (await run(def.build(ctxOf(ax)), { need: { for_whom: "trẻ em", age: 1 } })) as string;
    const call = requests.find((r) => r.body.method === "tools/call")!;
    const args = (call.body.params as Json).arguments as Json;
    assert.deepEqual(args.contact, { platform: "zalo", channel_ref: ACC, platform_uid: UID, display_name: "Lan" });
    assert.equal("contact" in (args.need as Json), false);
    assert.equal(call.principal, "guru:public");
    assert.equal(typeof out, "string");
    assert.match(out, /Kết quả tư vấn \(consult-result@1/);
    assert.doesNotMatch(out, /"contract"/);
    assert.deepEqual(ax.consultItems?.map((i) => i.ref), ["product:412", "product:801"]);
  });
  it("nhóm ⇒ không có contact; Guru tắt tư vấn ⇒ JSON như cũ nhưng thẻ vẫn có ref", async () => {
    answer = (b) => (b.method === "tools/call" ? rpc({ structuredContent: { success: true, data: PRODUCT } }) : rpc({ tools: [SEARCH] }));
    const ax = customer({ siteTools: [D_SEARCH], consult: { enabled: false, minScore: 60 } });
    const out = (await run(defs.siteToolDefinition(D_SEARCH, new Set())!.build(ctxOf(ax, { isGroup: true })), { q: "sữa" })) as string;
    const args = (requests.find((r) => r.body.method === "tools/call")!.body.params as Json).arguments as Json;
    assert.equal("contact" in args, false);
    assert.doesNotMatch(out, /Kết quả tư vấn/);
    assert.equal(ax.consultItems?.length, 2);
  });
});

describe("S95-B4/F8 — send_product_card", () => {
  const item = { ref: "product:412", title: "Sữa bột A", facts: { price: 545000, currency: "VND", stock: "instock" }, media: { image_url: "https://shop.example/412.jpg" }, link: "https://shop.example/p/412", advice: null, match: { score: 92, basis: "advice", reasons: [], gaps: [], excluded_by: [] }, next_tool: "order", compliance: "" } as never;
  const mk = (ax: TurnAxis, deps: Parameters<typeof card.createSendProductCardTool>[1], sent: string[]) =>
    card.createSendProductCardTool({ ...(ctxOf(ax) as object), ghiNhanDaGui: (t: string) => sent.push(t) } as never, deps);

  it("ref không có trong kết quả tư vấn của lượt ⇒ consult_card_unknown_ref (không gửi gì)", async () => {
    const sent: string[] = [];
    const out = await run(mk(customer({ consultItems: [item] }), { sendText: async () => assert.fail("không gửi"), reserve: async () => true }, sent), { refs: ["product:999"] });
    assert.ok(failure.laKetQuaLoi?.(out) ?? (out as { ok?: boolean }).ok === false);
    assert.match(JSON.stringify(out), /consult_card_unknown_ref/);
    assert.equal(sent.length, 0);
  });
  it("ảnh tải lỗi ⇒ gửi chữ (tên, giá · còn hàng, link)", async () => {
    const sent: string[] = [];
    const texts: string[] = [];
    const out = (await run(mk(customer({ consultItems: [item] }), { download: async () => { throw new Error("timeout"); }, sendText: async (t) => void texts.push(t), reserve: async () => true }, sent), { refs: ["product:412"] })) as string;
    assert.match(out, /Đã gửi 1 thẻ/);
    assert.deepEqual(texts, ["Sữa bột A\n545.000đ · còn hàng\nhttps://shop.example/p/412"]);
    assert.equal(sent.length, 1);
  });
  it("ảnh tải được ⇒ gửi ảnh kèm caption", async () => {
    const imgs: string[] = [];
    const out = (await run(mk(customer({ consultItems: [item] }), { download: async () => ({ data: Buffer.from("x"), fileName: "412.jpg" }), withFile: async (_n, _d, use) => use("/tmp/412.jpg"), sendImage: async (_p, c) => void imgs.push(c), reserve: async () => true }, []), { refs: ["product:412"] })) as string;
    assert.match(out, /Đã gửi 1 thẻ/);
    assert.equal(imgs.length, 1);
  });
  it("hết trần ngày ⇒ lỗi product_card_cap, không gửi", async () => {
    const out = await run(mk(customer({ consultItems: [item] }), { sendText: async () => assert.fail("không gửi"), reserve: async () => false }, []), { refs: ["product:412"] });
    assert.match(JSON.stringify(out), /product_card_cap/);
  });
  it("chỉ vào schema khi lượt có commerce.search_products; job_due ⇒ không", () => {
    const keys = (ax: TurnAxis) => registry.listAvailableTools(scope(), { axis: ax }).map((t) => t.key);
    assert.ok(keys(customer({ siteTools: [D_SEARCH] })).includes("send_product_card"));
    assert.ok(!keys(customer({ siteTools: [] })).includes("send_product_card"));
    assert.ok(!keys(owner({ siteTools: [D_SEARCH], jobDue: { publishScenario: null, scenarioRuns: 0, runId: "r", eventId: 1 } })).includes("send_product_card"));
  });
});

describe("S95-D2 — lượt job_due: 4 tool đọc, một `_degraded` ⇒ dòng «chưa có dữ liệu», không số", () => {
  it("bốn tool đọc đều vào lượt job_due; tool _degraded không đưa con số nào cho model", async () => {
    const jobDue = { publishScenario: null, scenarioRuns: 0, runId: "run_1", eventId: 5 };
    const ax = owner({ siteTools: D_READS, jobDue });
    const avail = D_READS.map((d) => defs.siteToolDefinition(d, new Set())!).filter((def) => def.turnAvailable!({ axis: ax, guruNotebooks: false, tenantId: KEY }));
    assert.equal(avail.length, 4);
    answer = (b) => {
      const name = ((b.params as Json | undefined)?.name ?? "") as string;
      if (name === "stock.low_items") return rpc({ structuredContent: { success: true, data: { _degraded: true, reason: "woocommerce_unavailable", total_products: 0, low_stock_count: 0 } } });
      return rpc({ structuredContent: { success: true, data: { total: 1234567, as_of: "2026-10-09T08:00:00Z" } } });
    };
    const outs: string[] = [];
    for (const def of avail) outs.push(String(await run(def.build(ctxOf(ax)), {})));
    const degraded = outs[D_READS.findIndex((d) => d.name === "stock.low_items")]!;
    assert.match(degraded, /chưa có dữ liệu/);
    assert.doesNotMatch(degraded, /\d/, "không con số nào");
    assert.ok(outs.filter((o) => /1234567/.test(o)).length === 3, "ba tool còn lại vẫn trả số như cũ");
  });
});

// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3/C8 — khoá ảo luật bác sĩ + nhãn CRM (nội dung chỉ đo bằng eval S95-G10)
describe("S95-G3/C8 — khối luật theo khoá ảo", () => {
  it("khách: luật bác sĩ + phạm vi danh mục + không nói nhãn; chủ: luật bác sĩ + được thấy nhãn, không đổi giai đoạn; khoá ảo không bật luật chung", async () => {
    const rules = await import("../persona-tool-rules.js");
    const c = rules.toolPersonaSections([rules.CONSULT_CUSTOMER_RULE_KEY, rules.LABELS_CUSTOMER_RULE_KEY]).join("\n");
    assert.match(c, /đúng MỘT câu, gộp tối đa 3 ý/);
    assert.match(c, /ngoài các nhóm hàng bạn được giao/);
    assert.match(c, /TUYỆT ĐỐI không nói hay ám chỉ các nhãn/);
    assert.doesNotMatch(c, /Quy tắc kể tiến trình/, "khoá ảo không phải tool");
    const a = rules.toolPersonaSections([rules.CONSULT_AGENT_RULE_KEY, rules.LABELS_AGENT_RULE_KEY]).join("\n");
    assert.doesNotMatch(a, /ngoài các nhóm hàng bạn được giao/);
    assert.match(a, /KHÔNG tự đổi giai đoạn pipeline/);
    assert.match(rules.toolPersonaSections(["product_lookup"]).join("\n"), /nêu ĐÚNG TÊN/);
  });
});

// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2/F2b — gói catalog_map: resource nhóm (cache cell), lọc phạm vi cho khách, tóm tắt chỉ khi có ý định sản phẩm
describe("S95-F2/F2b — catalog_map trong lượt", () => {
  it("resource bizcity://product/group/{id}: khách ngoài phạm vi ⇒ not_found; chủ thấy hết; tóm tắt chỉ khi có ý định", async () => {
    const store = await import("../../brain-core/packs/store.js");
    const items = await import("../../brain-core/packs/pack-items.js");
    const res = await import("../../brain-core/mcp/resources.js");
    const turn = await import("../consult/consult-turn.js");
    const groups = [{ id: 30, name: "Sữa", parent: 0, count: 9 }, { id: 31, name: "Sữa bột trẻ em", parent: 30, count: 5 }, { id: 40, name: "Bỉm", parent: 0, count: 3 }];
    await store.replacePack(KEY, ACC, { kind: "catalog_map", userHash: store.SITE_PACK_HASH, version: "v-cm", asOf: "2026-10-09T08:00:00Z", items: items.cleanPackItems("catalog_map", groups) });
    const t = (role: "customer" | "owner", ids?: number[]) => ({ role, modes: role === "owner" ? ["stock"] : [], userHash: role === "owner" ? HASH : "", traceId: "t", tenantId: KEY, accountId: ACC, productCatIds: ids });
    const r1 = await res.resolveResource("bizcity://product/group/30", t("customer", [30]), { cacheOnly: true });
    assert.ok(r1.ok);
    assert.deepEqual((JSON.parse((r1 as { text: string }).text) as { children: { id: number }[] }).children.map((c) => c.id), [31]);
    assert.deepEqual(await res.resolveResource("bizcity://product/group/40", t("customer", [30]), { cacheOnly: true }), { ok: false, uri: "bizcity://product/group/40", code: "not_found" });
    assert.ok((await res.resolveResource("bizcity://product/group/40", t("owner"), { cacheOnly: true })).ok);
    const ax = customer({ productCatIds: [30] });
    const s = await turn.bizcityCatalogMapSectionForTurn({ tenantId: KEY, accountId: ACC, text: "shop có sữa bột không", axis: ax });
    assert.match(s, /Sữa \(#30\)/);
    assert.doesNotMatch(s, /Bỉm/);
    assert.ok(ax.packsRead.some((p) => p.kind === "catalog_map"));
    assert.equal(await turn.bizcityCatalogMapSectionForTurn({ tenantId: KEY, accountId: ACC, text: "chào shop", axis: customer() }), "");
  });
});
