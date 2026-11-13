import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/** PHASE-0.127 S127-B1 / B6 — link-trace@1 (pure builder, ≤ 2 KB, no leaks) + the attempt ledger (058: trace_json, turn_id) + lease heartbeat. */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 — new file.

let ctx: WpTestContext;
let S: typeof import("./job-store.js");
let A: typeof import("./agentic-contracts.js");
const U = "a".repeat(64);

function contract() {
  return {
    contract: "job-contract@1.0.0",
    job_id: "job_" + Math.random().toString(36).slice(2, 14).padEnd(12, "x"),
    idempotency_key: S.jobIdempotencyKey(7, U, "ledger.record", 1, String(Math.random())),
    tenant_ref: "t_7",
    owner_user_ref: U,
    actor: { type: "user", ref: U },
    origin: { surface: "zalo_1_1", account_id: "100001", turn_id: "t1" },
    skill: { id: "ledger.record", version: 1, hash: "4be1" },
    inputs: {},
    execution_policy: { allowed_executors: ["sheets.values.append"], approvals: [], deadline_s: 900 },
    acceptance: [{ step: "write_row", need: "sheet_row_readback" }],
  };
}
const STEPS = [{ step_id: "write_row", executor_id: "sheets.values.append", side_effect: "draft" }];

const input = (over: Partial<import("./agentic-contracts.js").TraceInput> = {}): import("./agentic-contracts.js").TraceInput => ({
  role: "research",
  level: 3,
  minLevel: 3,
  tags: ["nhiem_vu", "yeu_cau_chu", "hoi_thoai_gan", "so_ghi_chep"],
  inputChars: 6420,
  model: "openrouter/gpt-4o-mini",
  usage: { in: 5120, out: 880, toolCalls: 3 },
  ms: 41230,
  gate: { result: "pass", codes: [], fixSent: false },
  review: null,
  tools: [{ name: "web_search", ok: true }],
  wave: null,
  receipt: null,
  ...over,
});

before(async () => {
  ctx = await bootWpTest({});
  S = await import("./job-store.js");
  A = await import("./agentic-contracts.js");
});
after(async () => ctx.close());

describe("PHASE-0.127 link-trace@1 (pure)", () => {
  it("T1 builds a valid trace with every field", () => {
    const t = A.buildTrace(input({ review: { round: 1, verdict: "fix", failed: ["du_cot"], usage: { in: 2100, out: 300 }, model: "gpt-4o", ms: 9000 }, wave: { id: "w1", width: 3 } }));
    assert.equal(A.linkTraceSchema.safeParse(t).success, true);
    assert.equal(t.contract, "link-trace@1.0.0");
    assert.equal(t.review?.verdict, "fix");
    assert.deepEqual(A.traceBrief(1, t), { attempt: 1, level: 3, gate: "pass", verdict: "fix", ms: 50230, in: 7220, out: 1180 });
  });

  it("T1b stays ≤ 2 KB with 12 long tool names and 12 tags, cutting tools first", () => {
    const long = "x".repeat(60);
    const t = A.buildTrace(input({ tools: Array.from({ length: 12 }, () => ({ name: long, ok: true })), tags: Array.from({ length: 12 }, () => "t".repeat(20)), review: { round: 2, verdict: "ask_owner", failed: Array.from({ length: 8 }, () => "f".repeat(40)), usage: { in: 1, out: 1 }, model: "m".repeat(80), ms: 1 }, receipt: "r".repeat(120) }));
    assert.ok(JSON.stringify(t).length <= A.LINK_TRACE_MAX_BYTES);
    assert.equal(A.linkTraceSchema.safeParse(t).success, true);
  });

  it("T2 never carries phone-like digits, 64-hex hashes or e-mails (ids in names are masked)", () => {
    const t = A.buildTrace(input({ tools: [{ name: "send_to_0912345678", ok: true }], model: "m-84912345678", receipt: "rcpt_123456789012" }));
    assert.equal(A.traceLeaks(t), false);
    assert.equal(A.traceLeaks({ x: "a".repeat(64).replace(/a/g, "f") }), true);
    assert.equal(A.traceLeaks({ x: "chu@shop.vn" }), true);
  });

  it("T2b clamps levels and negative / NaN numbers", () => {
    const t = A.buildTrace(input({ level: 9, minLevel: -1, ms: -5, usage: { in: Number.NaN, out: 2.7, toolCalls: -1 } }));
    assert.equal(t.level, 4);
    assert.equal(t.min_level, 0);
    assert.equal(t.ms, 0);
    assert.deepEqual(t.usage, { in: 0, out: 2, tool_calls: 0 });
  });

  it("parseTrace: null / junk / other contract ⇒ null", () => {
    assert.equal(A.parseTrace(null), null);
    assert.equal(A.parseTrace("{oops"), null);
    assert.equal(A.parseTrace(JSON.stringify({ contract: "link-trace@9" })), null);
    assert.ok(A.parseTrace(JSON.stringify(A.buildTrace(input()))));
  });
});

describe("PHASE-0.127 attempt ledger (migration 058)", () => {
  it("T3 every attempt keeps its own trace + turn id (a second attempt does not overwrite the first)", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const a1 = await S.beginAttempt(c.job_id, "write_row", 1);
    await S.finishAttempt(a1.idempotency_key, { status: "failed", error_code: "gate" });
    assert.equal(await S.setAttemptTrace(a1.idempotency_key, 901, A.buildTrace(input({ gate: { result: "fail", codes: ["count_mismatch"], fixSent: true } }))), true);
    const a2 = await S.beginAttempt(c.job_id, "write_row", 2);
    await S.finishAttempt(a2.idempotency_key, { status: "ok" });
    assert.equal(await S.setAttemptTrace(a2.idempotency_key, 902, A.buildTrace(input())), true);
    const rows = await S.attemptTraces(c.job_id);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => [r.attempt_no, r.turn_id, r.trace?.gate.result]), [[1, 901, "fail"], [2, 902, "pass"]]);
    assert.ok(rows[0]!.started_at && rows[0]!.finished_at);
    assert.deepEqual(rows[0]!.trace?.gate.codes, ["count_mismatch"]);
  });

  it("T4 a bad trace is refused and leaves the row as it was; no trace ⇒ null", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const a1 = await S.beginAttempt(c.job_id, "write_row", 1);
    assert.equal(await S.setAttemptTrace(a1.idempotency_key, 5, { contract: "link-trace@1.0.0", role: "nope" }), false);
    const rows = await S.attemptTraces(c.job_id);
    assert.equal(rows[0]!.trace, null);
    assert.equal(rows[0]!.turn_id, null);
  });
});

describe("PHASE-0.127 S127-B6 lease heartbeat", () => {
  it("only the worker holding the lease of a running job renews it", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const t0 = Date.parse("2026-10-21T10:00:00Z");
    assert.equal(await S.claimLease(7, c.job_id, "cell:a:1", t0), true);
    assert.equal(await S.renewLease(7, c.job_id, "cell:b:2", t0 + 60_000), false);
    assert.equal(await S.renewLease(7, c.job_id, "cell:a:1", t0 + 60_000), true);
    // after the renewal the lease outlives the first 120 s: recovery at t0+150 s finds nothing stale
    assert.equal(await S.recoverLeases(t0 + 150_000), 0);
    assert.equal((await S.getJob(7, c.job_id))?.status, "running");
  });
});
