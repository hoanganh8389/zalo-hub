import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BRAIN_USAGE_KEY, readRawUsage, sumUsage, usageMetadataExtractor } from "./read-usage.js";

describe("read-usage (A3.1)", () => {
  it("chunk cuối kiểu OpenRouter ⇒ cost/cached/reasoning đúng", () => {
    const x = usageMetadataExtractor.createStreamExtractor();
    x.processChunk({ choices: [{ delta: { content: "a" } }] });
    x.processChunk({ choices: [], usage: { prompt_tokens: 1234, completion_tokens: 210, cost: 0.00123, prompt_tokens_details: { cached_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 4 } } });
    assert.deepEqual(x.buildMetadata(), { [BRAIN_USAGE_KEY]: { cost_usd: 0.00123, prompt_tokens: 1234, completion_tokens: 210, cached_tokens: 3, reasoning_tokens: 4 } });
  });
  it("không có usage ⇒ undefined; usage không có cost ⇒ cost_usd null", () => {
    const x = usageMetadataExtractor.createStreamExtractor();
    x.processChunk({ choices: [] });
    assert.equal(x.buildMetadata(), undefined);
    assert.equal(readRawUsage({ prompt_tokens: 5 })?.cost_usd, null);
    assert.equal(readRawUsage(null), null);
  });
  it("sumUsage cộng qua step; step không cost không làm cost null nếu step khác có", () => {
    const s = sumUsage([
      { providerMetadata: { [BRAIN_USAGE_KEY]: { cost_usd: 0.001, prompt_tokens: 10, completion_tokens: 1, cached_tokens: 0, reasoning_tokens: 0 } } },
      { providerMetadata: { [BRAIN_USAGE_KEY]: { cost_usd: null, prompt_tokens: 5, completion_tokens: 2, cached_tokens: 1, reasoning_tokens: 0 } } },
      { providerMetadata: undefined },
    ]);
    assert.equal(s.cost_usd, 0.001);
    assert.equal(s.prompt_tokens, 15);
    assert.equal(s.steps_with_cost, 1);
    assert.equal(sumUsage([]).cost_usd, null);
  });
});
