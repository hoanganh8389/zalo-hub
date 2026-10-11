// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * PHASE-0.88 L2-6 - `product_lookup` (base tool): customer price questions answered from the cell copy of pack
 * `catalog` (bizcity://product/*), never a Hub call; in the schema only when the number has that copy; the cleaner keeps
 * only the public fields.
 */

let dataDir: string;
let tool: typeof import("./product-lookup-tool.js");
let store: typeof import("../../brain-core/packs/store.js");
let items: typeof import("../../brain-core/packs/pack-items.js");
let registry: typeof import("./tool-registry.js");
let failure: typeof import("./tool-failure-result.js");
let hubClient: typeof import("../../brain-core/mcp/hub-mcp-client.js");

const KEY = 81;
const ACC = "810001";
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });
const account = (id = ACC) => ({ id, tenantId: KEY }) as never;

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "cell-secret-test", HUB_BASE_URL: "https://hub.test/wp-json/bizcity/v1" });
  tool = await import("./product-lookup-tool.js");
  store = await import("../../brain-core/packs/store.js");
  items = await import("../../brain-core/packs/pack-items.js");
  registry = await import("./tool-registry.js");
  failure = await import("./tool-failure-result.js");
  hubClient = await import("../../brain-core/mcp/hub-mcp-client.js");
  await store.replacePack(KEY, ACC, {
    kind: "catalog", userHash: "c3".repeat(32), version: "v-cat", asOf: "2026-10-01T07:00:00Z",
    items: items.cleanPackItems("catalog", [
      { id: 42, name: "Mật ong rừng 500g", price: 120000, currency: "VND", stock: "instock", short_description: "Mật ong nguyên chất", permalink: "https://shop.test/p/42" },
      { id: 43, name: "Mật ong rừng 1kg", price: 220000, currency: "VND", stock: "low", short_description: "", permalink: "" },
      { id: 44, name: "Phấn hoa", price: 0, currency: "VND", stock: "out", short_description: "", permalink: "" },
    ]),
  });
});

after(async () => {
  hubClient.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("pack catalog (L2-6)", () => {
  it("kind catalog: mode stock, audience base; cleaner giữ đúng trường công khai, nhãn tồn chuẩn hoá, link chỉ http(s)", () => {
    assert.equal(store.PACK_KIND_MODE.catalog, "stock");
    assert.ok(store.isBaseAudiencePackKind("catalog"));
    assert.ok(!store.isBaseAudiencePackKind("stock"));
    const out = items.cleanPackItems("catalog", [
      { product_id: 7, name: "Trà", price: "45000", stock_status: "outofstock", short_description: "x", permalink: "javascript:alert(1)", cost_price: 10, stock_qty: 3 },
      { id: 0, name: "hỏng", stock: "instock" },
      { id: 8, name: "", stock: "instock" },
      { id: 9, name: "Không nhãn", stock: "maybe" },
    ]);
    assert.deepEqual(out, [{ id: 7, name: "Trà", price: 45000, currency: "VND", stock: "out", short_description: "x", permalink: "" }]);
  });

  it("readPack: khách đọc được catalog (audience base) nhưng vẫn không đọc được gói của chủ", async () => {
    const cust = { role: "customer" as const, modes: [], userHash: "" };
    const r = await store.readPack(KEY, ACC, "catalog", cust);
    assert.ok(r.ok);
    assert.equal(r.items.length, 3);
    assert.deepEqual(await store.readPack(KEY, ACC, "stock", cust), { ok: false, code: "not_owner_turn" });
    assert.deepEqual(await store.readPack(KEY, "810002", "catalog", cust), { ok: false, code: "pack_missing" });
  });
});

describe("product_lookup (L2-6)", () => {
  it("lượt khách (không axis): trả giá + tình trạng + URI chuẩn + as_of, gõ không dấu vẫn khớp; không gọi Hub", async () => {
    let hubCalls = 0;
    hubClient.setHubMcpFetchForTest((async () => {
      hubCalls++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch);
    const t = tool.createProductLookupTool({ axis: undefined, account: account() });
    const out = String(await run(t, { query: "mat ong 500g" }));
    assert.match(out, /as_of 2026-10-01T07:00:00Z/);
    assert.match(out, /Mật ong rừng 500g: 120\.000 đ · còn hàng \(bizcity:\/\/product\/42\)/);
    assert.match(out, /https:\/\/shop\.test\/p\/42/);
    assert.ok(!out.includes("1kg"), "mọi từ phải có mặt");
    const zero = String(await run(t, { product_id: 44 }));
    assert.match(zero, /Phấn hoa: chưa niêm yết giá .* · hết hàng/);
    assert.ok(!zero.includes("0 đ"));
    const none = await run(t, { query: "sữa ong chúa" });
    assert.equal(failure.laKetQuaLoi(none), false);
    assert.match(String(none), /chưa có thông tin giá/);
    assert.equal(hubCalls, 0);
  });

  it("số chưa có catalog ⇒ ketQuaLoi nói thật, không gọi Hub kể cả lượt chủ", async () => {
    let hubCalls = 0;
    hubClient.setHubMcpFetchForTest((async () => {
      hubCalls++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch);
    const ownerAxis = {
      surface: "zalo_personal", role: "owner", modes: ["stock"], blocks: ["base", "owner_agent"], userHash: "d4".repeat(32), traceId: "t",
      tenantId: KEY, accountId: "810002", capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
    } as never;
    const r = await run(tool.createProductLookupTool({ axis: ownerAxis, account: account("810002") }), { query: "mật ong" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.equal(hubCalls, 0);
  });

  it("schema: product_lookup chỉ có khi số có bản catalog (mọi vai, kể cả khách)", () => {
    const scope = { agent: { disabledTools: [] } as never, account: { disabledTools: [] } };
    assert.ok(!registry.listAvailableTools(scope, {}).some((t) => t.key === "product_lookup"));
    assert.ok(registry.listAvailableTools(scope, { catalog: true }).some((t) => t.key === "product_lookup"));
    const customer = { role: "customer" as const, modes: [], capture: { files: false, remember: false } };
    assert.ok(registry.listAvailableTools(scope, { catalog: true, axis: customer }).some((t) => t.key === "product_lookup"));
  });
});
