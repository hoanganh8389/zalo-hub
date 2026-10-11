// @axis twin-agent-axis@1 tool biz_sales
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

/**
 * PHASE-0.87 BC-4 - owner data tools over the wave-2 packs: every result carries `as_of` and lands in `packs_read`;
 * customer turn / missing mode / another principal ⇒ refusal code, no data; PII stays masked; numbers are never
 * invented outside what the pack covers.
 */

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let items: typeof import("../../../brain-core/packs/pack-items.js");
let sales: typeof import("./biz-sales-tool.js");
let orders: typeof import("./biz-orders-tool.js");
let customers: typeof import("./biz-customer-find-tool.js");
let stock: typeof import("./biz-stock-tool.js");
let astro: typeof import("./astro-self-tool.js");
let failure: typeof import("../tool-failure-result.js");

const KEY = 43;
const ACC = "300001";
const HASH = "cd".repeat(32);
const AS_OF = "2026-10-01T08:59:00Z";
const ALL = ["sales", "orders", "customers", "stock", "astro_self"] as const;

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: [...ALL], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-1",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const call = (t: { execute?: unknown }, input: unknown) =>
  (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  items = await import("../../../brain-core/packs/pack-items.js");
  sales = await import("./biz-sales-tool.js");
  orders = await import("./biz-orders-tool.js");
  customers = await import("./biz-customer-find-tool.js");
  stock = await import("./biz-stock-tool.js");
  astro = await import("./astro-self-tool.js");
  failure = await import("../tool-failure-result.js");
  const put = (kind: (typeof ALL)[number], raw: unknown[]) =>
    store.replacePack(KEY, ACC, { kind, userHash: HASH, version: `v-${kind}`, asOf: AS_OF, items: items.cleanPackItems(kind, raw) });
  await put("sales", [
    { row: "period", grain: "day", date: "2026-09-29", order_count: 3, paid_count: 3, gross: 300000, net: 290000, refunds: 0, aov: 96667, currency: "VND" },
    { row: "period", grain: "day", date: "2026-09-30", order_count: 2, paid_count: 1, gross: 200000, net: 150000, refunds: 50000, aov: 150000, currency: "VND" },
    { row: "period", grain: "month", date: "2026-09", order_count: 40, paid_count: 38, gross: 4000000, net: 3900000, refunds: 100000, aov: 102632, currency: "VND" },
    { row: "top_product", product_id: 7, name: "Hộp 500g", qty: 30, gross: 3600000, currency: "VND" },
  ]);
  await put("orders", [
    { order_ref: "1001", date: "2026-09-30T10:00:00Z", total: 120000, status: "processing", customer_label_masked: "Chị Lan 0912345678", items_count: 1 },
    { order_ref: "1000", date: "2026-09-29T10:00:00Z", total: 220000, status: "completed", customer_label_masked: "Anh Minh", items_count: 2 },
  ]);
  await put("customers", [
    { contact_ref: "c:1", name: "Nguyễn Thị Lan", phone_masked: "0912345678", email: "lan@x.vn", orders: 5, total_spent: 900000, last_order_at: "2026-09-30", crm_stage: "khách quen", last_contact_at: "" },
    { contact_ref: "c:2", name: "Trần Minh", phone_masked: "…321", orders: 1, total_spent: 220000, last_order_at: "2026-09-29", crm_stage: "", last_contact_at: "" },
  ]);
  await put("stock", [
    { product_id: 7, name: "Hộp 500g", stock_qty: 3, status: "low" },
    { product_id: 8, name: "Hộp 1kg", stock_qty: 0, status: "out" },
    { product_id: 9, name: "Không hợp lệ", stock_qty: 50, status: "ok" },
  ]);
  await put("astro_self", [
    { profile_ref: "p:1", natal_summary: "Mặt Trời Sư Tử, Mặt Trăng Song Ngư.", periods: [{ from: "2026-09-01", to: "2026-10-15", highlights: "Tài chính thuận." }, { from: "2026-10-16", to: "2026-11-30", highlights: "Nghỉ ngơi." }] },
  ]);
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("pack-items cleaners (BC-4)", () => {
  it("khách: SĐT còn 3 số cuối, email bị bỏ, nhãn đơn hàng che SĐT; dòng tồn kho trạng thái lạ bị loại", async () => {
    const r = await store.readPack<Record<string, unknown>>(KEY, ACC, "customers", { role: "owner", modes: ["customers"], userHash: HASH });
    assert.ok(r.ok);
    assert.equal(r.items[0]!.phone_masked, "…678");
    assert.equal("email" in r.items[0]!, false);
    assert.equal(items.maskPhone("…321"), "…321", "đã che ⇒ giữ nguyên (idempotent)");
    assert.equal(items.maskPhone("***321"), "…321");
    assert.equal(items.maskPhone("12"), "", "không phải SĐT");
    assert.equal(items.maskLabel("Chị Lan 0912345678"), "Chị Lan …678");
    const st = await store.readPack<unknown>(KEY, ACC, "stock", { role: "owner", modes: ["stock"], userHash: HASH });
    assert.ok(st.ok && st.items.length === 2);
  });
});

describe("biz_sales (BC-4)", () => {
  it("salesWindow + summarizeSales: 7 ngày cộng đúng các dòng ngày, ngoài vùng phủ ⇒ lưu ý không đoán", () => {
    const w = sales.salesWindow("last_7_days", "2026-09-30")!;
    assert.deepEqual([w.from, w.to], ["2026-09-24", "2026-09-30"]);
    assert.equal(sales.salesWindow("last_month", "2026-01-15")!.from, "2025-12");
    assert.equal(sales.salesWindow("custom", "2026-09-30", { from: "2026-09-30", to: "2026-09-01" }), null);
  });

  it("tool: kèm as_of, ghi packs_read, số từ gói; tháng 9 lấy dòng tháng", async () => {
    const ax = axis();
    const out = String(await call(sales.createBizSalesTool({ axis: ax }), { range: "custom", from: "2026-09", to: "2026-09", top_products: true }));
    assert.match(out, new RegExp(`as_of ${AS_OF}`));
    assert.match(out, /40 đơn/);
    assert.match(out, /Hộp 500g/);
    assert.deepEqual(ax.packsRead, [{ kind: "sales", version: "v-sales", as_of: AS_OF }]);
    const days = String(await call(sales.createBizSalesTool({ axis: axis() }), { range: "custom", from: "2026-09-29", to: "2026-09-30" }));
    assert.match(days, /5 đơn/);
    assert.match(days, /thực thu 440\.000 đ/);
    const wide = String(await call(sales.createBizSalesTool({ axis: axis() }), { range: "custom", from: "2026-09-01", to: "2026-09-30" }));
    assert.match(wide, /chỉ có từ 2026-09-29 tới 2026-09-30/, "ngoài vùng phủ ⇒ nói rõ, không ngoại suy");
  });
});

describe("biz_orders / biz_customer_find / biz_stock / astro_self (BC-4)", () => {
  it("orders: lọc trạng thái, SĐT trong nhãn đã che", async () => {
    const out = String(await call(orders.createBizOrdersTool({ axis: axis() }), { status: "processing" }));
    assert.match(out, /#1001/);
    assert.ok(!out.includes("#1000") && !out.includes("0912345678"));
  });

  it("customers: tìm không dấu theo tên, theo 3 số cuối; không lộ SĐT đầy đủ", async () => {
    const byName = String(await call(customers.createBizCustomerFindTool({ axis: axis() }), { query: "nguyen thi lan" }));
    assert.match(byName, /Nguyễn Thị Lan/);
    assert.ok(!byName.includes("0912345678"));
    assert.equal(customers.findCustomers([{ contact_ref: "c", name: "A", phone_masked: "…678", orders: 0, total_spent: 0, last_order_at: "", crm_stage: "", last_contact_at: "" }], { query: "678" }).length, 1);
  });

  it("stock: hết hàng xếp trước; nói rõ danh sách chỉ gồm tồn thấp/hết", async () => {
    const out = String(await call(stock.createBizStockTool({ axis: axis() }), {}));
    assert.ok(out.indexOf("Hộp 1kg") < out.indexOf("Hộp 500g"));
    assert.match(out, /chỉ có sản phẩm tồn thấp hoặc đã hết/);
  });

  it("astro_self: vận hạn quanh ngày hỏi", async () => {
    const out = String(await call(astro.createAstroSelfTool({ axis: axis() }), { date: "2026-10-20" }));
    assert.match(out, /Sư Tử/);
    assert.match(out, /Nghỉ ngơi/);
    assert.ok(!out.includes("Tài chính thuận"));
  });

  it("khách / thiếu mode / principal khác / không axis ⇒ ketQuaLoi có mã, không dữ liệu (cả 5 tool)", async () => {
    const tools = [
      [sales.createBizSalesTool, { range: "today" }],
      [orders.createBizOrdersTool, {}],
      [customers.createBizCustomerFindTool, {}],
      [stock.createBizStockTool, {}],
      [astro.createAstroSelfTool, {}],
    ] as const;
    const cases: [Partial<TurnAxis> | null, RegExp][] = [
      [{ role: "customer", userHash: "" }, /not_owner_turn/],
      [{ modes: ["notebook"] }, /mode_not_allowed/],
      [{ userHash: "ef".repeat(32) }, /not_own_notebook/],
      [{ accountId: "300002" }, /pack_missing/],
      [null, /not_owner_turn/],
    ];
    for (const [make, input] of tools) {
      for (const [over, code] of cases) {
        // W2-9: sales/orders/customers/stock are site-wide (one copy per account, user_hash '') - another principal WITH
        // the mode reads them (staff supervisor); only the per-person astro_self refuses another user_hash.
        if (code.source === "not_own_notebook" && make !== astro.createAstroSelfTool) {
          const ok = await call(make({ axis: axis(over!) }), input);
          assert.ok(!failure.laKetQuaLoi(ok), `${make.name}: gói toàn site đọc được với principal khác có mode`);
          continue;
        }
        const ax = over ? axis(over) : undefined;
        const r = await call(make({ axis: ax }), input);
        assert.ok(failure.laKetQuaLoi(r), `${make.name} ${JSON.stringify(over)}`);
        assert.match((r as { loi: string }).loi, code);
        assert.deepEqual(ax?.packsRead ?? [], []);
      }
    }
  });
});
