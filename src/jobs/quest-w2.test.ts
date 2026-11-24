import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Plan, PlanStep, StepOutput } from "./quest-contracts.js";
import { WORKERS, workerOfRole, workerRegistryProblems } from "./worker-registry.js";
import { planV2Problems, upgradePlan } from "./plan-v2.js";
import { bridgeLogSchema, buildBridgeLog, checksumOf, readySteps } from "./bridge.js";
import { AGENT_TASK_CONTRACT, agentTaskSchema, envelopeTags, handoffTag, priorOfOutput, renderAgentTask, stepEnvelope, type EnvelopeInput } from "./quest-chain.js";
import { stepOutputV2Schema, toStepOutputV2 } from "./step-output-v2.js";
import { finalOutputSchema, renderFinalOutput } from "./final-output.js";
import { runGates } from "./gate/gate-engine.js";

// [2026-10-22 01:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B9…B13 — worker-registry@1, plan@2 overlay, the Bridge, agent-task@1, step-output@2, final-output@1 (pure).

const st = (id: string, n: number, group: string, executor: string | undefined, o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, n, do: `bước ${id}`, agent: { group, ...(executor ? { executor } : {}), purpose: "step", max_steps: 6, timeout_s: 180 }, in: [], depends_on: [], risk: "R0", approval: "none", review: false, acceptance: ["tool_receipt"], ...o }) as PlanStep;
// S1 ∥ S2 → S3 (ledger) → S4 (document file)
const PLAN = {
  plan_id: "pln_test_w2",
  goal: "Đọc thư và tra khách rồi ghi sổ và làm file",
  steps: [
    st("doc_thu", 1, "research", "research.paper.search"),
    st("tra_khach", 2, "research", "research.paper.search"),
    st("ghi_so", 3, "ledger", "journal.entry.record", { depends_on: ["doc_thu", "tra_khach"], risk: "R1" }),
    st("lam_file", 4, "document", "document.write.create", { depends_on: ["ghi_so"], product: { kind: "file", versioned: true }, review: true }),
  ],
} as unknown as Plan;

const out = (stepId: string, o: Partial<StepOutput> = {}): StepOutput => ({ contract: "step-output@1.1.0", job_id: "job_w2test00001", step_id: stepId, attempt: 1, status: "ok", artifact_ref: null, artifact: null, evidence_ref: [], summary: `xong ${stepId}`, out_key: null, error_code: null, usage: { tokens_in: 1, tokens_out: 1, ms: 1 }, at: "2026-10-22T06:48:00.000Z", ...o }) as StepOutput;

describe("PHASE-0.128 W2 — workers, plan@2, Bridge, agent-task, step-output@2, final-output", () => {
  it("W2-1 worker-registry@1: 8 fixed roles, each worker has a real benefit, its schemas exist; roles map to workers", () => {
    assert.equal(WORKERS.length, 8);
    assert.deepEqual(workerRegistryProblems(), []);
    assert.deepEqual(workerRegistryProblems([...WORKERS, { ...WORKERS[1]!, id: "extractor" }]), ["too_many_roles", "duplicate_id"]);
    assert.deepEqual(workerRegistryProblems([{ ...WORKERS[1]!, benefit: [] }]), ["extractor:no_benefit"]);
    assert.deepEqual(["research", "document", "ledger", "post", "compose", "other"].map((r) => workerOfRole(r as never)), ["researcher", "writer", "ledger-writer", "publisher", "writer", "executor"]);
  });

  it("W2-2 plan@2 by code: worker + out schema per step, the write step keyed job:step with its reconcile road, final output from the kept products; the check catches bad plans", () => {
    const v2 = upgradePlan(PLAN);
    assert.deepEqual(v2.steps.map((s) => [s.id, s.worker, s.out_schema]), [["doc_thu", "researcher", "research.sources.v1"], ["tra_khach", "researcher", "research.sources.v1"], ["ghi_so", "ledger-writer", "ledger.write.v1"], ["lam_file", "writer", "document.file.v1"]]);
    assert.deepEqual(v2.steps[2]!.idempotency, { key: "job:ghi_so", reconcile: "journal.find" });
    assert.equal(v2.steps[0]!.idempotency, null);
    assert.deepEqual(v2.final_output, { schema_id: "document.file.v1", from: ["ghi_so", "lam_file"] });
    assert.deepEqual(planV2Problems(v2, PLAN), []);
    const bad = { ...v2, steps: v2.steps.map((s) => (s.id === "ghi_so" ? { ...s, worker: "boss", idempotency: null } : s.id === "doc_thu" ? { ...s, depends_on: ["lam_file"] } : s)), final_output: { schema_id: "nope.v1", from: ["x"] } };
    assert.deepEqual(planV2Problems(bad, PLAN).sort(), ["doc_thu:dep_not_earlier", "final_output:schema_unknown", "final_output:unknown_step:x", "ghi_so:idempotency_required", "ghi_so:worker_unknown"].sort(), "well-formed but against the registries");
  });

  it("W2-3 Bridge: a DAG, not a list — S3 is ready only when S1 AND S2 are accepted; the log carries checksums, the mapping and the queue", () => {
    assert.deepEqual(readySteps(PLAN, new Map()), ["doc_thu", "tra_khach"]);
    assert.deepEqual(readySteps(PLAN, new Map([["doc_thu", "completed_verified"]])), ["tra_khach"]);
    const v2 = upgradePlan(PLAN);
    const one = buildBridgeLog({ plan: PLAN, v2, stepId: "doc_thu", attempt: 1, at: "2026-10-22T06:48:00.000Z", artifactRef: null, data: { sources: [{ title: "A" }] }, statusOf: new Map([["tra_khach", "running"]]) });
    assert.deepEqual(one.dependents_ready, [], "S3 still waits for S2");
    assert.deepEqual(one.mapped, [{ from: "doc_thu.data", to: "ghi_so.<ket_qua_buoc id=doc_thu>", schema_id: "research.sources.v1" }]);
    const two = buildBridgeLog({ plan: PLAN, v2, stepId: "tra_khach", attempt: 2, at: "2026-10-22T06:49:00.000Z", artifactRef: "fv:fv_aa:v1", data: { b: 1, a: 2 }, statusOf: new Map([["doc_thu", "completed_verified"]]) });
    assert.deepEqual([two.dependents_ready, two.enqueued, two.checkpoint], [["ghi_so"], ["ghi_so"], "job:tra_khach:2"]);
    assert.equal(two.data_checksum, checksumOf({ a: 2, b: 1 }), "key order never changes the checksum");
    assert.match(two.artifact!.checksum, /^sha256:[0-9a-f]{64}$/);
    for (const b of [one, two]) assert.ok(bridgeLogSchema.safeParse(b).success);
  });

  it("W2-4 agent-task@1: the five new tags come from ONE zod object, the Vietnamese envelope stays the body, the trace keeps the tag names; attribute text cannot break a tag", () => {
    const task = { job: "job_w2test00001", step: "ghi_so", attempt: 1, worker: "ledger-writer", executor: "journal.entry.record", skill: 'so"<x>', tools: ["book_record"], schema_id: "ledger.write.v1", required: ["ngay", "so_tien"], max_tool_calls: 8, timeout_s: 180 };
    assert.ok(agentTaskSchema.safeParse(task).success);
    const r = renderAgentTask(task);
    assert.equal(r.head[1], `<giao_viec worker="ledger-writer" executor="journal.entry.record" skill="so'‹x›"/>`);
    assert.deepEqual(r.tail.map((t) => /^<([a-z_]+)/.exec(t)![1]), ["cong_cu_duoc_phep", "hop_dong_dau_ra", "gioi_han"]);
    const env = { plan: PLAN, step: PLAN.steps[2]!, role: "ledger", request: "ghi khoản thu", recent: [], prior: [], asks: [], notes: [], journal: [], skillRules: [], rubric: [], recentDocs: [], fix: null, rules: [], task } as EnvelopeInput;
    const text = stepEnvelope(env);
    assert.match(text, new RegExp(`^\\[Việc nền — bước 3/4\\] ${AGENT_TASK_CONTRACT}`));
    assert.ok(text.indexOf("<dinh_danh") < text.indexOf("<nhiem_vu>") && text.indexOf("<hop_dong_dau_ra") > text.indexOf("<nhiem_vu>"));
    assert.match(text, /<hop_dong_dau_ra schema_id="ledger.write.v1" required="ngay,so_tien"\/>/);
    assert.deepEqual(envelopeTags(env).slice(-5), ["dinh_danh", "giao_viec", "cong_cu_duoc_phep", "hop_dong_dau_ra", "gioi_han"]);
    assert.doesNotMatch(stepEnvelope({ ...env, task: undefined }), /agent-task|<dinh_danh/, "no task ⇒ the step-input@1 envelope as before");
  });

  it("W2-5 step-output@2: no 'ok' (a worker only submits), evidence typed, missing fields named, gate warnings carried, the hand-off is the byte-identical handoffTag", async () => {
    const o = out("ghi_so", { data: { row: "x", missing: ["người nộp"] }, evidence_ref: ["journal:9812"] });
    const g = await runGates({ jobId: "job_w2test00001", stepId: "ghi_so", attempt: 1, role: "ledger", schemaId: "ledger.write.v1", summary: o.summary, data: o.data!, family: null, priorFamily: null, evidenceRefs: [], files: [], toolsOk: ["book_record", "x_tool"], toolsFailed: [], toolOutputs: [], allow: ["book_record"], risk: "R1", product: false, now: new Date("2026-10-22T05:00:00Z") });
    const v = toStepOutputV2(o, { n: 3, schemaId: "ledger.write.v1", gate: g });
    assert.ok(stepOutputV2Schema.safeParse(v).success);
    assert.equal(v.status, "submitted");
    assert.deepEqual(v.evidence, [{ type: "journal_row", ref: "journal:9812" }]);
    assert.deepEqual(v.missing, [{ field: "doi_tuong", why: "bước báo thiếu" }]);
    assert.deepEqual(v.warnings, ["tool_not_allowed", "required_missing"]);
    assert.equal(v.handoff_xml, handoffTag(priorOfOutput("ghi_so", 3, o)));
    assert.equal(toStepOutputV2(out("x", { status: "partial" }), { n: 1, schemaId: null }).status, "submitted");
  });

  it("W2-6 final-output@1: <ket_qua_cuoi> by plan@2 final_output — data of the named steps, products, evidence, limits, each step with its gate layers; nothing breaks the XML", () => {
    const v2 = upgradePlan(PLAN);
    const steps = PLAN.steps.map((s) => ({ id: s.id, n: s.n, status: "completed_verified", output: s.id === "lam_file" ? out(s.id, { data: { file: "bao-cao.docx", sections: ["<Mở đầu>"] }, artifact_ref: "fv:fv_aa:v2", artifact: { kind: "file", title: "bao-cao.docx", version: 2 }, evidence_ref: ["fv:fv_aa:v2"] }) : out(s.id, { data: { row: "x" }, evidence_ref: s.id === "ghi_so" ? ["journal:9812"] : [] }), layers: [{ g: "G1", r: "pass" }, { g: "G3", r: "warn" }] }));
    const xml = renderFinalOutput({ jobId: "job_w2test00001", v2, steps, limits: ["chưa có ghi chú"] });
    assert.match(xml, /^<ket_qua_cuoi schema_id="document.file.v1" job="job_w2test00001">/);
    assert.match(xml, /<du_lieu>\{"ghi_so":\{"row":"x"\},"lam_file":\{"file":"bao-cao.docx","sections":\["\\u003cMở đầu\\u003e"\]\}\}<\/du_lieu>/);
    assert.match(xml, /<san_pham>bao-cao.docx \(fv:fv_aa:v2\)<\/san_pham>/);
    assert.match(xml, /<bang_chung>journal:9812 · fv:fv_aa:v2<\/bang_chung>/);
    assert.match(xml, /<buoc>doc_thu ACCEPTED \(G1✓ G3⚠\) · tra_khach ACCEPTED/);
    assert.ok(finalOutputSchema.safeParse({ contract: "final-output@1.0.0", job_id: "job_w2test00001", schema_id: v2.final_output.schema_id, xml, at: "2026-10-22T06:48:00.000Z" }).success);
  });
});

// [2026-10-22 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 — G-1 one tool-call limit · G-3 lessons come back · duplicate_write said by G4
describe("PHASE-0.128 doc 64 — just-enough agent gaps", () => {
  it("G-1 one number for the limit the model reads, the loop that runs it and Gate G2", async () => {
    const R = await import("./quest-runner.js");
    assert.equal(R.maxToolCallsOf({ product: undefined }), 8);
    assert.equal(R.maxToolCallsOf({ product: { kind: "file", versioned: true } }), 16);
  });

  it("G-3 only 👎 / sửa rows are lessons, ≤ 3, newest first, phone numbers masked", async () => {
    const { lessonLines } = await import("./quest-context.js");
    const row = (id: number, title: string, summary: string) => ({ entry_id: id, kind: "job.feedback", title, doc_date: "2026-10-22", card: { summary } });
    const out = lessonLines([row(5, "👎 phản hồi việc nền", "Việc job_a: chủ chê — thiếu bảng, gọi 0912345678"), row(4, "👍 phản hồi việc nền", "Chủ khen kết quả"), row(3, "👎 phản hồi việc nền", "b"), row(2, "👎 phản hồi việc nền", "c"), row(1, "👎 phản hồi việc nền", "d")]);
    assert.equal(out.length, 3);
    assert.match(out[0]!, /^Bài học \(chủ chê việc trước\): #5 · job\.feedback · 2026-10-22 · 👎 phản hồi việc nền — Việc job_a: chủ chê — thiếu bảng, gọi \*\*\*$/);
    assert.ok(!out.some((l) => l.includes("👍")));
  });

  it("G4 says duplicate_write when the write tool answered 'already written' (a warning: the row exists, never a second one)", async () => {
    const base = { jobId: "job_w2test00001", stepId: "ghi_so", attempt: 2, role: "ledger" as const, schemaId: "ledger.write.v1", summary: "x", data: { row: "x" }, family: null, priorFamily: null, evidenceRefs: [], files: [], toolsOk: ["book_record"], toolsFailed: [], allow: ["book_record"], risk: "R1" as const, product: false, now: new Date("2026-10-22T05:00:00Z") };
    const dup = await runGates({ ...base, toolOutputs: ["Đã ghi trước đó rồi (Sổ thu chi, mã TC-12) — không ghi lại lần hai."] });
    assert.deepEqual([dup.gates[3]!.result, dup.gates[3]!.code, dup.verdict], ["warn", "duplicate_write", "pass"]);
    assert.equal((await runGates({ ...base, toolOutputs: ["Đã ghi 1 dòng"] })).gates[3]!.result, "pass");
    assert.equal((await runGates({ ...base, role: "research", schemaId: "research.sources.v1", data: { sources: [{ title: "A", doi: "10.1/a" }] }, toolOutputs: ["Đã ghi trước đó rồi"] })).gates[3]!.code, undefined, "only a write schema");
  });
});
