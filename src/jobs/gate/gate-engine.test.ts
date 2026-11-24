import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { GATE_CODES, GATE_LAYERS } from "./gate-codes.js";
import { gateLayersOf, gateReportProblems, gateReportSchema, runGates, type GateInput } from "./gate-engine.js";
import { OUTPUT_SCHEMAS, missingFieldsOf, schemaIdOfRole } from "./output-schemas.js";

// [2026-10-22 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B5…B8 — the Gate Engine, pure: five layers in order, closed codes, the verdict rule of doc 20 §3,
// G2 shadow vs enforced, G3 backed by what the attempt produced, G4 rules + ask by field with a suggestion, G5 approval bound to the step.

const NOW = new Date("2026-10-22T05:00:00Z"); // 12:00 Vietnam
const sha16 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const base = (o: Partial<GateInput> = {}): GateInput => ({
  jobId: "job_test0001",
  stepId: "ghi_so",
  attempt: 1,
  role: "ledger",
  schemaId: "ledger.write.v1",
  summary: "Đã ghi 1 dòng thu 2 triệu",
  data: { row: "22/10 · thu · 2.000.000 · khách demo B", journal_id: 9812, entry: { ngay: "2026-10-22", loai: "thu", so_tien: "2 triệu", doi_tuong: "Khách demo B" } },
  family: null,
  priorFamily: null,
  evidenceRefs: [],
  files: [],
  toolsOk: ["book_record"],
  toolsFailed: [],
  toolOutputs: ["ok"],
  allow: ["book_record"],
  risk: "R1",
  product: false,
  now: NOW,
  ...o,
});

describe("PHASE-0.128 W1 — Gate Engine (gate-report@1)", () => {
  it("E0 every role has a schema; every schema is lenient on extra keys; codes are closed with three words each", () => {
    for (const r of ["research", "document", "ledger", "media", "post", "compose"] as const) assert.ok(OUTPUT_SCHEMAS[schemaIdOfRole(r)!], r);
    assert.equal(schemaIdOfRole("other"), null);
    for (const [c, d] of Object.entries(GATE_CODES)) assert.ok(GATE_LAYERS.includes(d.g) && d.say.length > 5 && d.fix.length > 5, c);
    assert.ok(OUTPUT_SCHEMAS["ledger.write.v1"]!.shape.safeParse({ row: "x", extra: 1 }).success);
  });

  it("E1 a clean ledger attempt passes all five layers, in order, and the report keeps its own contract", async () => {
    const r = await runGates(base());
    assert.equal(r.verdict, "pass");
    assert.deepEqual(r.gates.map((g) => g.g), [...GATE_LAYERS]);
    assert.equal(r.side_effect, "write");
    assert.deepEqual(gateReportProblems(r), []);
    assert.ok(gateReportSchema.safeParse(r).success);
    assert.deepEqual(gateLayersOf(r).map((l) => l.r), ["pass", "pass", "skip", "pass", "pass"]);
  });

  it("E2 G1: no data on a step that must report ⇒ data_missing; a wrong type ⇒ schema_mismatch; both are fix codes", async () => {
    const a = await runGates(base({ data: null }));
    assert.equal(a.verdict, "fix");
    assert.equal(a.gates[0]!.code, "data_missing");
    const b = await runGates(base({ data: { row: 5 } }));
    assert.deepEqual(b.fix?.codes, ["schema_mismatch"]);
    const c = await runGates(base({ role: "research", schemaId: "research.sources.v1", summary: "3 nguồn", data: { sources: [{ title: "A", doi: "10.1/x" }] } }));
    assert.deepEqual(c.fix?.codes, ["count_mismatch"], "the PC-4 role checks still run inside G1");
  });

  it("E3 G2: a tool outside the slice is a warning in W1 (shadow) and a refusal when enforced; too many calls warn", async () => {
    const shadow = await runGates(base({ toolsOk: ["book_record", "send_zalo_message"] }));
    assert.deepEqual([shadow.gates[1]!.result, shadow.gates[1]!.code, shadow.verdict], ["warn", "tool_not_allowed", "pass"]);
    const hard = await runGates(base({ toolsOk: ["send_zalo_message"], enforceG2: true }));
    assert.deepEqual([hard.verdict, hard.on_timeout], ["refuse", "refuse"]);
    assert.deepEqual(gateReportProblems(hard), []);
    const many = await runGates(base({ toolsOk: Array.from({ length: 13 }, () => "book_record") }));
    assert.equal(many.gates[1]!.code, "tool_calls_exceeded");
    assert.equal((await runGates(base({ allow: [], toolsOk: ["anything"] }))).gates[1]!.result, "pass", "no slice ⇒ nothing to compare");
  });

  it("E4 G3: refs backed by what THIS attempt made pass (file family / version, output id, tool hash); a ref nothing backs is unverifiable; a product with no file is missing", async () => {
    const files = [{ outputId: "co_1", mediaId: "cm_1", family: "fv_aa", v: 2 }];
    const ok = await runGates(base({ role: "document", schemaId: "document.file.v1", data: { file: "a.docx", sections: ["Mở đầu"] }, files, product: true, evidenceRefs: ["out:co_1", "fv:fv_aa:v2", `tool:${sha16("ok")}`] }));
    assert.deepEqual([ok.gates[2]!.result, ok.gates[2]!.refs, ok.gates[2]!.verified], ["pass", 3, 3]);
    const bad = await runGates(base({ role: "document", schemaId: "document.file.v1", data: { sections: ["A"] }, files, product: true, evidenceRefs: ["fv:fv_aa:v3"] }));
    assert.deepEqual([bad.gates[2]!.result, bad.gates[2]!.code, bad.verdict], ["warn", "ref_unverifiable", "pass"]);
    const none = await runGates(base({ role: "document", schemaId: "document.file.v1", data: null, product: true, evidenceRefs: [] }));
    assert.equal(none.gates[2]!.code, "artifact_missing");
    // [2026-10-23 12:27 AM Johnny Chu - Chu Hoàng Anh] S127-FB1 — nothing to show (no file · data · ref · sentence) ⇒ G3 fail step_silent ⇒ fix; one sentence is enough
    const silent = await runGates(base({ role: "research", schemaId: null, summary: "   ", data: null, evidenceRefs: [], files: [], product: false }));
    assert.deepEqual([silent.gates[2]!.result, silent.gates[2]!.code, silent.verdict], ["fail", "step_silent", "fix"]);
    const said = await runGates(base({ role: "research", schemaId: null, summary: "Không tìm thấy giá mới hơn bảng cũ.", data: null, evidenceRefs: [], files: [], product: false }));
    assert.notEqual(said.gates[2]!.code, "step_silent");
    const fam = await runGates(base({ role: "document", schemaId: "document.file.v1", data: null, family: "fv_bb", priorFamily: "fv_aa" }));
    assert.deepEqual([fam.gates[2]!.result, fam.gates[2]!.code, fam.verdict], ["fail", "family_changed", "fix"]);
    const j = await runGates(base({ evidenceRefs: ["journal:9812", "journal:9813"] }), { journalFind: async (id) => id === 9812 });
    assert.deepEqual([j.gates[2]!.verified, j.gates[2]!.refs, j.gates[2]!.code], [1, 2, "ref_unverifiable"]);
  });

  it("E5 G4: business rules (amount > 0, no future date, thu / chi) fail; a required field with a suggestion is ASKED once; without one it is a fix; an optional one takes its default", async () => {
    const zero = await runGates(base({ data: { row: "x", entry: { ngay: "2026-10-22", loai: "thu", so_tien: "0", doi_tuong: "B" } } }));
    assert.deepEqual([zero.gates[3]!.code, zero.gates[3]!.field, zero.verdict], ["value_out_of_range", "so_tien", "fix"]);
    const future = await runGates(base({ data: { row: "x", entry: { ngay: "2026-10-23", loai: "thu", so_tien: "2tr", doi_tuong: "B" } } }));
    assert.equal(future.gates[3]!.field, "ngay");
    const today = await runGates(base({ data: { row: "x", entry: { ngay: "22/10/2026", loai: "chi", so_tien: "500k", doi_tuong: "B" } } }));
    assert.equal(today.gates[3]!.result, "pass");
    const ask = await runGates(base({ data: { row: "x", missing: ["người nộp"] } }));
    assert.equal(ask.verdict, "ask_owner_once");
    assert.deepEqual(ask.ask, { field: "doi_tuong", question: "Khoản này của ai (khách / người nộp) ạ?", suggest: "Khách lẻ", max_asks_per_step: 1 });
    assert.deepEqual(gateReportProblems(ask), []);
    const noSuggest = await runGates(base({ data: { row: "x", missing: [{ field: "so_tien", why: "chủ không nói" }] } }));
    assert.deepEqual([noSuggest.verdict, noSuggest.fix?.codes], ["fix", ["required_missing"]]);
    const opt = await runGates(base({ data: { row: "x", missing: ["loại thu"] } }));
    assert.deepEqual([opt.verdict, opt.gates[3]!.code, opt.gates[3]!.suggest, opt.gates[3]!.policy], ["pass", "optional_missing", "Thu khách hàng", "default"], "Q128-4: optional ⇒ default, no question");
    assert.deepEqual(missingFieldsOf({ missing: ["Loại thu", { field: "khách hàng" }, "ghi chú"] }), ["loai_thu", "doi_tuong", "noi_dung"]);
  });

  it("E6 G5: an R2 step without an approval bound to it waits; with its draft bound it passes", async () => {
    const w = await runGates(base({ risk: "R2", schemaId: "post.v1", role: "post", data: { text: "Bài" } }));
    assert.deepEqual([w.verdict, w.gates[4]!.code], ["wait_approval", "approval_required"]);
    assert.equal((await runGates(base({ risk: "R2", schemaId: "post.v1", role: "post", data: { text: "Bài" }, approvalRef: "drf_1" }))).verdict, "pass");
  });

  it("E7 verdict order: refuse beats fix beats ask; the report names no code outside the closed list", async () => {
    const r = await runGates(base({ data: { row: 5, missing: ["doi_tuong"] }, toolsOk: ["x"], enforceG2: true }));
    assert.equal(r.verdict, "refuse");
    const f = await runGates(base({ data: { row: "x", missing: ["doi_tuong"], entry: { so_tien: "-1" } } }));
    assert.equal(f.verdict, "fix");
    for (const g of [r, f]) assert.deepEqual(gateReportProblems(g), []);
  });
});

// [2026-10-23 12:34 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — review of S127-FB1 step_silent: the G3 LINE's own fail must drive the verdict (a compose step has no
// role checks, so only the G3 line can make it "fix"); and a report with a failed line can never say pass (gateReportProblems `verdict_fail_line`).
describe("PHASE-0.128 — G3 line drives the verdict", () => {
  it("E8 a silent compose step ⇒ G3 fail step_silent ⇒ verdict fix with its fix text; a pass verdict over a failed line is a contract break", async () => {
    const r = await runGates({ jobId: "job_silent000001", stepId: "viet", attempt: 1, role: "compose", schemaId: "compose.text.v1", summary: "", data: null, family: null, priorFamily: null, evidenceRefs: [], files: [], toolsOk: [], toolsFailed: [], toolOutputs: [], allow: [], risk: "R0", product: false, now: NOW });
    assert.deepEqual([r.gates[0]!.result, r.gates[2]!.result, r.gates[2]!.code, r.verdict], ["pass", "fail", "step_silent", "fix"], "G1 passes — only the G3 line fails");
    assert.deepEqual(r.fix?.codes, ["step_silent"]);
    assert.match(r.fix!.instruction, /một câu ngắn/);
    assert.deepEqual(gateReportProblems(r), []);
    assert.deepEqual(gateReportProblems({ ...r, verdict: "pass", fix: null }), ["verdict_fail_line"]);
    const said = await runGates({ jobId: "job_silent000001", stepId: "viet", attempt: 1, role: "compose", schemaId: "compose.text.v1", summary: "Đã viết lời chào.", data: null, family: null, priorFamily: null, evidenceRefs: [], files: [], toolsOk: [], toolsFailed: [], toolOutputs: [], allow: [], risk: "R0", product: false, now: NOW });
    assert.equal(said.verdict, "pass");
  });
});
