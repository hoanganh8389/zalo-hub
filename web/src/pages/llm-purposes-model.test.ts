import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isOpenAiBase, toOpenAiId } from "./llm-purposes-model.js";

describe("llm-purposes-model", () => {
  it("toOpenAiId: openai/… bỏ tiền tố + hậu tố biến thể; id trần giữ; hãng khác và rỗng ⇒ null", () => {
    assert.equal(toOpenAiId("openai/gpt-6-luna-pro"), "gpt-6-luna-pro");
    assert.equal(toOpenAiId(" OpenAI/gpt-5.4-mini:batch "), "gpt-5.4-mini");
    assert.equal(toOpenAiId("gpt-4.1-mini"), "gpt-4.1-mini");
    assert.equal(toOpenAiId("deepseek/deepseek-v4.1-flash"), null);
    assert.equal(toOpenAiId("google/gemini-3.5-flash-lite"), null);
    assert.equal(toOpenAiId("  "), null);
  });
  it("isOpenAiBase: chỉ api.openai.com", () => {
    assert.equal(isOpenAiBase("https://api.openai.com/v1"), true);
    assert.equal(isOpenAiBase("https://openrouter.ai/api/v1"), false);
    assert.equal(isOpenAiBase("https://api.openai.com.evil.example/v1"), false);
    assert.equal(isOpenAiBase(""), false);
  });
});
