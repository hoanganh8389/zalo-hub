import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s130Dir } from "../../contracts/checksum.js";
import { questViewProblems, questViewSchema, type PlanStep } from "./quest-contracts.js";
import { buildQuestView, type QuestRows } from "./quest-view-builder.js";

// [2026-10-24 12:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 — quest-view@1.10.0: the road of each step on the Quest Map (R-DISPATCH D-7/D-8); old plans render as before.

type Fixture = { valid: unknown[]; invalid: { why: string; base: number; patch: Record<string, unknown>; code: string }[] };
const load = (f: string): Fixture => JSON.parse(fs.readFileSync(path.join(s130Dir(), f), "utf8")) as Fixture;
function applyPatch(base: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const out = structuredClone(base) as Record<string, unknown>;
  for (const [p, v] of Object.entries(patch)) {
    const keys = p.split(".");
    let o = out;
    for (const k of keys.slice(0, -1)) o = (o[k] ??= {}) as Record<string, unknown>;
    o[keys[keys.length - 1]!] = v;
  }
  return out;
}

const step = (id: string, n: number, over: Partial<PlanStep> = {}): PlanStep => ({ id, n, do: `Bước ${n}`, agent: { group: "document", executor: "document.write.create", purpose: "step", max_steps: 6, timeout_s: 240 }, in: [], depends_on: n > 1 ? [`s${n - 1}`] : [], risk: "R1", approval: "none", review: false, acceptance: ["tool_receipt"], ...over });
function rows(plan: PlanStep[], attempts: Record<string, number> = {}): QuestRows {
  return {
    job: { job_id: "job_01JB130W4DISPATCH", status: "running", event_seq: 3, updated_at: "2026-10-24T00:50:00.000Z" },
    contract: { steps: plan.map((s) => ({ step_id: s.id, position: s.n, executor: s.agent.executor ?? null, group: s.agent.group, depends_on: s.depends_on, side_effect: "draft", risk: s.risk, review: s.review, product_kind: null })), acceptance: plan.map((s) => ({ step: s.id, need: "tool_receipt" as const })) } as unknown as QuestRows["contract"],
    plan: { goal: "Tạo Excel rồi tóm tắt", steps: plan },
    steps: plan.map((s) => ({ step_id: s.id, status: "pending" as const, attempts: attempts[s.id] ?? 1, evidence_json: "[]", checkpoint: null })),
    assemble: { state: "pending", review: null, artifact_ref: null },
    repairs: 0,
    link: true,
  };
}

describe("PHASE-0.130 W4 — quest-view@1.10 (step roads)", () => {
  it("fixture: valid views parse with no problem; each invalid case names its rule", () => {
    const f = load("quest-view.v1.10.json");
    for (const raw of f.valid) {
      const v = questViewSchema.parse(raw);
      assert.equal(v.contract, "quest-view@1.10.0");
      assert.deepEqual(questViewProblems(v), []);
    }
    for (const c of f.invalid) assert.ok(questViewProblems(questViewSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), `${c.why} ⇒ ${c.code}`);
  });

  it("builder: a plan with modes ⇒ 1.10 with mode / why (agent only) / escalated (recorded by the runner, not guessed from attempts)", () => {
    const plan = [step("s1", 1, { mode: "direct", tool: "create_excel_file" }), step("s2", 2, { mode: "agent", dispatch: { contract: "dispatch@1.0.0", scope: "step", mode: "agent", answers: { q1_input: false, q2_tool: true, q3_allowed: true, q4_checkable: true }, candidate: null, why: "q1_input", worker: "writer", escalated_from: null, at: "2026-10-24T00:50:00.000Z" } })];
    const v = buildQuestView({ ...rows(plan, { s1: 3 }), escalated: ["s1"] })!;
    assert.equal(buildQuestView(rows(plan, { s1: 3 }))!.nodes[0]!.escalated, undefined, "3 attempts alone (a 429 retry) is not an escalation");
    assert.equal(v.contract, "quest-view@1.10.0");
    assert.deepEqual(questViewProblems(v), []);
    assert.deepEqual([v.nodes[0]!.mode, v.nodes[0]!.escalated, v.nodes[0]!.why], ["direct", true, undefined]);
    assert.deepEqual([v.nodes[1]!.mode, v.nodes[1]!.why, v.nodes[1]!.escalated], ["agent", "q1_input", undefined]);
  });

  it("builder: a plan made before 0.130 (no mode), or an all-agent plan, keeps its old label and no road keys", () => {
    const v = buildQuestView(rows([step("s1", 1), step("s2", 2)]))!;
    const allAgent = buildQuestView(rows([step("s1", 1, { mode: "agent" }), step("s2", 2, { mode: "agent" })]))!;
    assert.equal(allAgent.contract, "quest-view@1.0.0");
    assert.ok(allAgent.nodes.every((n) => !("mode" in n)));
    assert.equal(v.contract, "quest-view@1.0.0");
    assert.ok(v.nodes.every((n) => !("mode" in n) && !("why" in n) && !("escalated" in n)));
    assert.deepEqual(questViewProblems(v), []);
  });
});
