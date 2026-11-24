import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Plan, PlanStep } from "./quest-contracts.js";
import { MODEL_TIERS, WORKERS, purposeOfWorker, workerRegistryProblems } from "./worker-registry.js";
import { fanOutResearch, sourcesWanted, wideCandidates } from "./quest-think-wide.js";
import { readySteps } from "./bridge.js";
import { runGates } from "./gate/gate-engine.js";
import { agentConfigSchema } from "../config/agent-config.js";

// [2026-10-22 05:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 — G-5 model per role · G-6 think wide by code · G-7 G2 enforce switch · G-8 G3 journal read · G-9 DAG pick (pure parts).

const st = (id: string, n: number, group: string, executor: string | undefined, o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, n, do: `bước ${id}`, agent: { group, ...(executor ? { executor } : {}), purpose: "step", max_steps: 6, timeout_s: 180 }, in: [], depends_on: [], risk: "R0", approval: "none", review: false, acceptance: ["sources"], ...o }) as PlanStep;
const PLAN = {
  plan_id: "pln_g6", goal: "Tổng hợp nghiên cứu dinh dưỡng gan thành file Word",
  steps: [
    st("tim_nghien_cuu", 1, "research", "research.paper.search", { do: "Tìm 10 nguồn nghiên cứu mới về dinh dưỡng cho người bệnh gan", out: "nghien_cuu" }),
    st("tao_file_word", 2, "document", "document.write.create", { in: ["nghien_cuu"], depends_on: ["tim_nghien_cuu"], product: { kind: "file", versioned: true }, review: true, risk: "R1", acceptance: ["file_version", "journal_row", "review_pass"] }),
  ],
} as unknown as Plan;
const CFG = { wide: "research" as const, fanout: 2, min_sources: 8 };

describe("PHASE-0.128 doc 65 — G-5…G-9", () => {
  it("G-5 every worker has a tier; cheap roles are 'fast'; the owner's per-number override wins; unknown values fall back", () => {
    assert.deepEqual(workerRegistryProblems(), []);
    for (const w of WORKERS) assert.ok(MODEL_TIERS.includes(w.model_tier), w.id);
    assert.deepEqual(["ledger-writer", "extractor", "notifier", "researcher", "writer"].map((id) => purposeOfWorker(id)), ["fast", "fast", "fast", "step", "step"]);
    assert.equal(purposeOfWorker("ledger-writer", { "ledger-writer": "step" }), "step");
    assert.equal(purposeOfWorker("writer", { writer: "gpt-5" as never }), "step", "a model name is not a tier");
    assert.equal(purposeOfWorker("nobody"), "step");
    const cfg = agentConfigSchema.safeParse({ contract: "agent-config@1.0.0", tenant_id: 1, account_id: null, purposes: {}, tools: { off: [] }, memory: { history: 20, compact_after_messages: 30, session_idle_hours: 6 }, limits: { deadline_s: 900, parallel: 1, owner_wait_min: 15, review_rounds: 2, plan_max_steps: 8, staff_quest: false }, origin: {}, locks: {}, models: { by_worker: { writer: "step" }, origin: "cell" }, think: { wide: "research", fanout: 2, min_sources: 8 } });
    assert.ok(cfg.success, "agent-config@1.1 fields are additive");
  });

  it("G-6 think wide: a research step that needs ≥ min_sources with parallel > 1 becomes N angles + a merge that keeps its id; later steps are untouched; off / parallel 1 / few sources ⇒ nothing", () => {
    assert.equal(sourcesWanted(PLAN.steps[0]!, PLAN, null), 10);
    assert.deepEqual(wideCandidates(PLAN, CFG, 3, null).map((s) => s.id), ["tim_nghien_cuu"]);
    assert.deepEqual(wideCandidates(PLAN, { ...CFG, wide: "off" }, 3, null), []);
    assert.deepEqual(wideCandidates(PLAN, CFG, 1, null), []);
    assert.deepEqual(wideCandidates({ ...PLAN, steps: [{ ...PLAN.steps[0]!, do: "Tìm 3 nguồn" }, PLAN.steps[1]!] }, CFG, 3, null), []);
    const r = fanOutResearch(PLAN, CFG, 3, null)!;
    assert.ok(r);
    assert.deepEqual(r.plan.steps.map((s) => [s.n, s.id, s.depends_on]), [[1, "tim_nghien_cuu_g1", []], [2, "tim_nghien_cuu_g2", []], [3, "tim_nghien_cuu", ["tim_nghien_cuu_g1", "tim_nghien_cuu_g2"]], [4, "tao_file_word", ["tim_nghien_cuu"]]]);
    assert.deepEqual(r.plan.steps[2]!.in, ["nghien_cuu_g1", "nghien_cuu_g2"]);
    assert.equal(r.plan.steps[2]!.out, "nghien_cuu", "the merge keeps the original out key");
    assert.match(r.plan.steps[0]!.do, /góc 1\/2: nguồn học thuật/);
    assert.match(r.plan.steps[2]!.do, /^Gộp kết quả 2 góc/);
    assert.deepEqual(r.wide, { contract: "think-wide@1.0.0", source_step: "tim_nghien_cuu", angles: ["tim_nghien_cuu_g1", "tim_nghien_cuu_g2"], merge_step: "tim_nghien_cuu", why: "cần ≥ 8 nguồn · song song 3 · 2 góc" });
    assert.equal(fanOutResearch(PLAN, { ...CFG, fanout: 3 }, 2, null)!.wide.angles.length, 2, "fan-out never exceeds the parallel cap");
    // a ledger step is never split (PC-11)
    const ledger = { ...PLAN, steps: [st("ghi_so", 1, "ledger", "journal.entry.record", { do: "Ghi 10 nguồn thu", risk: "R1", acceptance: ["tool_receipt"] })] } as Plan;
    assert.equal(fanOutResearch(ledger, CFG, 3, null), null);
  });

  it("G-7 G2 is a warning until enforceG2; enforced ⇒ refuse. G-8 a journal ref is verified only when the site confirms it", async () => {
    const base = { jobId: "job_g7test000001", stepId: "s", attempt: 1, role: "research" as const, schemaId: "research.sources.v1", summary: "1 nguồn", data: { sources: [{ title: "A", doi: "10.1/a" }] }, family: null, priorFamily: null, files: [], toolsOk: ["send_zalo_message"], toolsFailed: [], toolOutputs: ["x"], allow: ["search_scholar"], risk: "R0" as const, product: false, now: new Date("2026-10-22T05:00:00Z") };
    assert.equal((await runGates({ ...base, evidenceRefs: [] })).verdict, "pass");
    assert.equal((await runGates({ ...base, evidenceRefs: [], enforceG2: true })).verdict, "refuse");
    const seen: number[] = [];
    const g = await runGates({ ...base, toolsOk: ["search_scholar"], evidenceRefs: ["journal:9812", "journal:77"] }, { journalFind: async (id) => (seen.push(id), id === 9812) });
    assert.deepEqual(seen, [9812, 77]);
    assert.deepEqual([g.gates[2]!.refs, g.gates[2]!.verified, g.gates[2]!.code], [2, 1, "ref_unverifiable"]);
    const none = await runGates({ ...base, toolsOk: ["search_scholar"], evidenceRefs: ["journal:9812"] });
    assert.deepEqual([none.gates[2]!.refs, none.gates[2]!.result], [0, "skip"], "no site read ⇒ not counted, never a fake pass");
  });

  it("G-9 the DAG pick: with S1 ∥ S2 → S3, S2 is picked while S1 is done and S3 waits; a failed dependency never unblocks S3", () => {
    const plan = { steps: [st("s1", 1, "research", "x.y"), st("s2", 2, "research", "x.y"), st("s3", 3, "document", "x.z", { depends_on: ["s1", "s2"] })] };
    const pick = (m: Record<string, string>) => readySteps(plan, new Map(Object.entries(m)))[0] ?? null;
    assert.equal(pick({}), "s1");
    assert.equal(pick({ s1: "completed_verified" }), "s2");
    assert.equal(pick({ s1: "completed_verified", s2: "skipped" }), "s3");
    assert.equal(pick({ s1: "completed_verified", s2: "failed" }), null);
    assert.equal(pick({ s1: "running" }), "s2", "a running step is not picked again");
  });
});
