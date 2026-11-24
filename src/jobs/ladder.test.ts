// [2026-10-25 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-5/C-6/C-7 — ladder@1 over dispatch@1: the rung names, MCP told apart from the builtin tool, a sub agent only after the context gate
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dispatchStep, escalated, type Dispatch, type KnownAtPlan } from "./dispatch.js";
import { ladderLabel, ladderOfDispatch, ladderOfTurnContext, rungOfTransport, subagentAllowed, LADDER_CONTRACT } from "./ladder.js";

const KNOWN: KnownAtPlan = { slots: new Set(["topic"]), files: 0, steps: new Set(), journal: true };
const base = { executor: "document.write.create", tool: "create_word_document", risk: "R1" as const, allowed: true, known: KNOWN, agentWorker: "writer" };
const direct = (): Dispatch => dispatchStep({ ...base, proposed: "direct", inputs: { title: "'Báo cáo'", topic: "req.topic" } });
const noInput = (): Dispatch => dispatchStep({ ...base, proposed: "agent", inputs: null });
const noTool = (): Dispatch => dispatchStep({ ...base, executor: null, tool: null, proposed: "agent", inputs: null });

describe("PHASE-0.135 ladder@1", () => {
  it("L-1 transport splits the tool rung: the cell's own tool is L1, site / client / connector tools are L2", () => {
    assert.equal(rungOfTransport("cell"), "L1");
    for (const t of ["site_mcp", "composio", "automation"] as const) assert.equal(rungOfTransport(t), "L2", t);
    assert.equal(rungOfTransport(undefined), "L2");
  });

  it("L-2 a direct step is L1 / L2 with its reason; the contract and the wrapped dispatch mode ride along", () => {
    const l1 = ladderOfDispatch(direct(), { transport: "cell" });
    assert.deepEqual([l1.contract, l1.rung, l1.why, l1.climbed_from, l1.dispatch_mode], [LADDER_CONTRACT, "L1", "one_builtin_tool", null, "direct"]);
    const l2 = ladderOfDispatch(direct(), { transport: "site_mcp" });
    assert.deepEqual([l2.rung, l2.why], ["L2", "one_mcp_tool"]);
    assert.equal(ladderLabel(l2), "nấc L2 · MCP tool");
    assert.equal(ladderOfTurnContext().rung, "L0");
  });

  it("L-3 an agent step is L4; WHY it climbed comes from dispatch's first 'no'", () => {
    const miss = ladderOfDispatch(noInput(), { transport: "cell", missingContext: true });
    assert.deepEqual([miss.rung, miss.why, miss.climbed_from?.reason], ["L4", "tool_lacks_context_after_gate", "tool_missing_context"]);
    const person = ladderOfDispatch(noInput(), { transport: "cell" });
    assert.equal(person.climbed_from?.reason, "tool_missing_input");
    const noTl = ladderOfDispatch(noTool(), {});
    assert.deepEqual([noTl.why, noTl.climbed_from?.reason], ["needs_reasoning_no_tool", "no_tool_for_work"]);
    const failed = ladderOfDispatch(escalated(direct(), "writer"), { transport: "cell" });
    assert.deepEqual([failed.rung, failed.climbed_from?.reason], ["L4", "tool_failed_twice"]);
    assert.match(ladderLabel(miss), /^nấc L4 · sub agent \(tool thiếu ngữ cảnh\)$/);
  });

  it("L-4 AF-3: a sub agent for missing context needs the gate asked AND not filled; missing input only the person can give never gets one; reasoning work with no tool is fine", () => {
    const missCtx = ladderOfDispatch(noInput(), { missingContext: true });
    assert.deepEqual(subagentAllowed(missCtx), { ok: false, code: "context_gate_not_asked" });
    assert.deepEqual(subagentAllowed({ ...missCtx, context_gate: { asked: true, filled: true, got_refs: 2 } }), { ok: false, code: "context_gate_filled" });
    assert.deepEqual(subagentAllowed({ ...missCtx, context_gate: { asked: true, filled: false, got_refs: 0 } }), { ok: true });
    const person = ladderOfDispatch(noInput(), {});
    assert.deepEqual(subagentAllowed({ ...person, context_gate: { asked: true, filled: false } }), { ok: false, code: "ask_the_person" });
    assert.deepEqual(subagentAllowed(ladderOfDispatch(noTool(), {})), { ok: true });
    assert.deepEqual(subagentAllowed(ladderOfDispatch(direct(), { transport: "cell" })), { ok: true }, "no climb ⇒ nothing to forbid");
  });
});
