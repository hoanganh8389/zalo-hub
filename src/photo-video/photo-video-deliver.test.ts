// [2026-10-14 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B7/B9 — giao về chat chủ: gửi file đúng MỘT lần (claim theo job), tin chữ một lần mỗi nội dung, thiếu phiên/UID chủ ⇒ không gửi, tên file ASCII, usage không ném
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let tmp: string;
let deliver: typeof import("./photo-video-deliver.js");
let accountStore: typeof import("../config/account-store.js");
let runtime: typeof import("../wp-surface/runtime.js");
let database: typeof import("../conversation/database.js");
let store: typeof import("./photo-video-store.js");

type Sent = { msg: unknown; threadId: string };
let sent: Sent[] = [];
let failNext = 0;
let online = true;

const api = {
  sendMessage: async (msg: unknown, threadId: string) => {
    if (failNext > 0) {
      failNext--;
      throw new Error("ECONNRESET");
    }
    sent.push({ msg, threadId });
    return { message: { msgId: String(sent.length) }, attachment: [] };
  },
} as unknown as API;

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", SCHEDULER_MAX_PROACTIVE_PER_DAY: "100" });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pv-deliver-"));
  deliver = await import("./photo-video-deliver.js");
  accountStore = await import("../config/account-store.js");
  runtime = await import("../wp-surface/runtime.js");
  database = await import("../conversation/database.js");
  store = await import("./photo-video-store.js");
  runtime.setWpRuntime({
    isAccountRunning: () => online,
    getRunningAccountApi: () => (online ? api : undefined),
    getRunningSelfId: () => "self",
    startAccount: async () => {},
    stopAccount: () => {},
    startQrLogin: () => {},
    getQrLoginStatus: () => ({ status: "idle" }),
    hasCredentials: () => true,
    deleteCredentials: () => {},
  });
  await accountStore.createAccount({ id: "400001", label: "Số thử", tenantId: 0 });
  await accountStore.updateAccount("400001", { ownerUserId: "owner-uid-1" });
  await accountStore.createAccount({ id: "400002", label: "Số chưa có chủ", tenantId: 0 });
});
after(async () => {
  await database.closeDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  sent = [];
  failNext = 0;
  online = true;
});

const jobOf = (over: Partial<import("./photo-video-store.js").PhotoVideoJob> = {}): import("./photo-video-store.js").PhotoVideoJob =>
  ({
    jobId: `pv_t${Math.random().toString(36).slice(2, 10)}`,
    tenantId: 0,
    accountId: "400001",
    userHash: "",
    traceId: "t",
    status: "fetched",
    images: [],
    mpFiles: ["a.jpg", "b.jpg"],
    script: "K.",
    subject: "Bộ áo dài",
    params: { clipDuration: 5, voice: "female", aspect: "9:16", skippedNote: "" },
    mpTaskId: "task-1",
    attempts: 0,
    requeues: 0,
    failedStage: "",
    lastError: "",
    warnings: [],
    outputPath: "",
    outputBytes: 5_000_000,
    cellMediaId: "",
    deliveredVia: "",
    nextRunAt: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    ...over,
  }) as never;

describe("photo-video-deliver (S110-B7)", () => {
  it("videoFileName: ASCII, bỏ dấu, kèm 6 ký tự cuối job id", () => {
    assert.equal(deliver.videoFileName("Bộ sưu tập Áo Dài Đẹp!", "pv_abcdef123456"), "bo-suu-tap-ao-dai-dep-123456.mp4");
    assert.equal(deliver.videoFileName("", "pv_abcdef"), "video-abcdef.mp4");
    assert.equal(deliver.videoFileName("a/../b c", "pv_xxxxxx"), "a-b-c-xxxxxx.mp4");
  });

  it("sendVideoToOwner gửi MP4 vào đúng UID chủ, kèm chú thích; gọi lại cùng job KHÔNG gửi lần hai", async () => {
    const file = path.join(tmp, "v1.mp4");
    fs.writeFileSync(file, "mp4");
    const job = jobOf({ outputPath: file });
    await deliver.sendVideoToOwner(job, file, "Chú thích 1");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.threadId, "owner-uid-1");
    assert.deepEqual((sent[0]!.msg as { attachments: string[] }).attachments, [file]);
    await deliver.sendVideoToOwner(job, file, "Chú thích 1");
    assert.equal(sent.length, 1, "claim theo job ⇒ không gửi file hai lần");
  });

  it("gửi lỗi ⇒ NÉM (runner thử lại) và nhả claim: lần sau gửi được", async () => {
    const file = path.join(tmp, "v2.mp4");
    fs.writeFileSync(file, "mp4");
    const job = jobOf({ outputPath: file });
    failNext = 1;
    await assert.rejects(() => deliver.sendVideoToOwner(job, file, "c"));
    assert.equal(sent.length, 0);
    await deliver.sendVideoToOwner(job, file, "c");
    assert.equal(sent.length, 1, "claim đã nhả sau lỗi ⇒ thử lại gửi được");
  });

  it("số offline hoặc chưa khai UID chủ: sendVideo NÉM (để thử lại), sendText im lặng không ném", async () => {
    const file = path.join(tmp, "v3.mp4");
    fs.writeFileSync(file, "mp4");
    online = false;
    await assert.rejects(() => deliver.sendVideoToOwner(jobOf({ outputPath: file }), file, "c"), /account_offline/);
    await deliver.sendTextToOwner(jobOf(), "xin chào");
    assert.equal(sent.length, 0);
    online = true;
    await assert.rejects(() => deliver.sendVideoToOwner(jobOf({ accountId: "400002", outputPath: file }), file, "c"), /no_owner_uid/);
    await deliver.sendTextToOwner(jobOf({ accountId: "400002" }), "xin chào");
    assert.equal(sent.length, 0);
  });

  it("sendTextToOwner: cùng nội dung một lần cho mỗi job; nội dung khác vẫn gửi", async () => {
    const job = jobOf();
    await deliver.sendTextToOwner(job, "Tin A");
    await deliver.sendTextToOwner(job, "Tin A");
    await deliver.sendTextToOwner(job, "Tin B");
    assert.equal(sent.length, 2);
    const other = jobOf();
    await deliver.sendTextToOwner(other, "Tin A");
    assert.equal(sent.length, 3, "job khác ⇒ claim khác");
  });

  // [2026-10-15 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 (kiểm sổ cái) — việc nền phải ghi sổ đúng trục danh tính (số Zalo · kênh · thread chủ · vai owner), không rơi về `system`
  it("meterPhotoVideo + meterMotionClip: hàng sổ cái mang đúng platform/kênh/thread/vai/surface của chủ số Zalo, không phải system", async () => {
    const { getDb } = await import("../db/index.js");
    const job = jobOf({ tenantId: 7, userHash: "u".repeat(64), params: { clipDuration: 5, voice: "female", aspect: "9:16", skippedNote: "", motion: { model: "kling/v1-5/i2v-standard", clips: [{ idx: 0, seconds: 10, state: "done" }] } } });
    await deliver.meterPhotoVideo(job, Date.now());
    await deliver.meterMotionClip(job, { idx: 0, seconds: 10 }, Date.now());
    const rows = await getDb().all<Record<string, unknown>>("SELECT platform, channel_ref, thread_id, actor_role, actor_user_hash, surface, provider, tool, units_e4 FROM token_ledger WHERE tenant_id = 7 AND tool IN ('create_photo_video', 'create_photo_video_motion') ORDER BY seq");
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.equal(r.platform, "zalo_personal");
      assert.equal(r.channel_ref, "zp:400001");
      assert.equal(r.thread_id, "owner-uid-1");
      assert.equal(r.actor_role, "owner");
      assert.equal(r.actor_user_hash, "u".repeat(64));
      assert.equal(r.surface, "zalo");
    }
    assert.deepEqual(rows.map((r) => r.provider), ["moneyprinter", "piapi"]);
    assert.deepEqual(rows.map((r) => r.tool), ["create_photo_video", "create_photo_video_motion"], "đoạn AI là tool riêng ⇒ không ăn thêm hạn mức create_video");
    assert.equal(Number(rows[1]!.units_e4), 20_000, "10 giây = 2 đoạn 5 giây");
  });

  it("meterPhotoVideo không bao giờ ném, kể cả job lạ", async () => {
    await deliver.meterPhotoVideo(jobOf(), Date.now());
    await deliver.meterPhotoVideo(jobOf({ startedAt: "không phải ngày" }), Date.now());
  });

  it("startPhotoVideoRunner: không khoá ở chế độ auto ⇒ no-op, gọi nhiều lần an toàn", () => {
    deliver.startPhotoVideoRunner();
    deliver.startPhotoVideoRunner();
  });

  it("realPhotoVideoDeps nối đúng: resolveImage chặn thoát media/, tmpPath dưới DATA_DIR/tmp/photo-video", () => {
    const d = deliver.realPhotoVideoDeps();
    assert.equal(d.resolveImage("../secret.txt"), null);
    assert.equal(d.resolveImage("cell-chat-media/0/x.bin"), null);
    assert.ok(d.resolveImage("media/400001/u/1-0.jpg")?.includes(path.join("media", "400001")));
    assert.ok(d.tmpPath("pv_abc").endsWith(path.join("tmp", "photo-video", "pv_abc.mp4")));
    assert.equal(d.cfg.zaloMaxBytes, 25_000_000);
    assert.equal(d.cfg.timeoutMs, 2_400_000); // 40 phút theo số đo thật 2026-10-14
  });

  it("siteLink dựng link ổn định từ callbackUrl của tenant; chưa có tenant ⇒ null", async () => {
    const d = deliver.realPhotoVideoDeps();
    assert.equal(await d.siteLink(jobOf({ tenantId: 999 }), "cm_0123456789abcdef01234567"), null);
    const tenantStore = await import("../tenant/tenant-store.js");
    await tenantStore.touchTenant(55, "inst-1", "shop.example.vn");
    assert.equal(await d.siteLink(jobOf({ tenantId: 55 }), "cm_0123456789abcdef01234567"), "https://shop.example.vn/wp-json/bizcity-twin/v1/outputs/cm_0123456789abcdef01234567/go");
    void store;
  });
});
