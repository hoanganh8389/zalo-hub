/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — meta.consult: bước 3/4/5, ứng viên có basis/excluded, ngưỡng, next_tool; nhóm của lượt
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityConsultGroupRefOf, bizcityConsultMetaCardSent, bizcityConsultMetaOf } from "./consult-meta.js";
import { bizcityPickConsult } from "./consult-pick.js";
import { parseConsultResult } from "./consult-result.js";

const result = parseConsultResult({
  contract: "consult-result@1.0.0",
  domain: "product",
  items: [
    { ref: "product:412", facts: { group: "Sữa bột trẻ em" }, match: { score: 89, basis: "advice" }, next_tool: "order" },
    { ref: "product:905", match: { score: 27, basis: "attrs" } },
    { ref: "product:233", match: { score: 0, basis: "advice", excluded_by: ["dị ứng đạm sữa bò"] } },
  ],
  ask_next: ["Bé mấy tuổi?", "Ngân sách?"],
})!;

describe("bizcityConsultMetaOf", () => {
  it("có món qua ngưỡng ⇒ bước 4, picked, next_tool; ứng viên mang basis + loại; thẻ gửi ⇒ bước 5", () => {
    const pick = bizcityPickConsult(result, { minScore: 60 });
    const m = bizcityConsultMetaOf({ toolName: "commerce.search_products", parsed: result, pick, minScore: 60, needKeys: ["age"], ms: 1234.4 });
    assert.deepEqual(m, {
      domain: "product", step_reached: 4, questions_asked: 0, restated: true, tool: "commerce.search_products", ms: 1234,
      candidates: [{ ref: "product:412", score: 89, basis: "advice", excluded: false }, { ref: "product:905", score: 27, basis: "attrs", excluded: false }, { ref: "product:233", score: 0, basis: "advice", excluded: true }],
      threshold: 60, picked: ["product:412"], next_tool: "order",
    });
    bizcityConsultMetaCardSent(m);
    assert.equal(m.step_reached, 5);
  });
  it("dưới ngưỡng ⇒ bước 3, số câu hỏi site gợi, next_tool none; chưa có need ⇒ restated false", () => {
    const pick = bizcityPickConsult(result, { minScore: 90 });
    const m = bizcityConsultMetaOf({ toolName: "commerce.search_products", parsed: result, pick, minScore: 90, needKeys: [], ms: 0 });
    assert.deepEqual([m.step_reached, m.questions_asked, m.restated, m.picked, m.next_tool], [3, 2, false, [], "none"]);
  });
  it("nhóm của lượt: group_id ⇒ cat:<id>; không có ⇒ tên nhóm của món đầu", () => {
    assert.equal(bizcityConsultGroupRefOf({ group_id: 31 }, result.items), "cat:31");
    assert.equal(bizcityConsultGroupRefOf({ group_id: "31" }, result.items), "cat:31");
    assert.equal(bizcityConsultGroupRefOf({}, result.items), "Sữa bột trẻ em");
    assert.equal(bizcityConsultGroupRefOf({}, []), "");
  });
});
