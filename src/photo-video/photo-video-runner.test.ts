// [2026-10-14 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B6 — máy trạng thái việc video từ ảnh: đường vui, thử lại, 404 dựng lại một lần, quá cỡ ⇒ link, một việc dựng mỗi lần
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { MoneyPrinterClient, MoneyPrinterTask } from "../video/moneyprinter-client.js";

let dataDir: string;
let store: typeof import("./photo-video-store.js");
let runner: typeof import("./photo-video-runner.js");
let mpc: typeof import("../video/moneyprinter-client.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./photo-video-store.js");
  runner = await import("./photo-video-runner.js");
  mpc = await import("../video/moneyprinter-client.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const T0 = Date.parse("2026-10-14T10:00:00.000Z");
let acct = 0;

type Fake = {
  uploads: string[];
  created: Record<string, unknown>[];
  deleted: string[];
  texts: string[];
  files: { path: string; caption: string }[];
  metered: string[];
  removed: string[];
  syncs: number;
};

function mkClient(over: Partial<MoneyPrinterClient> = {}, f?: Fake): MoneyPrinterClient {
  let n = 0;
  return {
    ping: async () => true,
    uploadMaterial: async (p) => { f?.uploads.push(p); return `f${++n}.jpg`; },
    createTask: async (b) => { f?.created.push(b); return "task-1"; },
    getTask: async (): Promise<MoneyPrinterTask> => ({ taskId: "task-1", state: 1, progress: 100, failedStage: "", error: "", warnings: [], hasVideo: true }),
    download: async () => 5_000_000,
    deleteTask: async (id) => { f?.deleted.push(id); },
    ...over,
  };
}

function mkDeps(client: MoneyPrinterClient, f: Fake, o: { now?: () => number; cfg?: Partial<import("./photo-video-runner.js").PhotoVideoRunnerConfig>; sync?: import("./photo-video-runner.js").PhotoVideoDeps["sync"]; sendFile?: import("./photo-video-runner.js").PhotoVideoDeps["sendFile"]; siteLink?: import("./photo-video-runner.js").PhotoVideoDeps["siteLink"] } = {}): import("./photo-video-runner.js").PhotoVideoDeps {
  return {
    client,
    now: o.now ?? (() => T0 + 60_000),
    cfg: { ...runner.DEFAULT_RUNNER_CONFIG, ...(o.cfg ?? {}) },
    resolveImage: (rel) => (rel.startsWith("media/") ? `/data/${rel}` : null),
    tmpPath: (id) => `/data/tmp/${id}.mp4`,
    rmFile: async (p) => { f.removed.push(p); },
    sync: o.sync ?? (async () => { f.syncs++; return { ok: true, mediaId: "cm_0123456789abcdef01234567", bytes: 5_000_000 }; }),
    siteLink: o.siteLink ?? (async (_j, id) => `https://shop.example.vn/wp-json/bizcity-twin/v1/outputs/${id}/go`),
    sendFile: o.sendFile ?? (async (_j, p, caption) => { f.files.push({ path: p, caption }); }),
    sendText: async (_j, t) => { f.texts.push(t); },
    meter: async (j) => { f.metered.push(j.jobId); },
  };
}

const fresh = (): Fake => ({ uploads: [], created: [], deleted: [], texts: [], files: [], metered: [], removed: [], syncs: 0 });

async function newJob(images = 3, created = "2026-10-14T10:00:00.000Z") {
  acct++;
  return store.createPhotoVideoJob(
    {
      tenantId: 7,
      accountId: `2000${acct}`,
      userHash: "h".repeat(64),
      traceId: "01TRACE",
      images: Array.from({ length: images }, (_, i) => ({ relPath: `media/2000${acct}/u/${i}-0.jpg`, width: 1000, height: 1500 })),
      script: "Câu một. Câu hai. Câu ba.",
      subject: "Bộ sưu tập",
      params: { clipDuration: 6, voice: "female", aspect: "9:16", skippedNote: "" },
    },
    created,
  );
}

async function runUntilDone(jobId: string, deps: import("./photo-video-runner.js").PhotoVideoDeps, max = 12): Promise<import("./photo-video-store.js").PhotoVideoJob> {
  for (let i = 0; i < max; i++) {
    const j = (await store.getPhotoVideoJob(jobId))!;
    if (j.status === "done" || j.status === "failed") return j;
    await runner.stepPhotoVideoJob(j, deps);
  }
  return (await store.getPhotoVideoJob(jobId))!;
}

async function clearAll() {
  for (let j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z"); j; j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z")) {
    await store.updatePhotoVideoJob(j.jobId, { status: "failed" });
  }
}

describe("photo-video-runner (S110-B6)", () => {
  beforeEach(clearAll);

  it("đường vui: queued → … → done; gửi file một lần, đo một lần, dọn task + tệp tạm", async () => {
    const f = fresh();
    const job = await newJob(3);
    const done = await runUntilDone(job.jobId, mkDeps(mkClient({}, f), f));
    assert.equal(done.status, "done");
    assert.equal(done.deliveredVia, "file");
    assert.equal(done.cellMediaId, "cm_0123456789abcdef01234567");
    assert.equal(f.uploads.length, 3, "upload từng ảnh");
    assert.deepEqual(f.uploads.map((p) => p.split("/").pop()), ["0-0.jpg", "1-0.jpg", "2-0.jpg"], "đúng thứ tự gửi");
    assert.equal(f.created.length, 1);
    assert.deepEqual((f.created[0]!.video_materials as { url: string }[]).map((m) => m.url), ["f1.jpg", "f2.jpg", "f3.jpg"]);
    assert.equal(f.created[0]!.video_source, "local");
    assert.equal(f.files.length, 1);
    assert.match(f.files[0]!.caption, /Bộ sưu tập.*3 cảnh.*5 MB.*Đã lưu vào thư viện trên web/);
    assert.equal(f.syncs, 1);
    assert.deepEqual(f.metered, [job.jobId]);
    assert.deepEqual(f.deleted, ["task-1"]);
    assert.ok(f.removed.includes(`/data/tmp/${job.jobId}.mp4`));
    assert.equal(f.texts.length, 0, "không có tin chữ thừa khi gửi file thành công");
  });

  it("máy dựng tắt: thử lại 60 s rồi 180 s, hết 3 lần ⇒ failed + một lời báo 'bận', không trừ lượt", async () => {
    const f = fresh();
    const job = await newJob(3);
    let t = T0 + 60_000;
    const deps = mkDeps(mkClient({ uploadMaterial: async () => { throw new mpc.MoneyPrinterError("unreachable", "x"); } }, f), f, { now: () => t });
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    let j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "queued");
    assert.equal(j.attempts, 1);
    assert.equal(j.nextRunAt, new Date(t + 60_000).toISOString());
    t += 61_000;
    await runner.stepPhotoVideoJob(j, deps);
    j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.attempts, 2);
    assert.equal(j.nextRunAt, new Date(t + 180_000).toISOString());
    t += 181_000;
    await runner.stepPhotoVideoJob(j, deps);
    j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "failed");
    assert.equal(f.texts.length, 1);
    assert.match(f.texts[0]!, /bận hoặc tạm lỗi.*chưa trừ lượt/);
    assert.equal(f.metered.length, 0, "chưa giao ⇒ chưa tính");
  });

  it("queue_full chỉ đợi 60 s, không tính lần thử", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ createTask: async () => { throw new mpc.MoneyPrinterError("queue_full", "429", 429); } }, f), f);
    await store.updatePhotoVideoJob(job.jobId, { status: "uploaded", mpFiles: ["a.jpg", "b.jpg"] });
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "uploaded");
    assert.equal(j.attempts, 0);
    assert.equal(j.nextRunAt, new Date(T0 + 60_000 + 60_000).toISOString());
  });

  it("sai khoá (unauthorized) ⇒ failed 'config' ngay, không thử lại", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ uploadMaterial: async () => { throw new mpc.MoneyPrinterError("unauthorized", "401", 401); } }, f), f);
    const done = await runUntilDone(job.jobId, deps);
    assert.equal(done.status, "failed");
    assert.match(done.lastError, /^config/);
    assert.match(f.texts[0]!, /chưa được cấu hình đầy đủ/);
  });

  it("MoneyPrinter mất task (404): dựng lại MỘT lần; lần hai ⇒ failed 'lost'", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ getTask: async () => null }, f), f);
    const done = await runUntilDone(job.jobId, deps, 20);
    assert.equal(done.status, "failed");
    assert.equal(done.requeues, 1);
    assert.equal(f.created.length, 2, "tạo task hai lần (một lần dựng lại)");
    assert.equal(f.uploads.length, 6, "upload lại ảnh ở lần dựng lại");
    assert.match(f.texts.at(-1)!, /khởi động lại giữa chừng/);
  });

  it("task lỗi ở bước materials ⇒ failed, nói 'ảnh không dùng được', dọn task", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ getTask: async () => ({ taskId: "task-1", state: -1, progress: 20, failedStage: "materials", error: "no valid material", warnings: [], hasVideo: false }) }, f), f);
    const done = await runUntilDone(job.jobId, deps);
    assert.equal(done.status, "failed");
    assert.equal(done.failedStage, "materials");
    assert.match(f.texts[0]!, /không dùng được các ảnh/);
    assert.deepEqual(f.deleted, ["task-1"]);
  });

  it("task xong nhưng đang chạy: chỉ hẹn lại, không đổi trạng thái", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ getTask: async () => ({ taskId: "task-1", state: 4, progress: 40, failedStage: "", error: "", warnings: [], hasVideo: false }) }, f), f);
    await store.updatePhotoVideoJob(job.jobId, { status: "rendering", mpTaskId: "task-1" });
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "rendering");
    assert.equal(j.nextRunAt, new Date(T0 + 60_000 + 5_000).toISOString());
  });

  it("video quá cỡ Zalo ⇒ gửi LINK web (không gửi file); vẫn tính là đã giao", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ download: async () => 60_000_000 }, f), f);
    const done = await runUntilDone(job.jobId, deps);
    assert.equal(done.status, "done");
    assert.equal(done.deliveredVia, "link");
    assert.equal(f.files.length, 0);
    assert.equal(f.texts.length, 1);
    assert.match(f.texts[0]!, /hơi lớn để gửi thẳng qua Zalo[\s\S]*https:\/\/shop\.example\.vn\/wp-json\/bizcity-twin\/v1\/outputs\/cm_0123456789abcdef01234567\/go/);
    assert.deepEqual(f.metered, [job.jobId]);
  });

  it("Zalo từ chối vì cỡ ⇒ rơi sang link; lỗi gửi khác ⇒ thử lại (không gửi link)", async () => {
    const f1 = fresh();
    const j1 = await newJob(3);
    const sizeRefuse = mkDeps(mkClient({}, f1), f1, { sendFile: async () => { throw new Error("File size exceeds server limit"); } });
    const d1 = await runUntilDone(j1.jobId, sizeRefuse);
    assert.equal(d1.deliveredVia, "link");
    assert.equal(f1.texts.length, 1);

    const f2 = fresh();
    const j2 = await newJob(3);
    const network = mkDeps(mkClient({}, f2), f2, { sendFile: async () => { throw new Error("ECONNRESET"); } });
    // chạy tới bước gửi
    for (let i = 0; i < 6; i++) await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(j2.jobId))!, network);
    const stuck = (await store.getPhotoVideoJob(j2.jobId))!;
    assert.equal(stuck.status === "fetched" || stuck.status === "failed", true);
    assert.equal(f2.texts.filter((t) => /Xem\/tải tại/.test(t)).length, 0, "lỗi mạng không bị coi là quá cỡ");
  });

  it("quá cỡ mà không có link (tenant 0 / web tắt): nói thật MỘT lần rồi failed, không báo lỗi lần hai", async () => {
    const f = fresh();
    const job = await newJob(3);
    const deps = mkDeps(mkClient({ download: async () => 60_000_000 }, f), f, { sync: async () => ({ ok: false, reason: "tenant_zero" }) });
    const done = await runUntilDone(job.jobId, deps);
    assert.equal(done.status, "failed");
    assert.equal(done.failedStage, "deliver");
    assert.equal(f.texts.length, 1);
    assert.match(f.texts[0]!, /quá lớn để gửi qua Zalo và em chưa có chỗ lưu/);
    assert.equal(f.metered.length, 0);
  });

  it("chỉ MỘT việc chiếm máy dựng: việc thứ hai chờ 15 s, không upload", async () => {
    const f = fresh();
    const a = await newJob(3);
    await store.updatePhotoVideoJob(a.jobId, { status: "rendering", mpTaskId: "task-x" });
    const b = await newJob(3);
    const deps = mkDeps(mkClient({}, f), f);
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(b.jobId))!, deps);
    const jb = (await store.getPhotoVideoJob(b.jobId))!;
    assert.equal(jb.status, "queued");
    assert.equal(jb.nextRunAt, new Date(T0 + 60_000 + 15_000).toISOString());
    assert.equal(f.uploads.length, 0);
  });

  it("quá trần thời gian cả việc ⇒ failed 'timeout' và dọn", async () => {
    const f = fresh();
    const job = await newJob(3);
    await store.updatePhotoVideoJob(job.jobId, { status: "rendering", mpTaskId: "task-9" });
    const deps = mkDeps(mkClient({}, f), f, { now: () => T0 + 2_401_000 }); // trần 40 phút (2_400_000 ms)
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "failed");
    assert.match(j.lastError, /^timeout/);
    assert.match(f.texts[0]!, /Dựng video lâu hơn dự kiến/);
    assert.deepEqual(f.deleted, ["task-9"]);
  });

  it("MoneyPrinter từ chối gần hết ảnh (bad_request) ⇒ dưới 2 ảnh dùng được ⇒ failed 'cần ít nhất 2 ảnh'", async () => {
    const f = fresh();
    const job = await newJob(3);
    let n = 0;
    const deps = mkDeps(mkClient({ uploadMaterial: async () => { if (++n > 1) throw new mpc.MoneyPrinterError("bad_request", "bad image", 400); return "ok.jpg"; } }, f), f);
    const done = await runUntilDone(job.jobId, deps);
    assert.equal(done.status, "failed");
    assert.match(done.lastError, /^not_enough_images/);
    assert.match(f.texts[0]!, /ít nhất 2 ảnh \(cạnh ngắn từ 100px/);
  });

  it("ảnh ngoài media/ bị bỏ (không upload), ảnh hợp lệ vẫn đi", async () => {
    const f = fresh();
    acct++;
    const job = await store.createPhotoVideoJob({
      tenantId: 7, accountId: `2000${acct}`, userHash: "", traceId: "t",
      images: [{ relPath: "media/a/u/1.jpg", width: 900, height: 900 }, { relPath: "../etc/passwd", width: 900, height: 900 }, { relPath: "media/a/u/2.jpg", width: 900, height: 900 }],
      script: "K.", subject: "S", params: { clipDuration: 5, voice: "female", aspect: "9:16", skippedNote: "" },
    });
    const deps = mkDeps(mkClient({}, f), f);
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const j = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(j.status, "uploaded");
    assert.equal(f.uploads.length, 2);
    assert.ok(j.warnings.includes("anh_2_khong_hop_le"));
  });

  it("photoVideoTick lấy việc đến hạn cũ nhất; không có việc ⇒ false; việc chưa đến hạn bị bỏ qua", async () => {
    const f = fresh();
    const deps = mkDeps(mkClient({}, f), f, { now: () => Date.parse("2026-10-14T11:00:00.000Z") });
    assert.equal(await runner.photoVideoTick(deps), false);
    const job = await newJob(3, "2026-10-14T10:55:00.000Z"); // tạo 5 phút trước "bây giờ" (11:00) ⇒ chưa quá trần 15 phút
    await store.updatePhotoVideoJob(job.jobId, { nextRunAt: "2026-10-14T12:00:00.000Z" });
    assert.equal(await runner.photoVideoTick(deps), false, "chưa đến hạn");
    await store.updatePhotoVideoJob(job.jobId, { nextRunAt: "" });
    assert.equal(await runner.photoVideoTick(deps), true);
    assert.equal((await store.getPhotoVideoJob(job.jobId))!.status, "uploaded");
  });

  it("[2026-10-15 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110: lỗi hỏi trạng thái thoáng qua (máy dựng bận CPU) KHÔNG huỷ việc: hẹn lại 15 s, hỏi lại được thì xoá bộ đếm", async () => {
    const f = fresh();
    const job = await newJob(3);
    await store.updatePhotoVideoJob(job.jobId, { status: "rendering", mpTaskId: "task-1" });
    let n = 0;
    const flaky = mkClient({
      getTask: async () => {
        if (++n <= 3) throw new mpc.MoneyPrinterError("timeout", "MoneyPrinter không trả lời kịp");
        return { taskId: "task-1", state: 4, progress: 60, failedStage: "", error: "", warnings: [], hasVideo: false };
      },
    }, f);
    const deps = mkDeps(flaky, f);
    for (let i = 1; i <= 3; i++) {
      await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
      const j = (await store.getPhotoVideoJob(job.jobId))!;
      assert.equal(j.status, "rendering", "ba lần hỏng KHÔNG được huỷ việc (trước đây là 3 lần = failed)");
      assert.equal(j.attempts, i);
      assert.equal(j.nextRunAt, new Date(T0 + 60_000 + 15_000).toISOString());
    }
    assert.equal(f.texts.length, 0, "không báo lỗi cho người dùng khi chỉ là hỏi chậm");
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    assert.equal((await store.getPhotoVideoJob(job.jobId))!.attempts, 0, "hỏi được ⇒ bộ đếm về 0");
  });

  it("[2026-10-15 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110: hỏi trạng thái hỏng LIÊN TIẾP MAX_POLL_FAILURES lần mới huỷ (báo 'bận'); lỗi không thử lại được thì huỷ ngay", async () => {
    const f = fresh();
    const job = await newJob(3);
    await store.updatePhotoVideoJob(job.jobId, { status: "rendering", mpTaskId: "task-1", attempts: runner.MAX_POLL_FAILURES - 1 });
    const deps = mkDeps(mkClient({ getTask: async () => { throw new mpc.MoneyPrinterError("unreachable", "x"); } }, f), f);
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const dead = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(dead.status, "failed");
    assert.match(dead.lastError, /^unreachable/);
    assert.match(f.texts[0]!, /bận hoặc tạm lỗi/);

    const f2 = fresh();
    const job2 = await newJob(3);
    await store.updatePhotoVideoJob(job2.jobId, { status: "rendering", mpTaskId: "task-2" });
    const denied = mkDeps(mkClient({ getTask: async () => { throw new mpc.MoneyPrinterError("unauthorized", "401", 401); } }, f2), f2);
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job2.jobId))!, denied);
    assert.equal((await store.getPhotoVideoJob(job2.jobId))!.status, "failed", "sai khoá không có ích khi hỏi lại");
  });

  it("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: việc có lines/durations ⇒ thân request đúng từng dòng + duration riêng; ảnh bị bỏ khi upload ⇒ dòng + duration của nó bỏ theo; ảnh cuối còn lại mang phần dư", async () => {
    const f = fresh();
    acct++;
    const job = await store.createPhotoVideoJob({
      tenantId: 7, accountId: `2000${acct}`, userHash: "", traceId: "t",
      images: [0, 1, 2, 3].map((i) => ({ relPath: `media/a/u/${i}.jpg`, width: 900, height: 900 })),
      script: "L0.\nL1.\nL2.\nL3.", subject: "S",
      params: { clipDuration: 9, voice: "female", aspect: "9:16", skippedNote: "", lines: ["L0.", "L1.", "L2.", "L3."], durations: [4, 9, 6, 5] },
    });
    let n = 0;
    const deps = mkDeps(mkClient({ uploadMaterial: async (p) => { n++; if (p.endsWith("/1.jpg")) throw new mpc.MoneyPrinterError("bad_request", "bad", 400); return `mp${n}.jpg`; } }, f), f);
    await runner.stepPhotoVideoJob((await store.getPhotoVideoJob(job.jobId))!, deps);
    const up = (await store.getPhotoVideoJob(job.jobId))!;
    assert.equal(up.status, "uploaded");
    assert.deepEqual(up.params.keptIdx, [0, 2, 3], "ảnh số 1 bị MoneyPrinter từ chối");
    await runner.stepPhotoVideoJob(up, deps);
    const body = f.created[0]!;
    assert.equal(body.video_script, "L0.\nL2.\nL3.", "dòng của ảnh bị bỏ cũng bỏ");
    assert.deepEqual((body.video_materials as { duration: number }[]).map((m) => m.duration), [4, 6, 8], "ảnh cuối còn lại +3 s đuôi (5 → 8)");
    assert.equal(body.video_clip_duration, 8, "trần mỗi cảnh = max");
  });

  it("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: việc cũ của 0.110 (không có lines/durations) ⇒ thân request như cũ: MỘT kịch bản + clip chung, không có duration riêng", () => {
    const body = runner.bodyInputOf({ subject: "S", script: "K cũ.", images: [{ relPath: "a", width: 1, height: 1 }, { relPath: "b", width: 1, height: 1 }], mpFiles: ["x.jpg", "y.jpg"], params: { clipDuration: 6, voice: "male", aspect: "16:9", skippedNote: "" } } as never);
    assert.deepEqual(body, { subject: "S", script: "K cũ.", files: ["x.jpg", "y.jpg"], clipDuration: 6, voice: "male", aspect: "16:9" });
  });

  it("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: jobTimeoutMs tăng theo số ảnh (10 phút + 4 phút/ảnh) nhưng không thấp hơn trần cấu hình", () => {
    const cfg = { timeoutMs: 2_400_000 };
    const imgs = (n: number) => ({ images: Array.from({ length: n }, () => ({ relPath: "x", width: 1, height: 1 })) });
    assert.equal(runner.jobTimeoutMs(imgs(3), cfg), 2_400_000, "3 ảnh: công thức 22 phút < trần 40 phút ⇒ lấy trần");
    assert.equal(runner.jobTimeoutMs(imgs(10), cfg), 3_000_000, "10 ảnh: 50 phút");
    assert.equal(runner.jobTimeoutMs(imgs(10), { timeoutMs: 3_600_000 }), 3_600_000);
  });

  it("looksLikeSizeRefusal nhận diện lời lỗi về cỡ, không nhận lỗi mạng", () => {
    assert.equal(runner.looksLikeSizeRefusal(new Error("File too large")), true);
    assert.equal(runner.looksLikeSizeRefusal(new Error("Dung lượng vượt giới hạn")), true);
    assert.equal(runner.looksLikeSizeRefusal(new Error("max_size_share_file exceeded")), true);
    assert.equal(runner.looksLikeSizeRefusal(new Error("ECONNRESET")), false);
  });
});
