/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 11:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-S3 — "Gọi thử" trả items_count kể cả khi nội dung tenant bị che
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityResultItemsCount } from "./client-mcp-view.js";

describe("bizcityResultItemsCount", () => {
  it("đếm data.items của phong bì MCP, hoặc items ở mức trên", () => {
    assert.equal(bizcityResultItemsCount({ structuredContent: { success: true, data: { items: [1, 2, 3] } } }), 3);
    assert.equal(bizcityResultItemsCount({ structuredContent: { items: [] } }), 0);
  });
  it("không có mảng items ⇒ null (không đoán)", () => {
    assert.equal(bizcityResultItemsCount({ structuredContent: { success: true, data: { total: 4 } } }), null);
    assert.equal(bizcityResultItemsCount({ content: [] }), null);
    assert.equal(bizcityResultItemsCount(null), null);
  });
});
