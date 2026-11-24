// [2026-10-22 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5 — the job budget split by step (case job_mvjp…a9).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stepTokenPlan, STEP_CAP_MIN } from "./quest-budget.js";
import { tongTokenVuot } from "../agent/agent-loop-conditions.js";

describe("stepTokenPlan", () => {
  it("research step before a Word step keeps a reserve for the Word step", () => {
    const p = stepTokenPlan({ budget: 300_000, spent: 0, isProduct: false, laterProducts: 1, laterOthers: 0 });
    assert.equal(p.run, true);
    assert.equal(p.cap, 240_000); // 300 000 − 60 000 reserved for the product step
  });
  it("the case: research spent 364 357 ⇒ the LAST product step still runs once (grace)", () => {
    const p = stepTokenPlan({ budget: 300_000, spent: 364_357, isProduct: true, laterProducts: 0, laterOthers: 0 });
    assert.deepEqual([p.run, p.reason, p.cap], [true, "grace", 60_000]);
  });
  it("a non-product step after the budget, or past 1.5 × budget, stops", () => {
    assert.equal(stepTokenPlan({ budget: 300_000, spent: 310_000, isProduct: false, laterProducts: 1, laterOthers: 0 }).run, false);
    assert.equal(stepTokenPlan({ budget: 300_000, spent: 460_000, isProduct: true, laterProducts: 0, laterOthers: 0 }).run, false);
  });
  it("the cap never drops under the floor, and the reserve is capped", () => {
    assert.equal(stepTokenPlan({ budget: 300_000, spent: 290_000, isProduct: false, laterProducts: 3, laterOthers: 3 }).cap, STEP_CAP_MIN);
    assert.equal(stepTokenPlan({ budget: 300_000, spent: 0, isProduct: false, laterProducts: 5, laterOthers: 5 }).reserve, 180_000);
  });
});

describe("tongTokenVuot", () => {
  it("sums every call of the turn (in + out)", () => {
    const stop = tongTokenVuot(100);
    assert.equal(stop({ steps: [{ usage: { inputTokens: 40, outputTokens: 5 } }, { usage: { inputTokens: 50, outputTokens: 4 } }] }), false);
    assert.equal(stop({ steps: [{ usage: { inputTokens: 60, outputTokens: 5 } }, { usage: { inputTokens: 40, outputTokens: 4 } }] }), true);
    assert.equal(tongTokenVuot(0)({ steps: [{ usage: { inputTokens: 9e9 } }] }), false);
  });
});
