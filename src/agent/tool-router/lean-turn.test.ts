import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { phanLoaiLoiProvider } from "../provider-error-classifier.js";
import { buildToolIndex } from "./tool-index.js";
import { contextLimitOf, leanHistoryBudget, leanToolKeys } from "./lean-turn.js";

// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.4 — lượt gọn khi provider báo tràn (ca thật 23:35, lượt 12811)
const DEEPINFRA = {
  message:
    'Upstream error from DeepInfra: The sum of prompt length (136143.0), query length (0) should not exceed max_num_tokens (32768)',
  statusCode: 400,
};

describe("lean-turn", () => {
  it("L1 the real DeepInfra 400 is a context overflow (it was 'unknown' ⇒ no trim ⇒ 'trục trặc kỹ thuật')", () => {
    assert.equal(phanLoaiLoiProvider(DEEPINFRA), "context_overflow");
  });
  it("L2 the provider's own limit is read from the message, and the history budget follows it", () => {
    assert.equal(contextLimitOf(DEEPINFRA), 32768);
    assert.equal(contextLimitOf({ message: "This model's maximum context length is 65536 tokens" }), 65536);
    assert.equal(contextLimitOf({ message: "bad request" }), undefined);
    assert.equal(leanHistoryBudget(32768, 89600), 11468);
    assert.equal(leanHistoryBudget(undefined, 89600), 44800);
  });
  it("L3 the lean turn keeps only tools related to the message (+ the router's candidates)", () => {
    const index = buildToolIndex({ web_search: { description: "tìm trên web" }, create_excel_file: { description: "tạo file excel" }, meeting: { description: "họp" } }, []);
    const keep = leanToolKeys("tạo file excel thực đơn", index, ["meeting"]);
    assert.ok(keep.has("create_excel_file") && keep.has("meeting"));
    assert.equal(keep.has("web_search"), false);
  });
});
