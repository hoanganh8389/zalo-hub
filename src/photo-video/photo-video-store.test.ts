// [2026-10-14 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — sổ việc video từ ảnh: L1 ghi trước, một việc sống mỗi account, mốc việc trước, đến hạn, prune
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./photo-video-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./photo-video-store.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const input = (account = "100001") => ({
  tenantId: 7,
  accountId: account,
  userHash: "h".repeat(64),
  traceId: "01TRACE",
  images: [{ relPath: "media/100001/u1/1-0.jpg", width: 1000, height: 1500 }, { relPath: "media/100001/u1/2-0.jpg", width: 900, height: 1200 }],
  script: "Câu một. Câu hai.",
  subject: "Bộ sưu tập",
  params: { clipDuration: 6, voice: "female" as const, aspect: "9:16" as const, skippedNote: "" },
});

describe("photo-video-store (S110-B3)", () => {
  it("tạo việc queued (L1), đọc lại đủ trường, ảnh giữ thứ tự", async () => {
    const job = await store.createPhotoVideoJob(input());
    assert.match(job.jobId, /^pv_/);
    assert.equal(job.status, "queued");
    assert.equal(job.tenantId, 7);
    assert.deepEqual(job.images.map((i) => i.relPath), ["media/100001/u1/1-0.jpg", "media/100001/u1/2-0.jpg"]);
    assert.equal(job.params.clipDuration, 6);
    assert.equal(job.script, "Câu một. Câu hai.");
    assert.deepEqual(job.mpFiles, []);
    assert.equal(job.startedAt, null);
  });

  it("một việc sống mỗi account; việc đã done/failed thì không còn tính", async () => {
    const a = await store.createPhotoVideoJob(input("100002"));
    assert.equal((await store.activePhotoVideoJobOf(7, "100002"))?.jobId, a.jobId);
    assert.equal(await store.activePhotoVideoJobOf(7, "100999"), null);
    await store.updatePhotoVideoJob(a.jobId, { status: "failed", failedStage: "render", lastError: "x".repeat(400) });
    assert.equal(await store.activePhotoVideoJobOf(7, "100002"), null);
    const failed = await store.getPhotoVideoJob(a.jobId);
    assert.equal(failed?.status, "failed");
    assert.equal(failed?.lastError.length, 255, "lỗi bị cắt ở 255 ký tự");
  });

  it("lastPhotoVideoJobMs = lúc tạo việc gần nhất, kể cả việc đã hỏng (ảnh đã dùng không dùng lại)", async () => {
    const before0 = await store.lastPhotoVideoJobMs(7, "100003");
    assert.equal(before0, 0);
    const at = "2026-10-14T10:00:00.000Z";
    await store.createPhotoVideoJob(input("100003"), at);
    assert.equal(await store.lastPhotoVideoJobMs(7, "100003"), Date.parse(at));
  });

  it("patch ghi mảng JSON, bỏ qua undefined, đổi trạng thái", async () => {
    const job = await store.createPhotoVideoJob(input("100004"));
    await store.updatePhotoVideoJob(job.jobId, { status: "uploaded", mpFiles: ["a.jpg", "b.jpg"], attempts: 1, warnings: ["w1"], mpTaskId: undefined });
    const g = await store.getPhotoVideoJob(job.jobId);
    assert.equal(g?.status, "uploaded");
    assert.deepEqual(g?.mpFiles, ["a.jpg", "b.jpg"]);
    assert.deepEqual(g?.warnings, ["w1"]);
    assert.equal(g?.mpTaskId, "");
    assert.equal(g?.attempts, 1);
  });

  it("nextRunnable: đến hạn mới chạy, cũ nhất trước, bỏ việc đã kết thúc", async () => {
    // dọn MỌI việc còn sống của các test trước để phép so sánh sạch
    for (let j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z"); j; j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z")) {
      await store.updatePhotoVideoJob(j.jobId, { status: "failed" });
    }
    const first = await store.createPhotoVideoJob(input("100005"), "2026-10-14T10:00:00.000Z");
    const second = await store.createPhotoVideoJob(input("100006"), "2026-10-14T10:00:05.000Z");
    assert.equal((await store.nextRunnablePhotoVideoJob("2026-10-14T11:00:00.000Z"))?.jobId, first.jobId);
    await store.updatePhotoVideoJob(first.jobId, { nextRunAt: "2026-10-14T12:00:00.000Z" });
    assert.equal((await store.nextRunnablePhotoVideoJob("2026-10-14T11:00:00.000Z"))?.jobId, second.jobId, "việc chưa đến hạn bị bỏ qua");
    assert.equal((await store.nextRunnablePhotoVideoJob("2026-10-14T12:30:00.000Z"))?.jobId, first.jobId, "đến hạn thì chạy lại, cũ nhất trước");
  });

  it("wake đặt lại next_run_at; prune chỉ xoá việc đã kết thúc và cũ", async () => {
    const woke = await store.wakePhotoVideoJobsAfterRestart();
    assert.ok(woke >= 2);
    const old = await store.createPhotoVideoJob(input("100007"), "2020-01-01T00:00:00.000Z");
    await store.updatePhotoVideoJob(old.jobId, { status: "done" }, "2020-01-01T00:00:00.000Z");
    const keep = await store.createPhotoVideoJob(input("100008"));
    await store.updatePhotoVideoJob(keep.jobId, { status: "done" });
    assert.equal(await store.pruneOldPhotoVideoJobs(14), 1);
    assert.equal(await store.getPhotoVideoJob(old.jobId), null);
    assert.ok(await store.getPhotoVideoJob(keep.jobId), "việc mới vừa xong giữ lại");
  });
});
