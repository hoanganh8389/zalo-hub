/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.95 S95-F5b — nháp tư vấn: tuổi, câu lưu ý, chống chỉ định không viết phủ định, prompt có bài học ca thật
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityAdviceDraftPrompt, bizcityParseAdviceDraft } from "./advice-draft.js";

describe("bizcityParseAdviceDraft — S95-F5b", () => {
  it("keeps age range + unit, compliance; strips a leading negation from avoid_for", () => {
    const d = bizcityParseAdviceDraft(JSON.stringify({ audience: ["thiếu niên", "người lớn"], goals: ["bổ sung canxi", "phát triển chiều cao"], avoid_for: ["không dùng cho người sỏi thận", "tăng canxi máu"], key_questions: [], pitch: "", age_min: 13, age_max: 70, age_unit: "year", compliance: "Sản phẩm không phải thuốc." }));
    assert.equal(d?.age_min, 13);
    assert.equal(d?.age_max, 70);
    assert.equal(d?.age_unit, "year");
    assert.equal(d?.compliance, "Sản phẩm không phải thuốc.");
    assert.deepEqual(d?.avoid_for, ["dùng cho người sỏi thận", "tăng canxi máu"]);
  });
  it("min > max or out of range ⇒ no age; null ⇒ no age", () => {
    assert.equal(bizcityParseAdviceDraft(JSON.stringify({ goals: ["x"], age_min: 30, age_max: 10 }))?.age_min, undefined);
    assert.equal(bizcityParseAdviceDraft(JSON.stringify({ goals: ["x"], age_min: 500 }))?.age_min, undefined);
    assert.equal(bizcityParseAdviceDraft(JSON.stringify({ goals: ["x"], age_min: null }))?.age_unit, undefined);
  });
  it("prompt teaches customer wording (bé, phát triển chiều cao) and non-negated avoid_for", () => {
    const p = bizcityAdviceDraftPrompt({ name: "Ostelin Calcium & Vitamin D3" });
    assert.match(p, /CHỮ KHÁCH HAY DÙNG/);
    assert.match(p, /phát triển chiều cao/);
    assert.match(p, /KHÔNG viết dạng phủ định/);
    assert.match(p, /age_min/);
  });
});
