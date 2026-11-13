/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:16 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 — the two DB sources on a real (temp) SQLite: listActiveJobs reads the Job Ledger by tenant + owner + open
// status and the contract's origin account (not the thread, S3), has_more, the open owner gate as next_action, the JB- code from the pack; pruneTurnContextDiag removes only
// meta.turn_context of old turns and keeps skill_probe / brain_api (TC-11).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir = "";
let jobs: typeof import("./jobs.js");
let diag: typeof import("./diag.js");
let database: typeof import("../../conversation/database.js");

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const contract = (accountId: string, threadId: string, goal: string): string =>
  JSON.stringify({ contract: "job-contract@1.1.0", job_id: "x", origin: { surface: "zalo_1_1", account_id: accountId, turn_id: "t" }, owner_user_ref: OWNER, inputs: { thread_id: threadId, plan: { goal, steps: [] } }, skill: { id: "plan:x", version: 1, hash: "h" } });

async function addJob(id: string, tenant: number, owner: string, status: string, accountId: string, threadId: string, goal: string, updatedAt: string): Promise<void> {
  await database.getDb().run(
    "INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at) VALUES (?, ?, ?, ?, 'plan:x', 1, 'h', ?, ?, 0, ?, ?)",
    [id, tenant, owner, `${id}-idem`.padEnd(64, "0"), contract(accountId, threadId, goal), status, updatedAt, updatedAt],
  );
}

before(async () => {
  dataDir = setupTestEnv();
  database = await import("../../conversation/database.js");
  jobs = await import("./jobs.js");
  diag = await import("./diag.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  await database.getDb().exec("DELETE FROM assistant_job_steps; DELETE FROM assistant_jobs; DELETE FROM agent_turns;");
});

describe("listActiveJobs (S132-B4, TC-7)", () => {
  it("open jobs of THIS principal on THIS number, any thread, newest update first; other tenant / owner / number / closed jobs never", async () => {
    await addJob("job_a", 7, OWNER, "running", "100001", "111", "Báo cáo tuần", "2026-10-22T10:00:00.000Z");
    await addJob("job_b", 7, OWNER, "waiting_approval", "100001", "222", "Theo dõi hạn thanh toán", "2026-10-23T10:00:00.000Z");
    await addJob("job_c", 7, OWNER, "running", "100002", "111", "Số khác", "2026-10-23T11:00:00.000Z");
    await addJob("job_d", 8, OWNER, "running", "100001", "111", "Tenant khác", "2026-10-23T11:00:00.000Z");
    await addJob("job_e", 7, OTHER, "running", "100001", "111", "Người khác", "2026-10-23T11:00:00.000Z");
    await addJob("job_f", 7, OWNER, "completed", "100001", "111", "Đã xong", "2026-10-23T12:00:00.000Z");
    await database.getDb().run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at, output_json) VALUES ('job_b', 's1', 0, 'x', 'none', 'completed_verified', 1, '[]', '2026-10-23T10:00:00Z', NULL)");
    await database.getDb().run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at, output_json) VALUES ('job_b', 's2', 1, 'x', 'none', 'waiting_approval', 1, '[]', '2026-10-23T10:00:00Z', ?)", [JSON.stringify({ output: {}, reviews: [], gate: { ask_id: "ask_9", resolved: null } })]);
    await database.getDb().run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at, output_json) VALUES ('job_a', 's1', 0, 'x', 'none', 'running', 1, '[]', '2026-10-22T10:00:00Z', NULL)");
    const r = await jobs.listActiveJobs({ tenantId: 7, userRef: OWNER, accountId: "100001", limit: 10, packJobs: [{ ref: "JB-31", goal: "theo dõi hạn  thanh toán" }] });
    assert.equal(r.complete, true);
    assert.deepEqual(r.jobs.map((j) => j.id), ["job_b", "job_a"]);
    assert.deepEqual([r.jobs[0]!.journal_ref, r.jobs[0]!.next_action, r.jobs[0]!.title], ["JB-31", "awaiting_owner:ask_9", "Theo dõi hạn thanh toán"]);
    assert.deepEqual([r.jobs[1]!.journal_ref, r.jobs[1]!.next_action], [null, "s1:running"]);
    assert.match(r.jobs[0]!.thread_ref ?? "", /^th-[0-9a-f]{8}$/);
    assert.equal(r.hasMore, false);
  });

  // [2026-10-24 09:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B4b — the ONE liveness rule (quest-inbox jobLiveness): open status alone is not "đang làm"
  it("marks a stale job live=false with the reason (waiting with no open question, idle), keeps a job that asks the owner live", async () => {
    const now = new Date("2026-10-23T15:00:00.000Z");
    await addJob("job_stale", 7, OWNER, "waiting_approval", "100001", "111", "Không còn câu hỏi", "2026-10-23T14:00:00.000Z");
    await addJob("job_ask", 7, OWNER, "waiting_approval", "100001", "111", "Đang hỏi chủ", "2026-10-23T14:00:00.000Z");
    await addJob("job_idle", 7, OWNER, "running", "100001", "111", "Chạy rồi đứng", "2026-10-23T13:00:00.000Z");
    await addJob("job_fresh", 7, OWNER, "queued", "100001", "111", "Vừa xếp", "2026-10-23T14:55:00.000Z");
    await database.getDb().run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at, output_json) VALUES ('job_ask', 's1', 0, 'x', 'none', 'waiting_approval', 1, '[]', '2026-10-23T14:00:00Z', ?)", [JSON.stringify({ output: {}, reviews: [], gate: { ask_id: "ask_1", resolved: null } })]);
    const r = await jobs.listActiveJobs({ tenantId: 7, userRef: OWNER, accountId: "100001", limit: 10, now });
    const by = Object.fromEntries(r.jobs.map((j) => [j.id, j]));
    assert.deepEqual([by.job_stale!.live, by.job_stale!.stale_why, by.job_stale!.idle_min], [false, "waits_owner", 60]);
    assert.deepEqual([by.job_ask!.live, by.job_ask!.stale_why], [true, undefined]);
    assert.deepEqual([by.job_idle!.live, by.job_idle!.stale_why], [false, "idle"]);
    assert.equal(by.job_fresh!.live, true);
  });

  it("has_more when there are more than the limit", async () => {
    for (let i = 0; i < 4; i++) await addJob(`job_${i}`, 7, OWNER, "queued", "100001", "111", `Việc ${i}`, `2026-10-2${i}T10:00:00.000Z`);
    const r = await jobs.listActiveJobs({ tenantId: 7, userRef: OWNER, accountId: "100001", limit: 3 });
    assert.deepEqual([r.jobs.length, r.hasMore], [3, true]);
  });

  it("no principal / tenant 0 ⇒ empty and complete (nothing to read), never a query", async () => {
    assert.deepEqual((await jobs.listActiveJobs({ tenantId: 0, userRef: OWNER, accountId: "100001", limit: 3 })).jobs, []);
    assert.equal((await jobs.listActiveJobs({ tenantId: 7, userRef: "", accountId: "100001", limit: 3 })).complete, true);
  });
});

describe("pruneTurnContextDiag (S132-B7, TC-11)", () => {
  it("drops meta.turn_context of turns older than the retention, keeps the rest of the meta and the new turns", async () => {
    const db = database.getDb();
    const old = new Date(Date.now() - 30 * 3_600_000).toISOString();
    const fresh = new Date().toISOString();
    const meta = JSON.stringify({ skill_probe: { catalog: 1 }, brain_api: [{ fn: "find" }], turn_context: { contract: "turn-context@1.0.0", refs: ["TL-1"] } });
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, '100001', '1', 'message', ?, ?)", [old, meta]);
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, '100001', '1', 'message', ?, ?)", [fresh, meta]);
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, '100001', '1', 'message', ?, ?)", [old, '{"turn_context": broken']);
    assert.equal(await diag.pruneTurnContextDiag(24), 1);
    const rows = await db.all<{ meta: string }>("SELECT meta FROM agent_turns ORDER BY id");
    assert.deepEqual(JSON.parse(rows[0]!.meta), { skill_probe: { catalog: 1 }, brain_api: [{ fn: "find" }] });
    assert.ok(JSON.parse(rows[1]!.meta).turn_context, "a fresh turn keeps its diagnostic");
    assert.equal(rows[2]!.meta, '{"turn_context": broken', "a meta that is not JSON is never wiped");
  });

  it("diagForMeta keeps codes and counts only", () => {
    const d = diag.diagForMeta({ contract: "turn-context@1.0.0", turn_id: "t", built_at: "x", message_count: 2, truncated: false, job_count: 0, jobs_complete: true, ref_count: 2, refs: ["TL-7215@v2", "hợp đồng của anh"], source_checks: [{ source: "history", status: "unavailable", ms: 3, detail: "đọc lỗi <script>" }], token_estimate: 10, build_ms: 4, policy_version: "1", route: null, valid: true });
    assert.deepEqual(d.refs, ["TL-7215@v2"]);
    assert.ok(!/[<>đ]/.test(d.source_checks[0]!.detail ?? ""));
  });
});
