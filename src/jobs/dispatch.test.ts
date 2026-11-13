import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { addressKind, addressResolvable, cleanInputs, dispatchLabel, dispatchStep, escalated, fieldOfAddress, resolveInputs, stepIdOfAddress } from "./dispatch.js";

// [2026-10-23 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-7 — R-DISPATCH by code (doc 70 §3, §7): the four questions, the addresses, D-2, D-9, DISPATCH=off.

const KNOWN = { slots: new Set(["file_name", "topic"]), files: 1, steps: new Set(["tim"]), journal: true };
const base = { proposed: null, executor: "document.sheet.create", tool: "create_excel_file", inputs: { rows: "'An 0901; Bình 0902; Chi 0903'", file_name: "req.file_name" }, risk: "R1" as const, allowed: true, known: KNOWN, agentWorker: "writer", now: new Date("2026-10-23T16:00:00Z") };

describe("PHASE-0.130 W1 — dispatch@1 (R-DISPATCH)", () => {
  afterEach(() => {
    delete process.env.DISPATCH;
  });

  it("addresses: req / file / step / journal / literal are recognised, anything else is not", () => {
    assert.equal(addressKind("req.file_name"), "req");
    assert.equal(addressKind("file.1"), "file");
    assert.equal(addressKind("stim.out.sources"), "step");
    assert.equal(addressKind("stim.out"), "step");
    assert.equal(addressKind("journal.TL-12"), "journal");
    assert.equal(addressKind("'bao-cao.docx'"), "literal");
    assert.equal(addressKind("tim.sources"), null);
    assert.equal(addressKind("<script>"), null);
    assert.deepEqual([stepIdOfAddress("stim.out.sources"), fieldOfAddress("stim.out.sources"), fieldOfAddress("stim.out")], ["tim", "sources", null]);
  });

  it("cleanInputs: bad names dropped, bare values become literals, nothing valid ⇒ null", () => {
    // DP-5: tool parameters are camelCase — fileName must survive (02:29 job)
    assert.deepEqual(cleanInputs({ fileName: "'a.xlsx'", sheets: "stim.out.sheets" }), { fileName: "'a.xlsx'", sheets: "stim.out.sheets" });
    assert.deepEqual(cleanInputs({ rows: "'a; b'", "Bad Name": "'x'", content: "stim.out.report_text", title: "Báo cáo tuần" }), { rows: "'a; b'", content: "stim.out.report_text", title: "'Báo cáo tuần'" });
    assert.equal(cleanInputs({ "Bad Name": "'x'" }), null);
    assert.equal(cleanInputs("rows"), null);
    assert.equal(cleanInputs(null), null);
  });

  it("addressResolvable at plan time: a slot the request named, a file in the turn, a step this step depends on", () => {
    assert.equal(addressResolvable("req.file_name", KNOWN), true);
    assert.equal(addressResolvable("req.budget", KNOWN), false);
    assert.equal(addressResolvable("file.1", KNOWN), true);
    assert.equal(addressResolvable("file.2", KNOWN), false);
    assert.equal(addressResolvable("stim.out.sources", KNOWN), true);
    assert.equal(addressResolvable("sviet.out.file", KNOWN), false);
    assert.equal(addressResolvable("'x'", KNOWN), true);
  });

  it("Q1–Q4 all yes + one tool ⇒ direct (worker executor), even when the planner said agent (D-2: planner_over_agent)", () => {
    const d = dispatchStep(base);
    assert.equal(d.mode, "direct");
    assert.deepEqual(d.answers, { q1_input: true, q2_tool: true, q3_allowed: true, q4_checkable: true });
    assert.deepEqual([d.worker, d.why, d.escalated_from, d.scope, d.contract], ["executor", null, null, "step", "dispatch@1.0.0"]);
    const d2 = dispatchStep({ ...base, proposed: "agent" });
    assert.deepEqual([d2.mode, d2.why], ["direct", "planner_over_agent"]);
  });

  it("the first 'no' names the reason and the step is an agent step with its role's worker", () => {
    assert.deepEqual([dispatchStep({ ...base, inputs: null }).mode, dispatchStep({ ...base, inputs: null }).why], ["agent", "q1_input"]);
    assert.equal(dispatchStep({ ...base, inputs: { content: "sviet.out.text" } }).why, "q1_input", "an address to a step not depended on");
    assert.equal(dispatchStep({ ...base, executor: null, tool: null }).why, "q2_tool");
    assert.equal(dispatchStep({ ...base, allowed: false }).why, "q3_allowed");
    assert.equal(dispatchStep({ ...base, risk: "R2" }).why, "q3_allowed", "R2 / R3 keep the agent road (draft → approve)");
    assert.equal(dispatchStep({ ...base, inputs: null }).worker, "writer");
  });

  it("DISPATCH=off ⇒ agent for everything (the way back to q46), why = dispatch_off", () => {
    process.env.DISPATCH = "off";
    const d = dispatchStep(base);
    assert.deepEqual([d.mode, d.why, d.worker], ["agent", "dispatch_off", "writer"]);
  });

  it("D-9 escalation keeps the answers, flips to agent with escalated_from = direct", () => {
    const d = escalated(dispatchStep(base), "writer");
    assert.deepEqual([d.mode, d.why, d.worker, d.escalated_from, d.answers.q1_input], ["agent", "tool_failed", "writer", "direct", true]);
  });

  it("resolveInputs at run time: literal (string / number / JSON), req slot, prior step field / whole output, file; a missing value is named", () => {
    const outputs = new Map([["tim", { data: { sources: [{ title: "A" }], n: 2 }, summary: "2 nguồn", artifact_ref: null }], ["viet", { data: null, summary: "Bản Word", artifact_ref: "fv:abc" }]]);
    const r = resolveInputs({ rows: "'[{\"ten\":\"An\"}]'", n: "'3'", name: "req.file_name", src: "stim.out.sources", all: "stim.out", file: "sviet.out", f1: "file.1", ref: "journal.TL-9" }, { slots: { file_name: "khach.xlsx" }, files: ["doc:1"], outputs });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.deepEqual(r.values.rows, [{ ten: "An" }]);
      assert.equal(r.values.n, 3);
      assert.equal(r.values.name, "khach.xlsx");
      assert.deepEqual(r.values.src, [{ title: "A" }]);
      assert.deepEqual(r.values.all, { sources: [{ title: "A" }], n: 2 });
      assert.equal(r.values.file, "fv:abc");
      assert.deepEqual([r.values.f1, r.values.ref], ["doc:1", "TL-9"]);
    }
    const bad = resolveInputs({ name: "req.topic", src: "stim.out.missing" }, { slots: {}, files: [], outputs });
    assert.deepEqual(bad, { ok: false, missing: ["name=req.topic", "src=stim.out.missing"] });
  });

  it("dispatchLabel for the Quest Map", () => {
    assert.equal(dispatchLabel({ mode: "direct", worker: "executor" }), "⚡ tool");
    assert.equal(dispatchLabel({ mode: "agent", worker: "writer" }), "🤖 writer");
    assert.equal(dispatchLabel(null), "🤖");
  });
});
