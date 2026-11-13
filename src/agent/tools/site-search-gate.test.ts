/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — có commerce.search_products ⇒ product_lookup rút khỏi lượt
// (chat thật tranghana.vn 2026-10-11: "brain eye có ko" ⇒ product_lookup ⇒ "không có" dù shop có món)
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const SEARCH = {
  name: "commerce.search_products",
  title: "Tìm sản phẩm",
  description: "x",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
  bizcity: { mode: "stock", scopes: [], confirm: "never", llmAlias: "", fallbackPack: null, deprecatedAliasOf: null, roles: ["owner", "staff", "customer"], group: "knowledge" },
};

describe("site-search-gate", () => {
  it("product_lookup chỉ còn khi lượt KHÔNG có tool tìm của website", async () => {
    await import("./site-tool-definitions.js"); // đăng ký hàm kiểm (như lúc chạy thật)
    const { READ_TOOL_DEFINITIONS } = await import("./tool-catalog-read.js");
    const lookup = READ_TOOL_DEFINITIONS.find((d) => d.key === "product_lookup")!;
    const owner = (over: Record<string, unknown>) => ({ catalog: true, guruNotebooks: false, tenantId: 0, axis: { role: "owner", modes: ["stock"], siteTools: [SEARCH], ...over } as never });

    assert.equal(lookup.turnAvailable!(owner({})), false, "chủ có mode stock + tool tìm ⇒ rút product_lookup");
    assert.equal(lookup.turnAvailable!(owner({ modes: [] })), true, "chủ thiếu mode stock ⇒ không có tool tìm ⇒ giữ product_lookup");
    assert.equal(lookup.turnAvailable!(owner({ siteTools: [] })), true, "site không khai tool tìm ⇒ giữ");
    assert.equal(lookup.turnAvailable!(owner({ role: "customer", customerTools: ["commerce.search_products"] })), false, "khách, Guru mở tool tìm ⇒ rút");
    assert.equal(lookup.turnAvailable!(owner({ role: "customer", customerTools: [] })), true, "khách, Guru chưa mở ⇒ giữ");
    assert.equal(lookup.turnAvailable!({ catalog: false, guruNotebooks: false, tenantId: 0 }), false, "không có gói catalog ⇒ như cũ");
  });
});
