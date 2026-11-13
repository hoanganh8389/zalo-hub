// [2026-10-23 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — which steps a retry runs again (case job_mvjp…a9: research accepted, Word step stopped by the budget).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stepsToRerun } from "./quest-retry.js";
import { explainStop } from "../ops/ops-fix-links.js";

const plan = { steps: [{ id: "tim", depends_on: [] }, { id: "soan", depends_on: ["tim"] }, { id: "gui", depends_on: ["soan"] }] };

describe("stepsToRerun", () => {
  it("default = from the first step not accepted; accepted steps before it are kept", () => {
    assert.deepEqual(stepsToRerun(plan, new Set(["tim"]), null), ["soan", "gui"]);
  });
  it("from an accepted step ⇒ it and every step that uses it run again", () => {
    assert.deepEqual(stepsToRerun(plan, new Set(["tim", "soan"]), "tim"), ["tim", "soan", "gui"]);
  });
  it("a step that never passed always runs, even if it does not use the chosen one", () => {
    const p = { steps: [{ id: "a", depends_on: [] }, { id: "b", depends_on: [] }, { id: "c", depends_on: ["a"] }] };
    assert.deepEqual(stepsToRerun(p, new Set(["a", "c"]), "c"), ["b", "c"]);
  });
  it("unknown from-step ⇒ every step not accepted", () => {
    assert.deepEqual(stepsToRerun(plan, new Set(["tim"]), "nope"), ["soan", "gui"]);
  });
});

describe("explainStop", () => {
  it("budget_exceeded links the budget setting and says the numbers", () => {
    const e = explainStop("budget_exceeded", { tenantId: 4560, spent: 364_357, budget: 300_000 });
    assert.equal(e.links[0]!.href, "/tuning/quest#QUEST_TOKEN_BUDGET");
    assert.match(e.why, /364\.357 \/ 300\.000/);
    assert.equal(e.retry, true);
  });
  it("money never offers a blind retry; unknown code still explains", () => {
    assert.equal(explainStop("money_needs_owner").retry, false);
    assert.equal(explainStop("xyz", { tenantId: 7 }).links[0]!.href, "/ops?view=registry&tenant=7");
  });
});
