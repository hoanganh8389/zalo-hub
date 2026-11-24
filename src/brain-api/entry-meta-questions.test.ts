// @axis brain-api seam entry-meta
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clipQuestions, isUnknown11, meta10, withMeta11 } from "./entry-meta.js";
import { documentExtractPrompt, ENTRY_META_PROMPT_VERSION, QUESTIONS_RULE } from "./entry-meta-prompts.js";

/** PHASE-0.143 S143-B4 — entry-meta@1.1 `questions`: the welcome card's chips ride the SAME model call as about/points/doc. */
describe("entry-meta questions (PHASE-0.143 B4)", () => {
  it("clips to 5 clean questions, each ending in ?, no bullets, no duplicates, nothing too short", () => {
    const q = clipQuestions(["- Lấy sản phẩm bằng SKU thế nào", "1. SKU khác product_id chỗ nào?", "lấy sản phẩm bằng sku thế nào?", "ok", "**Webhook gọi khi nào.**", "a?", "b dài hơn nhé?", "c dài hơn nhé?", "d dài hơn nhé?"]);
    assert.deepEqual(q.slice(0, 3), ["Lấy sản phẩm bằng SKU thế nào?", "SKU khác product_id chỗ nào?", "Webhook gọi khi nào?"]);
    assert.equal(q.length, 5);
    assert.ok(q.every((x) => x.endsWith("?") && x.length <= 200));
    assert.deepEqual(clipQuestions(undefined), []);
    assert.deepEqual(clipQuestions("Một câu hỏi đủ dài?\nCâu hai cũng đủ dài?"), ["Một câu hỏi đủ dài?", "Câu hai cũng đủ dài?"]);
  });

  it("withMeta11 carries them; meta10 (a site still on 1.0) drops them; the refusal is recognised", () => {
    const m = withMeta11({ about: "x" }, { questions: ["Một câu hỏi đủ dài?"] });
    assert.deepEqual(m.questions, ["Một câu hỏi đủ dài?"]);
    assert.equal("questions" in meta10(m), false);
    assert.equal(isUnknown11("query_invalid", "unknown_field:questions"), true);
    assert.equal(withMeta11({ about: "x" }, { questions: [] }).questions, undefined);
  });

  it("the document prompt asks for them and the prompt version covers the rule", () => {
    assert.ok(documentExtractPrompt("TL-1", "t", "nội dung", false).includes(QUESTIONS_RULE));
    assert.match(ENTRY_META_PROMPT_VERSION, /^[0-9a-f]{8}$/);
  });
});
