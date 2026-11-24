import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/** PHASE-0.117 T117-J* — Job contracts, acceptance truth table and the cell's Job ledger (idempotency, attempts, lease, recovery, evidence). */
// [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J0/J1/J2

let ctx: WpTestContext;
let S: typeof import("./job-store.js");
let A: typeof import("./job-acceptance.js");
let C: typeof import("./job-contracts.js");
const U = "a".repeat(64);

function contract(over: Record<string, unknown> = {}) {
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
    execution_policy: { allowed_executors: ["sheets.values.append", "sheets.values.get"], approvals: [], deadline_s: 900 },
    acceptance: [{ step: "write_row", need: "sheet_row_readback" }],
    ...over,
  };
}
const STEPS = [{ step_id: "write_row", executor_id: "sheets.values.append", side_effect: "draft" }];
const evi = (over: Record<string, unknown> = {}) => ({ id: "evi_1", kind: "sheet_row_readback", ref: "sheet:1AbC…!ThuChi!A120:M121", record_ids: ["cb_0123456789abcdef"], hash: "sha256:" + "0".repeat(64), method: "read_back", ...over });

before(async () => {
  ctx = await bootWpTest({});
  S = await import("./job-store.js");
  A = await import("./job-acceptance.js");
  C = await import("./job-contracts.js");
});
after(async () => ctx.close());

describe("PHASE-0.117 job contracts + acceptance (pure)", () => {
  it("J1 a valid contract parses; an unknown field or a bad executor id is refused", () => {
    assert.equal(C.jobContractSchema.safeParse(contract()).success, true);
    assert.equal(C.jobContractSchema.safeParse({ ...contract(), extra: 1 }).success, false);
    assert.equal(C.jobContractSchema.safeParse(contract({ execution_policy: { allowed_executors: ["Bad Name"] } })).success, false);
  });

  it("J2 evidence is a reference + hash: raw e-mail, phone, token or content is refused (R-JOB-6)", () => {
    assert.deepEqual(C.evidenceProblems(C.evidenceSchema.parse(evi())), []);
    assert.ok(C.evidenceProblems(C.evidenceSchema.parse(evi({ ref: "mail to khach@example.com" }))).length > 0);
    assert.ok(C.evidenceProblems(C.evidenceSchema.parse(evi({ ref: "zalo:0901234567" }))).length > 0);
    assert.ok(C.evidenceProblems(C.evidenceSchema.parse(evi({ ref: "EAAGm0PX4ZCpsBAKZCZBzZCZC123456789abcdef" }))).length > 0);
    assert.ok(C.evidenceProblems(C.evidenceSchema.parse(evi({ ref: "Chào anh, em gửi báo giá như sau đây nhé" }))).length > 0);
  });

  it("J3 truth table: verified only when every acceptance line has its evidence; side effect without proof = partial", () => {
    const acc = [{ step: "write_row", need: "sheet_row_readback" }, { step: "send_zalo", need: "provider_message_id" }];
    const v = (a: string, b: string, kinds: string[] = ["sheet_row_readback"]) => A.evaluateJob(acc, [{ step_id: "write_row", status: a as never, evidence_kinds: kinds }, { step_id: "send_zalo", status: b as never, evidence_kinds: b === "completed_verified" ? ["provider_message_id"] : [] }]);
    assert.equal(v("completed_verified", "completed_verified").status, "completed_verified");
    assert.equal(v("completed_verified", "failed").status, "completed_partial");
    assert.equal(v("completed_verified", "completed_verified", []).status, "completed_partial", "đã ghi nhưng thiếu bằng chứng đọc lại");
    assert.equal(v("completed_verified", "waiting_approval").status, "waiting_approval");
    assert.equal(v("unknown", "pending").status, "running", "unknown phải đối soát trước");
    assert.equal(v("blocked_permission", "pending").status, "running");
    assert.equal(v("blocked_permission", "skipped").status, "blocked_permission");
    assert.equal(v("failed", "skipped").status, "failed");
    assert.equal(A.evaluateJob([], [{ step_id: "x", status: "completed_verified", evidence_kinds: [] }]).status, "completed_partial", "không có acceptance thì không bao giờ verified");
  });

  it("J4 a final Job never moves", () => {
    assert.equal(A.canMove("completed_verified", "running"), false);
    assert.equal(A.canMove("waiting_approval", "queued"), true);
    assert.equal(A.canMove("queued", "completed_verified"), false);
  });
});

describe("PHASE-0.117 job store (cell DB)", () => {
  it("J5 the same request makes one Job (idempotency key), steps must be allowed executors", async () => {
    const c = contract();
    const a = await S.createJob(7, c, STEPS);
    const b = await S.createJob(7, { ...c, job_id: "job_otherid0000" }, STEPS);
    assert.ok(a.ok && b.ok);
    if (a.ok && b.ok) {
      assert.equal(a.created, true);
      assert.equal(b.created, false);
      assert.equal(b.job.job_id, a.job.job_id);
    }
    const bad = await S.createJob(7, contract(), [{ step_id: "x", executor_id: "zalo.message.send", side_effect: "external_send" }]);
    assert.equal(bad.ok, false);
  });

  it("J6 one attempt row per (job, step, attempt_no): a retry of the same attempt is not a second call (R-JOB-3)", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const a1 = await S.beginAttempt(c.job_id, "write_row", 1);
    const again = await S.beginAttempt(c.job_id, "write_row", 1);
    assert.equal(a1.fresh, true);
    assert.equal(again.fresh, false);
    assert.equal(again.idempotency_key, `${c.job_id}:write_row:1`);
  });

  it("J7 evidence with raw content is refused before it is stored; good evidence verifies the Job", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const bad = await S.setStep(c.job_id, "write_row", "completed_verified", [evi({ ref: "khach@example.com" })]);
    assert.equal(bad.ok, false);
    const ok = await S.setStep(c.job_id, "write_row", "completed_verified", [evi()]);
    assert.equal(ok.ok, true);
    const verdict = A.evaluateJob(c.acceptance, await S.stepViews(c.job_id));
    assert.equal(verdict.status, "completed_verified");
  });

  it("J8 lease: one worker at a time; an expired lease after a restart turns the running step into `unknown` and re-queues the Job", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    const t0 = Date.parse("2026-10-17T05:00:00Z");
    assert.equal(await S.claimLease(7, c.job_id, "w1", t0), true);
    assert.equal(await S.claimLease(7, c.job_id, "w2", t0 + 1000), false, "w2 không giành được khi w1 còn lease");
    await S.beginAttempt(c.job_id, "write_row", 1);
    const n = await S.recoverLeases(t0 + S.LEASE_MS + 1000);
    assert.ok(n >= 1);
    assert.equal((await S.getJob(7, c.job_id))?.status, "queued");
    assert.equal((await S.getSteps(c.job_id))[0]?.status, "unknown");
    assert.equal(await S.claimLease(7, c.job_id, "w2", t0 + S.LEASE_MS + 2000), true);
  });

  it("J9 event seq grows per Job; a final Job refuses further moves; tenants are separate", async () => {
    const c = contract();
    await S.createJob(7, c, STEPS);
    assert.equal(await S.nextSeq(7, c.job_id), 1);
    assert.equal(await S.nextSeq(7, c.job_id), 2);
    assert.equal(await S.moveJob(7, c.job_id, "running"), true);
    assert.equal(await S.moveJob(7, c.job_id, "completed_verified"), true);
    assert.equal(await S.moveJob(7, c.job_id, "running"), false);
    assert.equal(await S.getJob(8, c.job_id), null);
  });
});

// [2026-10-17 02:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 — job-event@1 rides the outbox to the Hub
describe("PHASE-0.117 job events (outbox → Hub)", () => {
  it("J15 one event per seq on the outbox, keyed job:<tenant>:<job>:<seq> (a replay never duplicates); the final one carries job-result@1", async () => {
    const E = await import("./job-events.js");
    const H = await import("../hub-sink/hub-client.js");
    assert.match(H.eventUrl("job_event", "https://hub.example/wp-json/bizcity/v1"), /\/zalo-hub\/job-event$/);
    const c = contract({ origin: { surface: "zalo_1_1", account_id: "100001", turn_id: "t9" } });
    await S.createJob(7, c, STEPS);
    const seq = await S.nextSeq(7, c.job_id);
    const sent1 = await E.emitJobEvent(7, c.job_id, seq, "requested");
    const sent2 = await E.emitJobEvent(7, c.job_id, seq, "requested");
    assert.equal(sent1, true);
    assert.equal(sent2, false, "cùng seq ⇒ không thêm dòng outbox");
    const { getDb } = await import("../db/index.js");
    const rows = await getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'job_event' AND payload LIKE ?", [`%${c.job_id}%`]);
    assert.equal(rows.length, 1);
    const p = JSON.parse(rows[0]!.payload);
    assert.equal(p.contract, "job-event@1.0.0");
    assert.equal(p.idempotency_key, `job:7:${c.job_id}:${seq}`);
    assert.equal(p.account_id, "100001");
    assert.equal(p.owner_user_ref, U);
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(JSON.stringify(p)), "không email trong sự kiện");
  });

  it("J16 a Job with no Zalo number (web) is not routed (the site reads it back instead)", async () => {
    const E = await import("./job-events.js");
    const c = contract({ origin: { surface: "web_editor", account_id: "", turn_id: "" } });
    await S.createJob(7, c, STEPS);
    assert.equal(await E.emitJobEvent(7, c.job_id, 1, "requested"), false);
  });

  // [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2h — the Job page approves in place: approval_requested names its draft
  it("J17 approval_requested carries draft_id (act_…); other kinds and junk ids never do", async () => {
    const E = await import("./job-events.js");
    const j = { job_id: "job_abcdefabcdef", owner_user_ref: U, account_id: "100001", status: "waiting_approval", skill_id: "ledger.setup" };
    assert.equal(E.buildJobEvent(7, j, 2, "approval_requested", { step_id: "create_sheet", draft_id: "act_0123456789ab" }).draft_id, "act_0123456789ab");
    assert.equal(E.buildJobEvent(7, j, 3, "progressed", { draft_id: "act_0123456789ab" }).draft_id, undefined, "chỉ sự kiện chờ duyệt mang mã nháp");
    assert.equal(E.buildJobEvent(7, j, 2, "approval_requested", { draft_id: "act_<script>" }).draft_id, undefined, "mã rác bị bỏ");
    assert.equal(E.buildJobEvent(7, j, 2, "approval_requested").draft_id, undefined);
  });
});
