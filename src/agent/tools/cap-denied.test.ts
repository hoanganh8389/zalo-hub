/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityCapDeniedText, bizcityIsCapDenied } from "./cap-denied.js";

const MSG = "Tài khoản đang làm việc chưa có quyền «Đăng bài» nên chưa chạy được kịch bản «Đăng bài lên Facebook».";
const HINT = "Nhờ quản trị viên cấp quyền «Đăng bài» cho tài khoản, hoặc đổi «Làm việc bằng quyền của» sang tài khoản có quyền.";

describe("bizcityCapDeniedText", () => {
  it("kịch bản thiếu quyền (chủ / nhân viên) ⇒ nói message + hint, không gọi lại", () => {
    const t = bizcityCapDeniedText({ code: "MCP_SCOPE_DENIED", reason: "scenario_cap_denied", message: MSG, hint: HINT, customer: false });
    assert.ok(t);
    assert.match(t, /^scenario_cap_denied: THIẾU QUYỀN/);
    assert.match(t, /KHÔNG gọi lại/);
    assert.ok(t.includes(MSG) && t.includes(HINT));
  });
  it("tool thiếu quyền ⇒ cùng cách xử lý", () => {
    const t = bizcityCapDeniedText({ code: "MCP_PERMISSION_DENIED", reason: "", message: "Tài khoản đang làm việc chưa có quyền «Đăng bài» để dùng mục này.", customer: false });
    assert.match(t ?? "", /^MCP_PERMISSION_DENIED: THIẾU QUYỀN/);
  });
  it("khách ⇒ câu chung, không đọc hint (hint viết cho chủ)", () => {
    const t = bizcityCapDeniedText({ code: "MCP_SCOPE_DENIED", reason: "scenario_cap_denied", message: "Mục này chưa mở qua tin nhắn, mình báo chủ shop nhé.", hint: "Chủ shop: tài khoản … cần quyền «Quản lý đơn hàng»", customer: true });
    assert.ok(t);
    assert.ok(!t.includes("Quản lý đơn hàng"));
    assert.match(t, /KHÔNG nói tên quyền/);
  });
  it("lỗi khác ⇒ null (để luồng cũ xử lý)", () => {
    assert.equal(bizcityCapDeniedText({ code: "MCP_SCOPE_DENIED", reason: "scenario_role_denied", message: "x", customer: false }), null);
    assert.equal(bizcityIsCapDenied("MCP_QUERY_INVALID", "scenario_input_missing"), false);
  });
});
