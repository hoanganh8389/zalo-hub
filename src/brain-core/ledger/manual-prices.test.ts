/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — bảng giá tay: kiểm dòng, khớp đúng/`*`, token cache, thứ tự provider → manual → price_table → none, route
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { ManualPriceRow } from "./manual-prices.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let manualPriceFor: typeof import("./manual-prices.js").manualPriceFor;
let validateManualPrices: typeof import("./manual-prices.js").validateManualPrices;
const PASSWORD0 = "mat-khau-gia-tay-123";
const dataDir0 = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD0 });
before(async () => {
  ({ manualPriceFor, validateManualPrices } = await import("./manual-prices.js"));
});

const rows: ManualPriceRow[] = [
  { model: "deepseek-chat", input_usd_per_mtok: 0.28, output_usd_per_mtok: 0.42, cached_input_usd_per_mtok: 0.028 },
  { model: "*", input_usd_per_mtok: 1, output_usd_per_mtok: 2 },
];

describe("manualPriceFor", () => {
  it("dòng đúng tên model thắng dòng *", () => {
    const v = manualPriceFor(rows, "deepseek-chat", 1_000_000, 1_000_000);
    assert.ok(Math.abs(v! - 0.7) < 1e-9);
  });
  it("không phân hoa/thường; model lạ rơi về dòng *", () => {
    assert.ok(Math.abs(manualPriceFor(rows, "DeepSeek-Chat", 1_000_000, 0)! - 0.28) < 1e-9);
    assert.ok(Math.abs(manualPriceFor(rows, "other", 1_000_000, 1_000_000)! - 3) < 1e-9);
  });
  it("không có dòng nào khớp (và không có *) ⇒ null", () => {
    assert.equal(manualPriceFor([rows[0]!], "other", 10, 10), null);
    assert.equal(manualPriceFor([], "x", 10, 10), null);
  });
  it("token cache: phần cache tính giá cache, phần còn lại giá input; không có giá cache ⇒ giá input thường", () => {
    const v = manualPriceFor(rows, "deepseek-chat", 1_000_000, 0, 400_000)!;
    assert.ok(Math.abs(v - (600_000 * 0.28 + 400_000 * 0.028) / 1e6) < 1e-12);
    const w = manualPriceFor(rows, "other", 1_000_000, 0, 400_000)!;
    assert.ok(Math.abs(w - 1) < 1e-12);
    const x = manualPriceFor(rows, "deepseek-chat", 100, 0, 999)!; // token cache vượt prompt bị chặn ở prompt
    assert.ok(Math.abs(x - (100 * 0.028) / 1e6) < 1e-15);
  });
});

describe("validateManualPrices", () => {
  it("nhận dòng đúng, chuỗi số, cache tuỳ chọn", () => {
    const v = validateManualPrices([{ model: " m ", input_usd_per_mtok: "0.5", output_usd_per_mtok: 1, cached_input_usd_per_mtok: "" }]);
    assert.deepEqual(v, { ok: true, rows: [{ model: "m", input_usd_per_mtok: 0.5, output_usd_per_mtok: 1 }] });
  });
  it("từ chối: không phải mảng, âm, không phải số, thiếu model, trùng model, quá 200 dòng", () => {
    assert.equal(validateManualPrices({}).ok, false);
    assert.equal(validateManualPrices([{ model: "m", input_usd_per_mtok: -1, output_usd_per_mtok: 1 }]).ok, false);
    assert.equal(validateManualPrices([{ model: "m", input_usd_per_mtok: "abc", output_usd_per_mtok: 1 }]).ok, false);
    assert.equal(validateManualPrices([{ model: "", input_usd_per_mtok: 1, output_usd_per_mtok: 1 }]).ok, false);
    assert.equal(validateManualPrices([{ model: "m", input_usd_per_mtok: 1, output_usd_per_mtok: 1, cached_input_usd_per_mtok: -2 }]).ok, false);
    const dup = { model: "M", input_usd_per_mtok: 1, output_usd_per_mtok: 1 };
    assert.equal(validateManualPrices([dup, { ...dup, model: "m" }]).ok, false);
    const many = Array.from({ length: 201 }, (_, i) => ({ model: `m${i}`, input_usd_per_mtok: 1, output_usd_per_mtok: 1 }));
    assert.equal(validateManualPrices(many).ok, false);
    assert.equal(validateManualPrices(many.slice(0, 200)).ok, true);
  });
});

describe("resolveLlmCost + route", () => {
  let pricing: typeof import("./llm-pricing.js");
  let app: import("hono").Hono;
  let cookie = "";
  const PASSWORD = PASSWORD0;
  before(async () => {
    pricing = await import("./llm-pricing.js");
    const { buildDashboardApp } = await import("../../server/dashboard-server.js");
    app = buildDashboardApp();
    await import("../../conversation/database.js");
    const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
    cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  });
  after(async () => {
    await (await import("../../conversation/database.js")).closeDatabase();
    cleanupTestEnv(dataDir0);
  });

  it("thứ tự: provider thắng bảng tay; bảng tay thắng danh mục; không khớp gì ⇒ none", async () => {
    const m = [{ model: "x", input_usd_per_mtok: 1, output_usd_per_mtok: 1 }];
    const a = await pricing.resolveLlmCost({ providerCostUsd: 0.5, model: "x", promptTokens: 1_000_000, completionTokens: 0, manualRows: m });
    assert.deepEqual(a, { costUsd: 0.5, source: "provider" });
    const b = await pricing.resolveLlmCost({ providerCostUsd: null, model: "x", promptTokens: 1_000_000, completionTokens: 1_000_000, manualRows: m });
    assert.deepEqual(b, { costUsd: 2, source: "manual" });
    const c = await pricing.resolveLlmCost({ providerCostUsd: null, model: "khong-co-model-nay", promptTokens: 0, completionTokens: 0, manualRows: m });
    assert.deepEqual(c, { costUsd: 0, source: "none" });
  });

  it("route: 401 khi chưa đăng nhập; POST sai ⇒ 400 nêu dòng; POST đúng lưu, GET đọc lại, resolveLlmCost dùng bảng đã lưu", async () => {
    assert.equal((await app.request("/api/llm-manual-prices")).status, 401);
    const post = (r: unknown) => app.request("/api/llm-manual-prices", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ rows: r }) });
    const bad = await post([{ model: "a", input_usd_per_mtok: 1, output_usd_per_mtok: -3 }]);
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /Dòng 1/);
    const ok = await post([{ model: "gia-tay", input_usd_per_mtok: 3, output_usd_per_mtok: 6 }]);
    assert.equal(ok.status, 200);
    const got = (await (await app.request("/api/llm-manual-prices", { headers: { cookie } })).json()) as { rows: unknown[]; max_rows: number };
    assert.equal(got.rows.length, 1);
    assert.equal(got.max_rows, 200);
    const r = await pricing.resolveLlmCost({ providerCostUsd: undefined, model: "gia-tay", promptTokens: 1_000_000, completionTokens: 1_000_000 });
    assert.deepEqual(r, { costUsd: 9, source: "manual" });
    assert.equal((await post(Array.from({ length: 201 }, (_, i) => ({ model: `m${i}`, input_usd_per_mtok: 1, output_usd_per_mtok: 1 })))).status, 400);
  });
});
