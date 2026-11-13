// [2026-10-17 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1 — cellText: ô Excel không bao giờ ra "[object Object]".
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cellText } from "./cell-text.js";

describe("cellText", () => {
  it("rỗng / số / chữ / luận lý", () => {
    assert.equal(cellText(null), "");
    assert.equal(cellText(undefined), "");
    assert.equal(cellText(""), "");
    assert.equal(cellText("Tháng 1"), "Tháng 1");
    assert.equal(cellText(1000000), "1000000");
    assert.equal(cellText(0), "0");
    assert.equal(cellText(true), "TRUE");
    assert.equal(cellText(false), "FALSE");
    assert.equal(cellText(Number.NaN), "");
    assert.equal(cellText(Number.POSITIVE_INFINITY), "");
  });

  it("ngày: yyyy-mm-dd (UTC, không lệch ngày), kèm giờ khi có giờ; ngày hỏng → rỗng", () => {
    assert.equal(cellText(new Date(Date.UTC(2026, 9, 16))), "2026-10-16");
    assert.equal(cellText(new Date(Date.UTC(2026, 9, 16, 14, 30))), "2026-10-16 14:30");
    assert.equal(cellText(new Date("không phải ngày")), "");
  });

  it("công thức: lấy KẾT QUẢ; chưa có kết quả thì in =công thức; kết quả là lỗi / ngày vẫn đọc được", () => {
    assert.equal(cellText({ formula: "SUM(B2:B3)", result: 3000000 }), "3000000");
    assert.equal(cellText({ formula: "SUM(B2:B3)" }), "=SUM(B2:B3)");
    assert.equal(cellText({ sharedFormula: "A1", result: undefined }), "=A1");
    assert.equal(cellText({ formula: "1/0", result: { error: "#DIV/0!" } }), "#DIV/0!");
    assert.equal(cellText({ formula: "TODAY()", result: new Date(Date.UTC(2026, 9, 16)) }), "2026-10-16");
    assert.equal(cellText({ formula: "", result: null }), "");
  });

  it("chữ định dạng (richText) nối các đoạn; đoạn hỏng bỏ qua", () => {
    assert.equal(cellText({ richText: [{ text: "Tổng " }, { text: "cộng", font: { bold: true } }, { notText: 1 }] }), "Tổng cộng");
  });

  it("liên kết: chữ hiển thị + địa chỉ; trùng thì in một lần; thiếu chữ thì in địa chỉ", () => {
    assert.equal(cellText({ text: "Website", hyperlink: "https://shop.vn" }), "Website (https://shop.vn)");
    assert.equal(cellText({ text: "https://shop.vn", hyperlink: "https://shop.vn" }), "https://shop.vn");
    assert.equal(cellText({ hyperlink: "mailto:a@b.vn" }), "mailto:a@b.vn");
    assert.equal(cellText({ text: { richText: [{ text: "Gửi " }, { text: "mail" }] }, hyperlink: "mailto:a@b.vn" }), "Gửi mail (mailto:a@b.vn)");
  });

  it("ô lỗi giữ chữ lỗi; đối tượng lạ / lồng quá sâu → rỗng, KHÔNG BAO GIỜ '[object Object]'", () => {
    assert.equal(cellText({ error: "#N/A" }), "#N/A");
    assert.equal(cellText({ foo: 1 }), "");
    assert.equal(cellText({ formula: "x", result: { formula: "y", result: { formula: "z", result: { formula: "w", result: { formula: "v", result: 1 } } } } }), "");
    for (const v of [{}, [], { a: { b: 1 } }, () => 1, Symbol("x")]) assert.ok(!cellText(v as never).includes("[object"));
  });
});
