// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L30 (test, not shipped logic)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityChannelCustomerTools, CHANNEL_DEFAULT_CUSTOMER_TOOLS } from "./channel-default-tools.js";

describe("bizcityChannelCustomerTools", () => {
  it("Messenger chưa có profile từ site ⇒ mặc định chỉ tool tìm sản phẩm (đọc, danh mục công khai)", () => {
    assert.deepEqual(bizcityChannelCustomerTools("channel", "none", []), ["commerce.search_products"]);
    assert.deepEqual(bizcityChannelCustomerTools("channel", "bundle", []), ["commerce.search_products"]);
    assert.deepEqual([...CHANNEL_DEFAULT_CUSTOMER_TOOLS], ["commerce.search_products"]);
  });
  it("site ĐÃ mô tả Guru (source profile) ⇒ tôn trọng, kể cả danh sách rỗng = chủ đã đóng hết", () => {
    assert.deepEqual(bizcityChannelCustomerTools("channel", "profile", []), []);
    assert.deepEqual(bizcityChannelCustomerTools("channel", "profile", ["knowledge.search"]), ["knowledge.search"]);
  });
  it("Guru đã mở tool ⇒ giữ nguyên, không thêm", () => {
    assert.deepEqual(bizcityChannelCustomerTools("channel", "none", ["site.content.search"]), ["site.content.search"]);
  });
  it("bề mặt khác (Zalo, web) không đổi hành vi", () => {
    assert.deepEqual(bizcityChannelCustomerTools("zalo_personal", "none", []), []);
    assert.deepEqual(bizcityChannelCustomerTools("twinchat", "bundle", []), []);
    assert.deepEqual(bizcityChannelCustomerTools(undefined, undefined, []), []);
  });
});
