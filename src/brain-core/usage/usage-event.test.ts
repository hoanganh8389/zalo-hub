import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildLlmUsageEvent } from "./usage-event.js";

/** PHASE-0.89 S89-Q2: the vertical of a web turn rides on the usage event as an additive, shape-checked field. */
const base = { keyId: 7, accountId: "web-7", turnId: "web.t1", purpose: "chat_web", provider: "openrouter", model: "m", usage: { cost_usd: 0.001 }, latencyMs: 10, channel: "web" as const };

describe("llm_usage event: vertical (S89-Q2)", () => {
  it("a well-formed vertical id is carried; absent or malformed ⇒ no field at all (an older Hub sees the same event as before)", () => {
    assert.equal(buildLlmUsageEvent({ ...base, vertical: "woo_bizops" }).vertical, "woo_bizops");
    for (const v of [undefined, "", "Bad Id", "x", "a".repeat(40), "luật"]) {
      assert.ok(!("vertical" in buildLlmUsageEvent({ ...base, vertical: v })), `vertical ${JSON.stringify(v)}`);
    }
  });

  it("the rest of the event is unchanged by it", () => {
    const { vertical: _v, ...withIt } = buildLlmUsageEvent({ ...base, vertical: "law" });
    const without = buildLlmUsageEvent(base);
    assert.deepEqual({ ...withIt, ts: "" }, { ...without, ts: "" });
  });
});
