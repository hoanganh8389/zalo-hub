import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/** PHASE-0.127 S127-B4 — ops-day@1: numbers of a day (pure), owner copy without money/tokens/levels, loaders on a real (SQLite) DB; maturity levels. */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4 — new file.

let ctx: WpTestContext;
let O: typeof import("./ops-day.js");
let L: typeof import("./ops-level.js");
let S: typeof import("../jobs/job-store.js");
let A: typeof import("../jobs/agentic-contracts.js");
let Db: typeof import("../db/index.js");

before(async () => {
  ctx = await bootWpTest({});
  O = await import("./ops-day.js");
  L = await import("./ops-level.js");
  S = await import("../jobs/job-store.js");
  A = await import("../jobs/agentic-contracts.js");
  Db = await import("../db/index.js");
});
after(async () => ctx.close());

const tr = (over: Partial<import("../jobs/agentic-contracts.js").TraceInput> = {}) =>
  A.buildTrace({ role: "research", level: 3, minLevel: 3, tags: ["nhiem_vu"], inputChars: 100, model: "m", usage: { in: 1000, out: 100, toolCalls: 1 }, ms: 1000, gate: { result: "pass", codes: [], fixSent: false }, ...over });

function job(over: Partial<import("./ops-day.js").JobFact> = {}): import("./ops-day.js").JobFact {
  return {
    job_id: "job_a", tenant_id: 7, account_id: "100001", created_at: "2026-10-21T06:00:00.000Z", finished_at: "2026-10-21T06:04:00.000Z", status: "completed_verified", goal: "Tìm nghiên cứu rồi làm Word", source: "intent",
    steps: [
      { step_id: "s1", status: "completed_verified", depends: false, traces: [tr()], asked: false, timeoutDefault: false },
      { step_id: "s2", status: "completed_verified", depends: true, traces: [tr({ role: "document", level: 4, gate: { result: "fail", codes: ["count_mismatch"], fixSent: true }, review: { round: 1, verdict: "fix", failed: ["du_cot"], usage: { in: 1, out: 1 }, model: "r", ms: 1 } }), tr({ role: "document", level: 4, review: { round: 2, verdict: "pass", failed: [], usage: { in: 1, out: 1 }, model: "r", ms: 1 } })], asked: false, timeoutDefault: false },
      { step_id: "assemble", status: "completed_verified", depends: false, traces: [], asked: false, timeoutDefault: false },
    ],
    waited_ms: 0, tokens: { in: 50_000, out: 8_000, calls: 5 }, ...over,
  };
}

describe("PHASE-0.127 ops-day@1 (pure)", () => {
  it("computes the day: prompts, jobs, gate first pass, context, reviews, owner asks, tokens, minutes", () => {
    const asked = job({ job_id: "job_b", status: "completed_partial", waited_ms: 120_000, finished_at: "2026-10-21T07:10:00.000Z", created_at: "2026-10-21T07:00:00.000Z", tokens: { in: 100_000, out: 20_000, calls: 9 }, steps: [{ step_id: "s1", status: "completed_verified", depends: false, traces: [tr()], asked: true, timeoutDefault: true }] });
    const running = job({ job_id: "job_c", status: "running", finished_at: null, tokens: null, source: "skill" });
    const m = O.computeOpsMetrics({
      day: "2026-10-21",
      turns: [{ source: "message", reply_kind: "agent", request_kind: null }, { source: "message", reply_kind: "silent", request_kind: null }, { source: "message", reply_kind: "fallback_error", request_kind: null }, { source: "schedule", reply_kind: "agent", request_kind: null }],
      jobs: [job(), asked, running],
      orch: null,
    });
    assert.equal(m.turns_total, 3); // step turns (source=schedule) are not prompts
    assert.equal(m.prompts, 2);
    assert.equal(m.turns_fallback_error, 1);
    assert.equal(m.prompts_by_kind, null); // W2 not yet
    assert.equal(m.jobs_opened, 3);
    assert.deepEqual(m.jobs_by_source, { intent: 2, skill: 1 });
    assert.deepEqual(m.jobs_outcome, { completed_verified: 1, completed_partial: 1, running: 1 });
    assert.equal(m.jobs_no_rescue_rate, 0.5); // 1 verified without owner / 2 finished
    assert.equal(m.handoffs, 2); // s2 of job_a and job_c
    assert.ok(m.gate_first_pass_rate !== null && m.gate_first_pass_rate < 1);
    assert.deepEqual(m.gate_fail_codes, { count_mismatch: 2 });
    assert.equal(m.context_c_min, 3);
    assert.equal(m.owner_asked_rate, 0.333);
    assert.equal(m.owner_timeout_default_rate, 1);
    assert.equal(m.tokens_per_job_p50, 58_000);
    assert.equal(m.duration_p50_min, 4); // job_b: 10 min − 2 min waiting = 8; job_a 4 ⇒ p50 4
    assert.equal(m.duration_p95_min, 8);
    assert.deepEqual(m.review_verdicts, { fix: 2, pass: 2 });
    assert.equal(m.measured.traces, true);
    assert.equal(m.measured.feedback, false);
    assert.equal(m.feedback_score, null);
  });

  it("a day without anything ⇒ null numbers, never 0 rates", () => {
    const m = O.computeOpsMetrics({ day: "2026-10-21", turns: [], jobs: [], orch: null });
    assert.equal(m.jobs_no_rescue_rate, null);
    assert.equal(m.context_c_avg, null);
    assert.equal(m.tokens_per_job_p50, null);
    assert.deepEqual(m.measured, { turns: false, jobs: false, traces: false, request_kind: false, feedback: false });
  });

  it("the owner copy has counts only: no token / cost / level key anywhere, phone masked in goals", () => {
    const d: import("./ops-day.js").OpsDay = { contract: O.OPS_DAY_CONTRACT, audience: "admin", date: "2026-10-21", scope: { tenant: 7, account: "100001" }, metrics: O.computeOpsMetrics({ day: "2026-10-21", turns: [], jobs: [job({ goal: "Gọi lại 0912345678 về báo giá" })], orch: null }), jobs: O.jobLines([job({ goal: "Gọi lại 0912345678 về báo giá" })]) };
    const o = O.ownerCopy(d, 7, "100001");
    assert.equal(o.audience, "owner");
    assert.ok(!/0912345678/.test(JSON.stringify(o)));
    assert.ok(!/"tokens?/.test(JSON.stringify(o)));
    assert.throws(() => O.assertOwnerSafe({ counts: { tokens_total: 1 } }), /forbidden key/);
    assert.throws(() => O.assertOwnerSafe({ a: { cost_usd: 1 } }), /forbidden key/);
    assert.equal(O.opsDayHash(o), O.opsDayHash(O.ownerCopy(d, 7, "100001")));
  });
});

describe("PHASE-0.127 ops-day@1 loaders (DB)", () => {
  it("reads a planned job of the day with its steps, attempts and traces; another tenant / non-plan job is left out", async () => {
    const db = Db.getDb();
    const t = "2026-10-21T03:00:00.000Z";
    const contract = JSON.stringify({ origin: { account_id: "100001", surface: "zalo_1_1" }, inputs: { plan: { goal: "Tìm rồi viết", steps: [{ id: "s1", depends_on: [] }, { id: "s2", depends_on: ["s1"] }] } } });
    for (const [id, tenant, skill] of [["job_ops_one000", 7, "plan:p1"], ["job_ops_two000", 8, "plan:p2"], ["job_ops_led000", 7, "ledger.record"]] as const) {
      await db.run("INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at, finished_at) VALUES (?, ?, ?, ?, ?, 1, '', ?, 'completed_verified', 0, ?, ?, ?)", [id, tenant, "u", id, skill, contract, t, t, "2026-10-21T03:05:00.000Z"]);
      for (const [pos, sid] of [[0, "s1"], [1, "s2"]] as const) await db.run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at) VALUES (?, ?, ?, 'x', 'read', 'completed_verified', 1, '[]', ?)", [id, sid, pos, t]);
    }
    const a = await S.beginAttempt("job_ops_one000", "s2", 1);
    await S.setAttemptTrace(a.idempotency_key, null, tr({ gate: { result: "fail", codes: ["data_missing"], fixSent: true } }));
    const facts = await O.loadJobFacts({ tenantId: 7 }, "2026-10-21T00:00:00.000Z", "2026-10-22T00:00:00.000Z");
    assert.deepEqual(facts.map((f) => f.job_id), ["job_ops_one000"]);
    assert.equal(facts[0]!.goal, "Tìm rồi viết");
    assert.deepEqual(facts[0]!.steps.map((s) => [s.step_id, s.depends, s.traces.length]), [["s1", false, 0], ["s2", true, 1]]);
    assert.equal(facts[0]!.steps[1]!.traces[0]?.gate.codes[0], "data_missing");
    const all = await O.loadJobFacts("all", "2026-10-21T00:00:00.000Z", "2026-10-22T00:00:00.000Z");
    assert.ok(all.some((f) => f.job_id === "job_ops_two000"));
    const day = await O.buildOpsDay({ tenantId: 7 }, "2026-10-21", "UTC");
    assert.equal(day.metrics.jobs_opened, 1);
    assert.equal(day.metrics.gate_first_pass_rate, 0);
    assert.equal(day.jobs[0]!.steps, "1/2"); // beginAttempt put s2 back to running
  });
});

describe("PHASE-0.127 maturity levels (30 §4)", () => {
  const st = { quest_runner: true, plan_schema: true, tool_registry: true, replan_handled: false, review_fail_closed: false, session_compact: false, tool_drop_reasons: 14, skills_with_delegation: 0 };
  const w: import("./ops-level.js").AgenticWindow = { days_measured: 1, stable_days: 0, jobs_real: 3, jobs_no_rescue_rate: 0.5, duration_p95_min: 8, plan_first_valid_rate: null, replans: 0, replan_rate: null, mcp_steps_receipt_rate: null, tool_error_rate: 0.01, context_c_min: 3, journal_rows_per_job: null, feedback_count: 0, feedback_score: null, lessons_to_draft: 0, review_unsure_rate: null };
  it("today's cell: autonomy/planning/tools M2, memory/feedback M1 ⇒ published M1 (the bottleneck)", () => {
    const l = L.levelsOf(st, w);
    assert.deepEqual(l, { autonomy: 2, planning: 2, tools: 2, memory: 1, feedback: 1 });
    assert.equal(L.publishedLevel(l), 1);
  });
  it("no baseline packaged ⇒ M0 where the code is unknown; a rule never skips a level", () => {
    assert.equal(L.levelsOf(null, w).autonomy, 0);
    const big = { ...w, jobs_real: 25, jobs_no_rescue_rate: 0.9, duration_p95_min: 4, stable_days: 20 };
    assert.equal(L.levelsOf(st, big).autonomy, 4);
    assert.equal(L.levelsOf({ ...st, quest_runner: false }, big).autonomy, 0);
  });
});

// [2026-10-24 09:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B11 — notes no step read, counted on finished jobs only
describe("notes metric (TC-13)", () => {
  it("notesOf counts total and unread; computeOpsMetrics counts unread only on finished jobs", async () => {
    const O = await import("./ops-day.js");
    const c = JSON.stringify({ inputs: { notes: [{ at: "a", text: "x", step: "s2" }, { at: "b", text: "y", step: null }, { at: "c", text: "z" }] } });
    assert.deepEqual(O.notesOf(c), { total: 3, unread: 2 });
    assert.deepEqual(O.notesOf("{bad"), { total: 0, unread: 0 });
    const base = { tenant_id: 7, account_id: "100001", created_at: "2026-10-21T01:00:00Z", finished_at: "2026-10-21T02:00:00Z", goal: "g", source: "intent" as const, steps: [], waited_ms: 0, tokens: null };
    const m = O.computeOpsMetrics({ day: "2026-10-21", turns: [], orch: null, jobs: [
      { ...base, job_id: "a", status: "completed_partial", notes: { total: 2, unread: 2 } },
      { ...base, job_id: "b", status: "running", finished_at: null, notes: { total: 1, unread: 1 } },
      { ...base, job_id: "c", status: "completed_verified", notes: { total: 2, unread: 0 } },
    ] });
    assert.deepEqual([m.notes_total, m.notes_unread_closed, m.notes_unread_rate], [5, 2, 0.5]);
  });
});
