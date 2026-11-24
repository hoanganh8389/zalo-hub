import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-24 09:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-1…W6-5 — the owner case 2026-10-23 22:31–22:56 (account 100006): a job left in waiting_approval with NO open question
// was "việc đang làm" for the inbox, so the answer to the chat's question and "Ok triển đi" became notes no step would read. Real job ledger (SQLite), fake roads.

let ctx: WpTestContext;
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


// [2026-10-24 10:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-2 sweep — real job ledger: a 7-day blocked_permission job is closed, a live one is not, and the closed one never comes back
describe("quest stale sweep — real ledger", () => {
  it("closes the old blocked job (completed_partial, stale_swept), leaves a live job, and a closed job is neither active nor continuable", async () => {
    const old = await startJob();
    await Db.getDb().run("UPDATE assistant_jobs SET status = ?, updated_at = ? WHERE job_id = ?", ["blocked_permission", ago(60 * 24 * 7), old.jobId]);
    const live = await startJob();
    const { sweepStaleQuestJobs } = await import("./quest-stale-sweep.js");
    const n = await sweepStaleQuestJobs(Date.now(), 24, 50);
    assert.ok(n >= 1);
    const st = async (id: string) => (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [id]))!.status;
    assert.equal(await st(old.jobId), "completed_partial");
    assert.notEqual(await st(live.jobId), "completed_partial", "a live job is never touched");
    assert.equal(await I.findActiveQuestJob(T, ACC, old.threadId), null, "no longer an open job of the chat");
    assert.equal(await I.findContinuable(T, ACC, old.threadId, Date.now()), null, "tiếp tục does not reopen it");
  });
});
