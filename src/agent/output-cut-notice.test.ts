/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OUTPUT_CUT_NOTICE, withOutputCutNotice } from "./output-cut-notice.js";

describe("withOutputCutNotice", () => {
  it("chạm trần output ⇒ giữ nguyên bài và nối thông báo", () => {
    const out = withOutputCutNotice("1. Mở đầu\n6. X", "length");
    assert.ok(out.startsWith("1. Mở đầu\n6. X"));
    assert.ok(out.endsWith(OUTPUT_CUT_NOTICE));
  });
  it("lý do dừng khác ⇒ không đụng tới", () => {
    assert.equal(withOutputCutNotice("Xin chào", "stop"), "Xin chào");
    assert.equal(withOutputCutNotice("Xin chào", undefined), "Xin chào");
  });
  it("cắt mà không có chữ ⇒ không gửi mỗi thông báo trống ngữ cảnh", () => {
    assert.equal(withOutputCutNotice("   ", "length"), "");
  });
});
