/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B12 — md-reading@1: source words by page in the body, the machine's reading in ai_notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDoc } from "./doc-meta.js";
import { runDocGates } from "./doc-gates.js";
import { bizcityMdReading, keyFactsMarkdown } from "./md-reading.js";

test("paged scan: body = pages with headings, no frontmatter, no AI words; notes = summary + facts + unclear pages", () => {
  const doc = runDocGates(clipDoc({ type: "contract", date: "2026-10-20", parties: [{ role: "party_a", name: "Cty ABC Demo" }], fields: { value: 120_000_000, number: "12/2026" }, dues: [{ date: "2026-11-01", amount: 40_000_000, label: "Đợt 1" }, { date: "2026-12-01", amount: 80_000_000, label: "Đợt 2" }] })!, new Date("2026-10-25")).doc;
  const md = bizcityMdReading({ about: "Hợp đồng thuê kho.", points: ["Giá trị 120 triệu"], doc, pages: [{ n: 1, text: "HỢP ĐỒNG THUÊ KHO", method: "ocr" }, { n: 2, text: "Điều 2...", method: "ocr" }], pagesTotal: 3, pagesFailed: [3] });
  assert.doesNotMatch(md.body_md, /^---/);
  assert.match(md.body_md, /### Trang 1\/3 \(đọc chữ từ ảnh\)\n\nHỢP ĐỒNG THUÊ KHO/);
  assert.doesNotMatch(md.body_md, /Tóm tắt/);
  assert.match(md.ai_notes, /## Tóm tắt\nHợp đồng thuê kho\.\n- Giá trị 120 triệu/);
  assert.match(md.ai_notes, /\| Loại tài liệu \| Hợp đồng \/ phụ lục \| ✔ \|/);
  assert.match(md.ai_notes, /\| Tổng tiền \| 120\.000\.000 đ/);
  assert.match(md.ai_notes, /\| Đợt 1 \| 01\/11\/2026 — 40\.000\.000 đ \| ✔ \|/);
  assert.match(md.ai_notes, /Trang 3: mờ hoặc chưa đọc được/);
});

test("one image: body = the text as is; invoice lines become a table; unsure total marked", () => {
  const doc = clipDoc({ type: "invoice", totals: { amount: 1_320_000, direction: "out" }, fields: { lines: [{ name: "Điện T10", amount: 1_200_000 }] }, uncertain: ["total"] })!;
  const md = bizcityMdReading({ doc, text: "HOÁ ĐƠN\nTổng 1.320.000" });
  assert.equal(md.body_md, "HOÁ ĐƠN\nTổng 1.320.000");
  const facts = keyFactsMarkdown(doc);
  assert.match(facts, /\| Tổng tiền \| 1\.320\.000 đ — tiền ra \| ⚠ chưa chắc \|/);
  assert.match(facts, /\*\*Lines\*\*|\*\*lines\*\*|\| Name \| Amount \|/);
});

test("photo: no facts, no points, nothing unclear ⇒ ai_notes = the plain paragraph (0.133 shape)", () => {
  const md = bizcityMdReading({ about: "Ảnh món ăn.", doc: clipDoc({ type: "photo" }), text: "" });
  assert.equal(md.ai_notes, "Ảnh món ăn.");
});
