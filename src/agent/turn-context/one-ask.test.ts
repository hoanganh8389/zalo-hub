/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3) — the open "start" confirm card rides on <Job ask_*>, an expired card
// (cancelled · confirm_expired) rides in <ExpiredAsks> inside the revive window, "chạy lại" routes to revive (no planner), and a status question says the job never ran.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir = "";
let jobs: typeof import("./jobs.js");
let xml: typeof import("./xml.js");
let val: typeof import("./validate.js");
let route: typeof import("./route.js");
let database: typeof import("../../conversation/database.js");

const OWNER = "a".repeat(64);
const contract = (accountId: string, goal: string): string =>
  JSON.stringify({ contract: "job-contract@1.1.0", job_id: "x", origin: { surface: "zalo_1_1", account_id: accountId, turn_id: "t" }, owner_user_ref: OWNER, inputs: { thread_id: "111", plan: { goal, steps: [] } }, skill: { id: "plan:x", version: 1, hash: "h" } });

async function addJob(id: string, status: string, accountId: string, goal: string, updatedAt: string, failure = "", finishedAt: string | null = null): Promise<void> {
  await database.getDb().run(
    "INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, failure_code, event_seq, created_at, updated_at, finished_at) VALUES (?, 7, ?, ?, 'plan:x', 1, 'h', ?, ?, ?, 0, ?, ?, ?)",
    [id, OWNER, `${id}-idem`.padEnd(64, "0"), contract(accountId, goal), status, failure, updatedAt, updatedAt, finishedAt],
  );
}

before(async () => {
  dataDir = setupTestEnv();
  database = await import("../../conversation/database.js");
  jobs = await import("./jobs.js");
  xml = await import("./xml.js");
  val = await import("./validate.js");
  route = await import("./route.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  await database.getDb().exec("DELETE FROM assistant_job_steps; DELETE FROM assistant_jobs;");
});

describe("open confirm card and expired cards in the Job Ledger read", () => {
  it("a waiting job carries ask_id / ask_kind / ask_expires_at of its open start gate", async () => {
    const now = new Date("2026-10-24T09:05:00.000Z");
    await addJob("job_w", "waiting_approval", "100001", "Kế hoạch marketing", "2026-10-24T09:00:00.000Z");
    await database.getDb().run(
      "INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at, output_json) VALUES ('job_w', 's1', 0, 'x', 'none', 'waiting_approval', 0, '[]', '2026-10-24T09:00:00Z', ?)",
      [JSON.stringify({ output: {}, reviews: [], gate: { ask_id: "ask_start1", kind: "start", expires_at: "2026-10-24T09:15:00.000Z", resolved: null } })],
    );
    const r = await jobs.listActiveJobs({ tenantId: 7, userRef: OWNER, accountId: "100001", limit: 10, now });
    assert.deepEqual([r.jobs[0]!.ask_id, r.jobs[0]!.ask_kind, r.jobs[0]!.ask_expires_at, r.jobs[0]!.live], ["ask_start1", "start", "2026-10-24T09:15:00.000Z", true]);
  });

  it("expired cards of THIS number inside the window only, newest first; other failures and old ones never", async () => {
    const now = new Date("2026-10-24T12:00:00.000Z");
    await addJob("job_e1", "cancelled", "100001", "Báo cáo đối thủ", "2026-10-24T09:20:00.000Z", "confirm_expired", "2026-10-24T09:20:00.000Z");
    await addJob("job_e2", "cancelled", "100001", "Kế hoạch tuần", "2026-10-24T10:20:00.000Z", "confirm_expired", "2026-10-24T10:20:00.000Z");
    await addJob("job_old", "cancelled", "100001", "Cũ", "2026-10-22T09:00:00.000Z", "confirm_expired", "2026-10-22T09:00:00.000Z");
    await addJob("job_other", "cancelled", "100001", "Huỷ tay", "2026-10-24T11:00:00.000Z", "owner_cancel", "2026-10-24T11:00:00.000Z");
    await addJob("job_num2", "cancelled", "100002", "Số khác", "2026-10-24T11:00:00.000Z", "confirm_expired", "2026-10-24T11:00:00.000Z");
    const r = await jobs.listActiveJobs({ tenantId: 7, userRef: OWNER, accountId: "100001", limit: 10, now, reviveWindowH: 24 });
    assert.deepEqual(r.expired?.map((e) => e.id), ["job_e2", "job_e1"]);
    assert.equal(r.expired?.[0]?.title, "Kế hoạch tuần");
    assert.deepEqual((await jobs.listExpiredAsks({ tenantId: 7, userRef: OWNER, accountId: "100001", now, reviveWindowH: 1 })).map((e) => e.id), []);
  });
});

describe("XML and route", () => {
  const expired = [{ id: "job_e2", journal_ref: "JB-41", title: "Kế hoạch tuần", expired_at: "2026-10-24T10:20:00.000Z", revivable: true }];
  it("<ExpiredAsks> renders after ActiveJobs and the document still validates", () => {
    const block = xml.renderJobs({ complete: true, has_more: false, last_checked_at: "x", limit: 10, source_status: "ok", jobs: [], expired, revive_window_h: 24 });
    assert.match(block, /<ExpiredAsks source="cell_job_ledger" count="1" window_h="24">\n<Ask job_id="job_e2" journal_ref="JB-41" title="Kế hoạch tuần" expired_at="2026-10-24T10:20:00.000Z" revivable="true" \/>/);
    const doc = `<TurnContext contract="turn-context@1.0.0" turn_id="t">\n<Identity role="owner" />\n<RecentMessages limit="20" count="0" />\n${block}\n<References count="0" />\n<ContextScope scope="own" />\n</TurnContext>`;
    assert.deepEqual(val.validateTurnContextXml(doc), { valid: true, errors: [] });
  });

  const ctx = (o: Partial<import("./route.js").RouteContext>): import("./route.js").RouteContext => ({ attachments: [], references: [], jobs: [], jobsComplete: true, expiredAsks: expired, ...o });
  it('"chạy lại" / "ok chạy việc đó" with an expired card ⇒ revive the newest, direct, no planner', () => {
    for (const t of ["chạy lại", "ok chạy việc đó đi", "làm lại việc hôm qua", "làm tiếp đi"]) {
      const r = route.turnRoute(ctx({}), null, t);
      assert.deepEqual([r.route, r.direct, r.reviveJobId], ["revive", true, "job_e2"], t);
    }
  });
  it('"làm tiếp" while a LIVE job runs is a status question, not a revive; no expired card ⇒ never revive', () => {
    const live = { id: "job_l", journal_ref: null, status: "running", updated_at: "", title: "", next_action: null, live: true };
    assert.equal(route.turnRoute(ctx({ jobs: [live] }), null, "làm tiếp").route, "status:journal_get");
    assert.notEqual(route.turnRoute(ctx({ expiredAsks: [] }), null, "chạy lại").route, "revive");
    assert.notEqual(route.turnRoute(ctx({}), null, "chạy lại báo cáo tạo file excel mới").route, "revive");
  });
  it("a status question with only an expired card says the job never ran and suggests re-asking", () => {
    const r = route.turnRoute(ctx({}), { kind: "status", confidence: 0.9 }, "việc hôm qua đến đâu rồi");
    assert.equal(r.route, "status:journal_get");
    assert.match(route.statusNoteOf(ctx({})), /DỪNG vì chưa xác nhận trong 15 phút: JB-41 «Kế hoạch tuần».*1 = "chạy lại"/);
  });
});
