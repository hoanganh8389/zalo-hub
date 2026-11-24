import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-24 09:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-1…W6-5 — the owner case 2026-10-23 22:31–22:56 (account 100006): a job left in waiting_approval with NO open question
// was "việc đang làm" for the inbox, so the answer to the chat's question and "Ok triển đi" became notes no step would read. Real job ledger (SQLite), fake roads.

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let I: typeof import("./quest-inbox.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef03";
const T = 4467;
const ACC = "100006";
let thread = 5183920012400;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  I = await import("./quest-inbox.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => {
  I.resetQuestInbox();
  await ctx.close();
});

const PLAN = {
  goal: "Đọc ảnh danh sách ghi tay và tổng hợp thành một file Excel",
  steps: [
    { id: "doc_anh", do: "Đọc nội dung các ảnh danh sách ghi tay", executor: "research.paper.search", out: "danh_sach" },
    { id: "tao_excel", do: "Tạo file Excel từ danh sách đã đọc", executor: "document.write.create", in: ["danh_sach"], out: "file", depends_on: ["doc_anh"] },
  ],
  assemble: { do: "Gửi file vào chat", deliver: "file" },
};

const deps: import("./quest-runner.js").QuestDeps = {
  runStep: async () => ({ ok: true, text: "ok", toolsOk: [], toolsFailed: [], toolOutputs: [], files: [], usage: { tokens_in: 1, tokens_out: 1, ms: 1 } }),
  review: async () => {
    throw new Error("no review in this test");
  },
  contentOf: async () => ({ text: "" }),
  send: async () => true,
  sendLink: async () => true,
  journalOfOutputs: async () => ({}),
  journalRecord: async () => 1,
  findDraft: async () => null,
  getDraft: async () => null,
  recentDocs: () => [],
  deliver: async () => true,
  sleep: async () => {},
  now: () => Date.now(),
};

async function startJob(): Promise<{ jobId: string; threadId: string }> {
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  const ack = await St.startQuest({
    tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-live:${threadId}`, text: "đọc ảnh danh sách rồi làm file excel", recent: [], tasks: [], requester: "Hoàng Anh",
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps, autoRun: false,
  });
  assert.ok(ack);
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  return { jobId: row!.job_id, threadId };
}
const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
const notesOf = async (jobId: string): Promise<number> => {
  const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]);
  const n = (JSON.parse(raw!.contract_json) as { inputs?: { notes?: unknown[] } }).inputs?.notes;
  return Array.isArray(n) ? n.length : 0;
};

describe("PHASE-0.130 W6 — a job is 'đang làm' only when it is live", () => {
  it("jobLiveness (pure): lease · recent · open question · paused ⇒ live; waiting without a question · no permission · idle ⇒ stale", () => {
    const now = Date.parse("2026-10-23T15:33:20Z");
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    const lease = new Date(now + 60_000).toISOString();
    assert.deepEqual(I.jobLiveness({ status: "running", updated_at: at(90), lease_until: lease }, now), { live: true, why: "running", idle_min: 90 });
    assert.equal(I.jobLiveness({ status: "queued", updated_at: at(2) }, now).why, "recent");
    assert.equal(I.jobLiveness({ status: "retryable_failed", updated_at: at(10) }, now).live, true);
    assert.deepEqual(I.jobLiveness({ status: "waiting_approval", updated_at: at(1) }, now, { openGate: true }), { live: true, why: "asks_owner", idle_min: 1 });
    assert.equal(I.jobLiveness({ status: "running", updated_at: at(300) }, now, { paused: true }).why, "paused");
    // the 2026-10-23 case: waiting_approval since 14:55Z, no open question, the owner writes at 15:33Z
    assert.deepEqual(I.jobLiveness({ status: "waiting_approval", updated_at: "2026-10-23T14:55:33.884Z", lease_until: null }, now), { live: false, why: "waits_owner", idle_min: 37 });
    assert.equal(I.jobLiveness({ status: "blocked_permission", updated_at: at(1) }, now).why, "no_permission");
    assert.equal(I.jobLiveness({ status: "running", updated_at: at(31), lease_until: at(29) }, now).why, "idle", "a dead lease and no activity for 31 min");
    assert.equal(I.jobLiveness({ status: "running", updated_at: at(31) }, now, { liveMin: 60 }).live, true);
  });

  it("owner 2026-10-24: both knobs default to 20 min and live ≤ close is checked when tuning changes", async () => {
    assert.deepEqual([I.questLiveMin(), I.questStaleCloseMin(), I.questLiveMin(ACC), I.questStaleCloseMin(ACC)], [20, 20, 20, 20]);
    const { validateTuning } = await import("../config/runtime-tuning-settings.js");
    assert.equal(validateTuning({ QUEST_LIVE_MIN: 60, QUEST_STALE_CLOSE_MIN: 20 }).length, 1);
    assert.match(validateTuning({ QUEST_LIVE_MIN: 60, QUEST_STALE_CLOSE_MIN: 20 })[0]!, /phải ≤ "Đóng việc treo sau"/);
    assert.deepEqual(validateTuning({ QUEST_LIVE_MIN: 15, QUEST_STALE_CLOSE_MIN: 120 }), []);
  });

  it("W6-14 goalsRelated: a marketing plan is NOT the continuation of yesterday's file-summary job; a related request or 'làm tiếp' is", () => {
    const req = "hãy xây dựng cho tôi một kế hoạch marketing online để chạy quảng cáo có lãi cho lớp tiếng trung, học hỏi từ 20 đối thủ, kết quả là 1 file excell";
    assert.equal(I.goalsRelated(req, "Đọc và tóm tắt file mới tải lên thành một file Excel theo skill đã duyệt"), false);
    assert.equal(I.goalsRelated("tìm thêm đối thủ máy khoan của Bosch cho file Excel", "Tìm các thương hiệu cạnh tranh với Bosch trong ngành hàng máy khoan"), true);
    assert.equal(I.goalsRelated("làm tiếp việc đó cho anh", "Tổng hợp nghiên cứu dinh dưỡng gan"), true);
  });

  it("W6-5 'Ok triển đi' / 'làm đi' are go words while a job runs (status line, never a note)", () => {
    for (const t of ["Ok triển đi", "triển đi", "làm đi", "OK làm luôn", "chốt"]) assert.equal(I.classifyRunningText(t), "ack", t);
    assert.equal(I.classifyRunningText("Học sinh, lớp học zoom, chi phía giáo viên là 60k/h"), "maybe");
  });

  it("the 22:33 case: a waiting job with no question is found but NOT live — no note is stored, the status line says it is stopped", async () => {
    const { jobId, threadId } = await startJob();
    await Db.getDb().run("UPDATE assistant_jobs SET status = 'waiting_approval', updated_at = ?, lease_until = NULL WHERE job_id = ?", [ago(37), jobId]);
    const act = await I.findActiveQuestJob(T, ACC, threadId);
    assert.equal(act?.jobId, jobId);
    assert.deepEqual([act?.live, act?.why, act?.status], [false, "waits_owner", "waiting_approval"]);
    assert.ok((act?.idleMin ?? 0) >= 36);
    assert.equal(await I.noteForRunningJob(T, jobId, "Học sinh, lớp học zoom, chi phía giáo viên là 60k/h", deps), null);
    assert.equal(await notesOf(jobId), 0, "the answer is not swallowed as a note");
    const line = await I.questStatusLine(T, jobId);
    assert.match(line, /^⏸ Việc «Đọc ảnh danh sách ghi tay/);
    assert.match(line, /chờ anh duyệt/);
    assert.doesNotMatch(line, /đang làm bước/);
  });

  it("W6-3 a LIVE job takes the note and the reply names the job and the step it goes to", async () => {
    const { jobId, threadId } = await startJob();
    const act = await I.findActiveQuestJob(T, ACC, threadId);
    assert.deepEqual([act?.live, act?.why], [true, "recent"]);
    const ack = await I.noteForRunningJob(T, jobId, "thêm cột số điện thoại", deps);
    assert.match(ack ?? "", /^📝 Dạ em ghi ý này cho việc «Đọc ảnh danh sách ghi tay và tổng hợp thành một file Excel» — áp vào bước 1\/2 \(Đọc nội dung các ảnh/);
    assert.equal(await notesOf(jobId), 1);
  });

  it("W6-2 a stale job is closed partial (steps skipped, no message); a live one never is", async () => {
    const { jobId, threadId } = await startJob();
    const live = await I.findActiveQuestJob(T, ACC, threadId);
    assert.equal(await I.closeStaleJob(live!, "stale_closed"), false);
    await Db.getDb().run("UPDATE assistant_jobs SET status = 'waiting_approval', updated_at = ?, lease_until = NULL WHERE job_id = ?", [ago(7 * 60), jobId]);
    const stale = await I.findActiveQuestJob(T, ACC, threadId);
    assert.ok((stale?.idleMin ?? 0) >= I.questStaleCloseMin(ACC));
    assert.equal(await I.closeStaleJob(stale!, "stale_closed"), true);
    const row = await Db.getDb().get<{ status: string; failure_code: string }>("SELECT status, failure_code FROM assistant_jobs WHERE job_id = ?", [jobId]);
    assert.deepEqual([row?.status, row?.failure_code], ["completed_partial", "stale_closed"]);
    const steps = await Db.getDb().all<{ status: string }>("SELECT status FROM assistant_job_steps WHERE job_id = ?", [jobId]);
    assert.ok(steps.length > 0 && steps.every((s) => s.status === "skipped"));
    assert.equal(await I.findActiveQuestJob(T, ACC, threadId), null, "the chat has no open job any more");
  });

  it("closeStaleQuestJob: a queued job (cannot end partial) is cancelled; an unknown job ⇒ false", async () => {
    const { jobId } = await startJob();
    const st = await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]);
    assert.equal(st?.status, "queued");
    assert.equal(await R.closeStaleQuestJob(T, jobId, "stale_closed"), true);
    assert.equal((await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]))?.status, "cancelled");
    assert.equal(await R.closeStaleQuestJob(T, "job_nope", "stale_closed"), false);
  });
});
