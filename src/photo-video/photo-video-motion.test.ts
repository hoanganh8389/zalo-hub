// [2026-10-15 02:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6 — chế độ chuyển động AI: mỗi ảnh một đoạn PiAPI, tối đa 3 song song, ghi sổ từng đoạn, đoạn hỏng ⇒ rơi về ảnh tĩnh, runner đưa ĐOẠN lên MoneyPrinter
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { MoneyPrinterClient, MoneyPrinterTask } from "../video/moneyprinter-client.js";
import type { MotionDeps } from "./photo-video-motion.js";

let dataDir: string;
let store: typeof import("./photo-video-store.js");
let runner: typeof import("./photo-video-runner.js");
let motion: typeof import("./photo-video-motion.js");
let mpc: typeof import("../video/moneyprinter-client.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./photo-video-store.js");
  runner = await import("./photo-video-runner.js");
  motion = await import("./photo-video-motion.js");
  mpc = await import("../video/moneyprinter-client.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const T0 = Date.parse("2026-10-15T10:00:00.000Z");
let acct = 0;

type MFake = { uploaded: string[]; created: unknown[]; metered: { idx: number; seconds: number }[]; polls: string[]; downloads: string[] };
const mfake = (): MFake => ({ uploaded: [], created: [], metered: [], polls: [], downloads: [] });

function mkMotion(f: MFake, o: Partial<MotionDeps> & { failIdx?: number[]; status?: (id: string) => "completed" | "processing" | "failed" } = {}): MotionDeps {
  let n = 0;
  return {
    ready: () => true,
    now: () => T0 + 60_000,
    resolveImage: (rel) => (rel.startsWith("media/") ? `/data/${rel}` : null),
    uploadImage: async (abs) => { f.uploaded.push(abs); return `https://tmp.example/${n}.jpg`; },
    create: async (body) => { f.created.push(body); return { task_id: `t${++n}` }; },
    get: async (id) => {
      f.polls.push(id);
      const st = o.status ? o.status(id) : "completed";
      return { success: true, task_id: id, status: st, progress: 100, video_url: st === "completed" ? `https://cdn.example/${id}.mp4` : "", image_url: "", output: null, error: st === "failed" ? "x" : "" };
    },
    download: async (url) => { f.downloads.push(url); return 1_000_000; },
    clipPath: (jobId, idx) => `/data/tmp/${jobId}-m${idx}.mp4`,
    meter: async (_j, c) => { f.metered.push({ idx: c.idx, seconds: c.seconds }); },
    buildBody: (model, imageUrl, seconds) => ({ task_type: "kling_i2v_standard_1.5", input: { model, image_url: imageUrl, duration: seconds } }),
    ...o,
  };
}

async function newJob(images: number, durations: number[]) {
  acct++;
  return store.createPhotoVideoJob(
    {
      tenantId: 7,
      accountId: `4000${acct}`,
      userHash: "h".repeat(64),
      traceId: "01TRACE",
      images: Array.from({ length: images }, (_, i) => ({ relPath: `media/4000${acct}/u/${i}-0.jpg`, width: 1000, height: 1500 })),
      script: "x",
      subject: "Chuyển động",
      params: { clipDuration: 6, voice: "female", aspect: "9:16", skippedNote: "", lines: Array.from({ length: images }, (_, i) => `Dòng số ${i + 1} cho ảnh.`), durations, motion: motion.newMotionState(durations) },
    },
    "2026-10-15T10:00:00.000Z",
  );
}

describe("photo-video-motion (S111-B6)", () => {
  it("5 s nếu lời ≤ 5,4 s, ngược lại 10 s; số đoạn 5 s để tính tiền", () => {
    assert.deepEqual([3, 5, 5.4, 5.5, 9].map(motion.clipSecondsOf), [5, 5, 5, 10, 10]);
    const s = motion.newMotionState([4, 8, 5]);
    assert.deepEqual(s.clips.map((c) => c.seconds), [5, 10, 5]);
    assert.equal(motion.motionSegments(s), 4);
  });

  it("nhịp đầu mở tối đa 3 đoạn song song và ghi sổ NGAY từng đoạn; nhịp sau tải đoạn xong rồi mở tiếp", async () => {
    const f = mfake();
    const job = await newJob(5, [4, 4, 8, 4, 4]);
    const md = mkMotion(f);
    const r1 = await motion.stepMotion(job, md);
    assert.equal(r1.finished, false);
    assert.equal(f.created.length, 3, "tối đa 3 song song");
    assert.deepEqual(f.metered.map((m) => m.seconds), [5, 5, 10]);
    assert.ok(r1.motion.clips.slice(0, 3).every((c) => c.state === "running" && c.billed));
    // nhịp 2: ba đoạn xong → tải; mở 2 đoạn còn lại
    const job2 = { ...job, params: { ...job.params, motion: r1.motion } };
    const r2 = await motion.stepMotion(job2, md);
    assert.equal(f.downloads.length, 3);
    assert.equal(f.created.length, 5);
    assert.equal(r2.finished, false);
    const job3 = { ...job, params: { ...job.params, motion: r2.motion } };
    const r3 = await motion.stepMotion(job3, md);
    assert.equal(r3.finished, true);
    assert.equal(r3.done, 5);
    assert.equal(r3.motion.done, true);
    assert.equal(f.metered.length, 5, "mỗi đoạn ghi sổ đúng MỘT lần");
  });

  it("đoạn hỏng ở nhà cung cấp ⇒ failed (ảnh đó rơi về ảnh tĩnh), các đoạn khác vẫn dùng; đã ghi sổ vẫn giữ (nhà cung cấp không hoàn)", async () => {
    const f = mfake();
    const job = await newJob(3, [4, 4, 4]);
    const md = mkMotion(f, { status: (id) => (id === "t2" ? "failed" : "completed") });
    let cur = job;
    let r = await motion.stepMotion(cur, md);
    cur = { ...cur, params: { ...cur.params, motion: r.motion } };
    r = await motion.stepMotion(cur, md);
    assert.equal(r.finished, true);
    assert.equal(r.done, 2);
    assert.equal(r.failed, 1);
    assert.equal(motion.motionFileOf({ params: { ...job.params, motion: r.motion } }, 1), null);
    assert.ok(motion.motionFileOf({ params: { ...job.params, motion: r.motion } }, 0));
    assert.equal(f.metered.length, 3);
  });

  it("tạo đoạn lỗi (upload/create ném) ⇒ KHÔNG ghi sổ, đoạn failed, các đoạn khác tiếp tục", async () => {
    const f = mfake();
    const job = await newJob(2, [4, 4]);
    let k = 0;
    const md = mkMotion(f, { uploadImage: async () => { if (++k === 1) throw Object.assign(new Error("boom"), { code: "provider_error" }); return "https://tmp.example/ok.jpg"; } });
    const r = await motion.stepMotion(job, md);
    assert.equal(r.motion.clips[0]!.state, "failed");
    assert.equal(r.motion.clips[1]!.state, "running");
    assert.equal(f.metered.length, 1);
  });

  it("chưa có khoá PiAPI (ready=false) ⇒ mọi đoạn failed ngay, không gọi nhà cung cấp, không ghi sổ", async () => {
    const f = mfake();
    const job = await newJob(2, [4, 4]);
    const r = await motion.stepMotion(job, mkMotion(f, { ready: () => false }));
    assert.equal(r.finished, true);
    assert.equal(r.done, 0);
    assert.equal(f.created.length, 0);
    assert.equal(f.metered.length, 0);
  });

  it("đoạn chạy quá 12 phút ⇒ bỏ; hỏi trạng thái hỏng liên tiếp 8 lần ⇒ bỏ", async () => {
    const f = mfake();
    const job = await newJob(2, [4, 4]);
    const md = mkMotion(f, { status: () => "processing" });
    let r = await motion.stepMotion(job, md);
    let cur = { ...job, params: { ...job.params, motion: r.motion } };
    r = await motion.stepMotion(cur, mkMotion(f, { status: () => "processing", now: () => T0 + 60_000 + motion.MOTION_CLIP_TIMEOUT_MS + 1 }));
    assert.equal(r.finished, true);
    assert.ok(r.motion.clips.every((c) => c.state === "failed" && c.err === "timeout"));
    // poll lỗi liên tiếp
    const job2 = await newJob(2, [4, 4]);
    r = await motion.stepMotion(job2, md);
    cur = { ...job2, params: { ...job2.params, motion: r.motion } };
    const bad = mkMotion(f, { get: async () => { throw new Error("net"); } });
    for (let i = 0; i < motion.MOTION_MAX_POLL_FAILS; i++) {
      r = await motion.stepMotion(cur, bad);
      cur = { ...cur, params: { ...cur.params, motion: r.motion } };
    }
    assert.equal(r.finished, true);
    assert.ok(r.motion.clips.every((c) => c.state === "failed"));
  });
});

describe("runner × chuyển động AI (S111-B6)", () => {
  beforeEach(async () => {
    for (let j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z"); j; j = await store.nextRunnablePhotoVideoJob("9999-12-31T00:00:00.000Z")) {
      await store.updatePhotoVideoJob(j.jobId, { status: "failed" });
    }
  });

  function mkRunnerDeps(uploads: string[], created: Record<string, unknown>[], removed: string[], md?: MotionDeps): import("./photo-video-runner.js").PhotoVideoDeps {
    let n = 0;
    const client: MoneyPrinterClient = {
      ping: async () => true,
      uploadMaterial: async (p) => { uploads.push(p); return `f${++n}${p.endsWith(".mp4") ? ".mp4" : ".jpg"}`; },
      createTask: async (b) => { created.push(b); return "task-1"; },
      getTask: async (): Promise<MoneyPrinterTask> => ({ taskId: "task-1", state: 1, progress: 100, failedStage: "", error: "", warnings: [], hasVideo: true }),
      download: async () => 5_000_000,
      deleteTask: async () => undefined,
    };
    return {
      client,
      now: () => T0 + 60_000,
      cfg: { ...runner.DEFAULT_RUNNER_CONFIG },
      resolveImage: (rel) => (rel.startsWith("media/") ? `/data/${rel}` : null),
      tmpPath: (id) => `/data/tmp/${id}.mp4`,
      rmFile: async (p) => { removed.push(p); },
      sync: async () => ({ ok: true, mediaId: "cm_0123456789abcdef01234567", bytes: 5_000_000 }),
      siteLink: async () => null,
      sendFile: async () => undefined,
      sendText: async () => undefined,
      meter: async () => undefined,
      ...(md ? { motion: md } : {}),
    };
  }

  async function drive(jobId: string, deps: import("./photo-video-runner.js").PhotoVideoDeps, max = 20) {
    for (let i = 0; i < max; i++) {
      const j = (await store.getPhotoVideoJob(jobId))!;
      if (j.status === "done" || j.status === "failed") return j;
      await runner.stepPhotoVideoJob(j, deps);
    }
    return (await store.getPhotoVideoJob(jobId))!;
  }

  it("đoạn nào xong thì ĐOẠN (mp4) được đưa lên MoneyPrinter thay ảnh; đoạn hỏng thì dùng ảnh; xong dọn đoạn đã tải", async () => {
    const f = mfake();
    const job = await newJob(3, [4, 4, 4]);
    const uploads: string[] = [];
    const created: Record<string, unknown>[] = [];
    const removed: string[] = [];
    const md = mkMotion(f, { status: (id) => (id === "t2" ? "failed" : "completed") });
    const done = await drive(job.jobId, mkRunnerDeps(uploads, created, removed, md));
    assert.equal(done.status, "done");
    assert.deepEqual(uploads.map((u) => (u.endsWith(".mp4") ? "clip" : "img")), ["clip", "img", "clip"]);
    assert.ok(done.warnings.includes("chuyen_dong_ai_2/3"));
    const marks = done.params.marks ?? {};
    assert.ok(marks.motion_done && marks.uploaded && marks.render_start && marks.rendered && marks.fetched, "đủ dấu thời điểm các bước ⇒ bộ đo tính được");
    assert.equal(f.metered.length, 3);
    assert.ok(removed.some((p) => p.endsWith("-m0.mp4")) && removed.some((p) => p.endsWith("-m2.mp4")), "đoạn tải về bị dọn");
    assert.equal((created[0]!.video_materials as unknown[]).length, 3);
  });

  it("deps không có `motion` ⇒ việc chạy như slide thường (không treo), có cảnh báo", async () => {
    const job = await newJob(2, [4, 4]);
    const uploads: string[] = [];
    const done = await drive(job.jobId, mkRunnerDeps(uploads, [], []));
    assert.equal(done.status, "done");
    assert.ok(uploads.every((u) => u.endsWith(".jpg")));
    assert.ok(done.warnings.includes("chuyen_dong_ai_tat"));
  });

  it("trần thời gian có cộng 30 phút khi có chuyển động AI", () => {
    const base = runner.jobTimeoutMs({ images: [{}, {}, {}] as never }, { timeoutMs: 1 });
    const withM = runner.jobTimeoutMs({ images: [{}, {}, {}] as never, params: { motion: motion.newMotionState([4, 4, 4]) } as never }, { timeoutMs: 1 });
    assert.equal(withM - base, 30 * 60_000);
    assert.ok(mpc);
  });
});
