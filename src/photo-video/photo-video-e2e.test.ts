// [2026-10-14 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B10 — đầu-cuối trong tiến trình: ảnh thật trên đĩa → tool ghi việc → runner (DB thật, giao thật, MoneyPrinter giả) → MP4 tới chat chủ → việc done
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { MoneyPrinterClient } from "../video/moneyprinter-client.js";

let dataDir: string;
let database: typeof import("../conversation/database.js");
let accountStore: typeof import("../config/account-store.js");
let runtime: typeof import("../wp-surface/runtime.js");
let tool: typeof import("../agent/tools/create-photo-video-tool.js");
let deliver: typeof import("./photo-video-deliver.js");
let runner: typeof import("./photo-video-runner.js");
let store: typeof import("./photo-video-store.js");

const sent: { msg: { attachments?: string[]; msg?: string }; threadId: string }[] = [];
const api = {
  sendMessage: async (msg: { attachments?: string[]; msg?: string }, threadId: string) => {
    // chụp nội dung file lúc gửi (runner xoá tệp tạm sau đó)
    sent.push({ msg: { ...msg }, threadId });
    return { message: { msgId: String(sent.length) }, attachment: [] };
  },
} as unknown as API;

/** JPEG tối thiểu có đoạn SOF0 để `readImageSize` đọc được kích thước */
function jpeg(w: number, h: number): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
}

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", SCHEDULER_MAX_PROACTIVE_PER_DAY: "100" });
  database = await import("../conversation/database.js");
  accountStore = await import("../config/account-store.js");
  runtime = await import("../wp-surface/runtime.js");
  tool = await import("../agent/tools/create-photo-video-tool.js");
  deliver = await import("./photo-video-deliver.js");
  runner = await import("./photo-video-runner.js");
  store = await import("./photo-video-store.js");
  runtime.setWpRuntime({
    isAccountRunning: () => true,
    getRunningAccountApi: () => api,
    getRunningSelfId: () => "self",
    startAccount: async () => {},
    stopAccount: () => {},
    startQrLogin: () => {},
    getQrLoginStatus: () => ({ status: "idle" }),
    hasCredentials: () => true,
    deleteCredentials: () => {},
  });
  await accountStore.createAccount({ id: "500001", label: "Số thử", tenantId: 0 });
  await accountStore.updateAccount("500001", { ownerUserId: "owner-uid-9" });
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("video từ ảnh Zalo — đầu cuối (S110-B10)", () => {
  it("5 ảnh trên đĩa + kịch bản ⇒ việc queued ⇒ … ⇒ MP4 tới chat chủ ⇒ done, dọn sạch", async () => {
    // ảnh Zalo đã được tải về như `persistBatchImages` làm: media/<account>/<thread>/<msgId>-<i>.jpg
    const dir = path.join(dataDir, "media", "500001", "owner-uid-9");
    fs.mkdirSync(dir, { recursive: true });
    const base = Date.now() - 60_000;
    for (let i = 1; i <= 5; i++) {
      const f = path.join(dir, `${1000 + i}-0.jpg`);
      fs.writeFileSync(f, jpeg(1000, 1500));
      fs.utimesSync(f, new Date(base + i * 1000), new Date(base + i * 1000));
    }
    fs.writeFileSync(path.join(dir, "1006-0.jpg"), jpeg(80, 80)); // ảnh bé (icon) lẫn vào — phải bị bỏ; ảnh 300px thì ĐƯỢC dùng (Q110-3)

    const account = (await accountStore.getAccount("500001"))!;
    const planned = await tool.planAndQueuePhotoVideo(
      { account, message: { threadId: "owner-uid-9", senderId: "owner-uid-9", threadType: 0, isGroup: false } as never, axis: { userHash: "u".repeat(64), traceId: "01E2E" } as never },
      { lines: ["Ảnh 1: Mẫu áo dài đầu tiên thật thanh lịch.", "Ảnh 2: Mẫu thứ hai nổi bật với hoạ tiết hoa.", "Ảnh 3: Mẫu thứ ba hợp đi dạo phố.", "Ảnh 4: Mẫu thứ tư nhẹ nhàng, dễ mặc.", "Ảnh 5: Cảm ơn mọi người đã xem."], idea: "Bộ sưu tập thu" },
    );
    assert.equal(planned.ok, true, planned.ok ? "" : planned.text);
    if (!planned.ok) return;
    assert.match(planned.text, /Em nhận 5 ảnh rồi ạ/);
    assert.match(planned.text, /1\/6 ảnh được dùng|5\/6 ảnh được dùng — 1 ảnh quá nhỏ/);

    const uploads: string[] = [];
    let createdBody: Record<string, unknown> | null = null;
    const fakeClient: MoneyPrinterClient = {
      ping: async () => true,
      uploadMaterial: async (p) => { uploads.push(path.basename(p)); return `mp-${uploads.length}.jpg`; },
      createTask: async (b) => { createdBody = b; return "task-e2e"; },
      getTask: async () => ({ taskId: "task-e2e", state: 1, progress: 100, failedStage: "", error: "", warnings: [], hasVideo: true }),
      download: async (_id, dest) => { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, Buffer.alloc(2048, 3)); return 2048; },
      deleteTask: async () => {},
    };
    const deps = { ...deliver.realPhotoVideoDeps(), client: fakeClient, cfg: { ...runner.DEFAULT_RUNNER_CONFIG, pollMs: 0 } };

    let job = (await store.getPhotoVideoJob(planned.jobId))!;
    assert.equal(job.images.length, 5);
    for (let i = 0; i < 12 && job.status !== "done" && job.status !== "failed"; i++) {
      await runner.stepPhotoVideoJob(job, deps);
      job = (await store.getPhotoVideoJob(planned.jobId))!;
    }
    assert.equal(job.status, "done", `kết thúc ở ${job.status}: ${job.lastError}`);
    assert.equal(job.deliveredVia, "file");
    assert.deepEqual(uploads, ["1001-0.jpg", "1002-0.jpg", "1003-0.jpg", "1004-0.jpg", "1005-0.jpg"], "đúng 5 ảnh lớn, đúng thứ tự gửi, ảnh nhỏ bị bỏ");
    const body = createdBody as unknown as Record<string, unknown>;
    assert.equal(body.video_source, "local");
    assert.equal(body.video_concat_mode, "sequential");
    assert.equal((body.video_materials as unknown[]).length, 5);
    assert.equal(body.font_name, "BeVietnamPro-Bold.ttf");
    // [2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111: lời thoại MỖI ẢNH MỘT DÒNG (nhãn "Ảnh 1:" đã gỡ), thời lượng riêng từng ảnh
    assert.equal(body.video_script, "Mẫu áo dài đầu tiên thật thanh lịch.\nMẫu thứ hai nổi bật với hoạ tiết hoa.\nMẫu thứ ba hợp đi dạo phố.\nMẫu thứ tư nhẹ nhàng, dễ mặc.\nCảm ơn mọi người đã xem.");
    assert.doesNotMatch(String(body.video_script), /Ảnh\s*\d/);
    const mats = body.video_materials as { url: string; duration?: number }[];
    assert.ok(mats.every((m) => typeof m.duration === "number" && m.duration >= 2 && m.duration <= 15), "mỗi ảnh có duration riêng");
    assert.equal(body.video_clip_duration, Math.max(...mats.map((m) => m.duration as number)), "trần mỗi cảnh = duration lớn nhất");

    const videos = sent.filter((s) => s.msg.attachments?.[0]?.endsWith(".mp4"));
    assert.equal(videos.length, 1, "MP4 tới chat chủ đúng MỘT lần");
    assert.equal(videos[0]!.threadId, "owner-uid-9");
    assert.match(String(videos[0]!.msg.msg ?? ""), /Bộ sưu tập thu/);
    assert.equal(fs.existsSync(videos[0]!.msg.attachments![0]!), false, "tệp tạm đã dọn sau khi giao");
    assert.equal(job.outputPath, "");
  });
});
