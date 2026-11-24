// [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 (doc 70 §3.1d) — sổ việc MPR deep research trên cell
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

describe("deep-job-store", () => {
  let dir = "";
  let m: typeof import("./deep-job-store.js");
  before(async () => {
    dir = setupTestEnv();
    m = await import("./deep-job-store.js");
  });
  after(async () => {
    await (await import("../conversation/database.js")).closeDatabase();
    cleanupTestEnv(dir);
  });

  const base = { tenantId: 7, accountId: "100001", userHash: "a".repeat(64), vertical: "nutri", via: "mcp" };

  it("ghi lúc xếp (câu hỏi cắt 120, ≤ 5 sổ), ghi lại cùng mã không nhân đôi", async () => {
    await m.recordDeepJobQueued({ ...base, jobId: "da_aaaaaaaaaaaaaaaaaaaaaaaa", question: "x ".repeat(200), notebookIds: [1, 2, 3, 4, 5, 6], routeRule: "R1" }, "2026-10-11T22:05:00.000Z");
    await m.recordDeepJobQueued({ ...base, jobId: "da_aaaaaaaaaaaaaaaaaaaaaaaa", question: "khác", via: "outbox" });
    const j = await m.getDeepJob("da_aaaaaaaaaaaaaaaaaaaaaaaa");
    assert.ok(j);
    assert.equal(j!.question.length <= 120, true);
    assert.deepEqual(j!.notebookIds, [1, 2, 3, 4, 5]);
    assert.equal(j!.via, "mcp");
    assert.equal(j!.status, "queued");
    assert.equal(j!.routeRule, "R1");
  });

  it("kết quả về ⇒ done + số đếm + thời gian; không lưu câu trả lời", async () => {
    const before = await m.finishDeepJob("da_aaaaaaaaaaaaaaaaaaaaaaaa", { ok: true, citations: 4, answerChars: 1800 }, "2026-10-11T22:09:00.000Z");
    assert.equal(before?.status, "queued");
    const j = (await m.getDeepJob("da_aaaaaaaaaaaaaaaaaaaaaaaa"))!;
    assert.deepEqual([j.status, j.citations, j.answerChars, j.durationS], ["done", 4, 1800, 240]);
    assert.equal(await m.finishDeepJob("da_unknownunknownunknown00", { ok: true, citations: 0, answerChars: 1 }), null, "việc cell chưa thấy ⇒ null, vẫn gửi như cũ");
  });

  it("«dừng»: huỷ việc mới nhất đang chờ của đúng người; kết quả về sau vẫn là cancelled", async () => {
    await m.recordDeepJobQueued({ ...base, jobId: "da_bbbbbbbbbbbbbbbbbbbbbbbb", question: "q1" }, "2026-10-11T23:00:00.000Z");
    await m.recordDeepJobQueued({ ...base, userHash: "b".repeat(64), jobId: "da_cccccccccccccccccccccccc", question: "q2" }, "2026-10-11T23:01:00.000Z");
    const c = await m.cancelLatestDeepJob(7, "100001", "a".repeat(64));
    assert.equal(c?.jobId, "da_bbbbbbbbbbbbbbbbbbbbbbbb");
    const before = await m.finishDeepJob("da_bbbbbbbbbbbbbbbbbbbbbbbb", { ok: true, citations: 1, answerChars: 10 });
    assert.equal(before?.status, "cancelled");
    assert.equal((await m.getDeepJob("da_bbbbbbbbbbbbbbbbbbbbbbbb"))!.status, "cancelled");
    assert.equal((await m.getDeepJob("da_cccccccccccccccccccccccc"))!.status, "queued", "việc của người khác không bị huỷ");
    assert.equal(await m.cancelLatestDeepJob(7, "100001", "a".repeat(64)), null);
  });

  it("thẻ dashboard: quá 15 phút ⇒ có thể đã mất; đếm 24 giờ", async () => {
    const now = Date.parse("2026-10-11T23:20:00.000Z");
    const jobs = await m.listDeepJobs({ tenantId: 7 });
    assert.equal(jobs.length, 3);
    const late = m.deepJobView(jobs.find((j) => j.jobId === "da_cccccccccccccccccccccccc")!, now);
    assert.equal(late.overdue, true);
    const s = m.summarizeDeepJobs(jobs, now);
    assert.deepEqual([s.done, s.cancelled, s.queued, s.overdue], [1, 1, 1, 1]);
  });

  it("nhịp tim: mốc 90 s / 300 s, câu nói mảng + số sổ + cách huỷ", () => {
    assert.deepEqual([m.deepHeartbeatDue(60), m.deepHeartbeatDue(100), m.deepHeartbeatDue(400)], [0, 1, 2]);
    const t = m.deepHeartbeatText({ vertical: "nutri", notebookIds: [1, 2] }, 320);
    assert.match(t, /MPR deep research · dinh dưỡng» trên 2 sổ — khoảng 5 phút/);
    assert.match(t, /dừng phân tích/);
  });
});
