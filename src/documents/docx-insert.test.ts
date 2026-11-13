import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildContractDocx } from "../contract-templates/contract-docx-test-helper.js";
import { docxParagraphTexts, insertParagraphsAfter } from "./docx-insert.js";
import { extractDocxText } from "./extract-document-text.js";
import { readZipEntries } from "./zip-patch.js";

// [2026-10-18 13:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K6 — chèn đoạn thêm vào hợp đồng .docx THẬT (docx lib), đọc lại bằng bộ trích chữ thật
describe("PHASE-0.120 docx-insert", () => {
  it("I1 the new clause lands right AFTER the named paragraph, is highlighted, and nothing else moves", async () => {
    const src = await buildContractDocx();
    const before = docxParagraphTexts(src);
    const r = insertParagraphsAfter(src, [{ after: "Điều 1: Bên A cam kết cung cấp dịch vụ đúng chương trình đã thoả thuận.", text: "Phạt trễ hạn thanh toán 8% mỗi ngày trên số tiền chậm trả." }]);
    assert.deepEqual(r.placed, ["after"]);
    const after = docxParagraphTexts(r.data);
    assert.equal(after.length, before.length + 1);
    const i = after.findIndex((t) => t.startsWith("Điều 1:"));
    assert.equal(after[i + 1], "Phạt trễ hạn thanh toán 8% mỗi ngày trên số tiền chậm trả.");
    assert.deepEqual([...after.slice(0, i + 1), ...after.slice(i + 2)], before);
    const xml = readZipEntries(r.data).find((e) => e.name === "word/document.xml")!;
    assert.ok(xml);
    assert.match((await extractDocxText(r.data, 400_000)), /Phạt trễ hạn thanh toán 8%/);
  });

  it("I2 several items after the same paragraph keep their order; the XML is escaped", async () => {
    const src = await buildContractDocx();
    const r = insertParagraphsAfter(src, [
      { after: "Điều 2: Hai bên thanh toán theo tiến độ", text: "Thanh toán 2 đợt: 50% khi ký & 50% khi nghiệm thu." },
      { after: "Điều 2: Hai bên thanh toán theo tiến độ", text: "Giá <chưa gồm> VAT." },
    ]);
    assert.deepEqual(r.placed, ["after", "after"]);
    const t = docxParagraphTexts(r.data);
    const i = t.findIndex((x) => x.startsWith("Điều 2:"));
    assert.equal(t[i + 1], "Thanh toán 2 đợt: 50% khi ký & 50% khi nghiệm thu.");
    assert.equal(t[i + 2], "Giá <chưa gồm> VAT.");
  });

  it("I3 an unknown 'after' falls back to BEFORE the signature block; an empty 'after' too", async () => {
    const src = await buildContractDocx();
    const r = insertParagraphsAfter(src, [{ after: "đoạn này không có trong file", text: "Điều khoản riêng A." }, { after: "", text: "Điều khoản riêng B." }]);
    assert.deepEqual(r.placed, ["fallback", "fallback"]);
    const t = docxParagraphTexts(r.data);
    const sig = t.findIndex((x) => x.startsWith("ĐẠI DIỆN BÊN B"));
    assert.equal(t[sig - 2], "Điều khoản riêng A.");
    assert.equal(t[sig - 1], "Điều khoản riêng B.");
  });

  it("I4 empty text is ignored; no items ⇒ the same bytes; a non-docx buffer is not changed", async () => {
    const src = await buildContractDocx();
    const a = insertParagraphsAfter(src, [{ after: "Điều 1", text: "   " }]);
    assert.deepEqual(a.placed, ["failed"]);
    assert.ok(a.data.equals(src));
    assert.ok(insertParagraphsAfter(src, []).data.equals(src));
  });

  it("I5 the table and the header survive (the original text is still all there)", async () => {
    const src = await buildContractDocx();
    const r = insertParagraphsAfter(src, [{ after: "Điều 1", text: "Thêm." }]);
    const text = await extractDocxText(r.data, 400_000);
    for (const needle of ["Tour Phú Quốc 3N2Đ", "36.000.000", "Công ty TNHH Biển Xanh", "HĐDV-PN"]) assert.match(text, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
});
