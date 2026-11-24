// [2026-10-14 10:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4/B11 — tool create_photo_video: chỉ chủ nhắn riêng, gom ảnh theo cửa sổ, một việc/lần, trả lời ngay
// [2026-10-15 11:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B3 — viết lại theo API MỚI: `lines[]` (mỗi ảnh MỘT dòng, số dòng = số ảnh), thời lượng riêng từng ảnh, gỡ nhãn "Ảnh 1:"
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { PhotoCandidate } from "../../photo-video/photo-video-plan.js";

let dataDir: string;
let tool: typeof import("./create-photo-video-tool.js");
let store: typeof import("../../photo-video/photo-video-store.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  tool = await import("./create-photo-video-tool.js");
  store = await import("../../photo-video/photo-video-store.js");
  database = await import("../../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const NOW = Date.parse("2026-10-14T12:00:00.000Z");
const img = (name: string, agoMs: number, w = 1000, h = 1500): PhotoCandidate => ({ relPath: `media/100/owner-1/${name}`, mtimeMs: NOW - agoMs, width: w, height: h });

let n = 0;
function ctxOf(over: { sender?: string; thread?: string; ownerUid?: string; tenantId?: number } = {}) {
  n++;
  const account = { id: `3000${n}`, tenantId: over.tenantId ?? 7, ownerUserId: over.ownerUid ?? "owner-1" };
  return {
    account: account as never,
    message: { threadId: over.thread ?? "owner-1", senderId: over.sender ?? "owner-1", threadType: 0, isGroup: false } as never,
    axis: { userHash: "h".repeat(64), traceId: "01TRACE" } as never,
  };
}

const deps = (photos: PhotoCandidate[], over: Partial<import("./create-photo-video-tool.js").PhotoVideoToolDeps> = {}): import("./create-photo-video-tool.js").PhotoVideoToolDeps => ({
  now: () => NOW,
  listPhotos: () => photos,
  lastJobMs: async () => 0,
  active: async () => null,
  create: store.createPhotoVideoJob,
  queuedAhead: async () => 0,
  ...over,
});

const LINES3 = ["Mẫu áo dài đầu tiên thật thanh lịch.", "Mẫu thứ hai nổi bật với hoạ tiết hoa cúc xinh xắn.", "Mẫu thứ ba hợp đi dạo phố mùa thu."];

describe("create_photo_video (S110-B4/B11 · S111-B3)", () => {
  it("chủ nhắn riêng + đủ ảnh + đúng số dòng ⇒ ghi MỘT việc queued; lời thoại và thời lượng RIÊNG từng ảnh; ảnh đúng thứ tự gửi", async () => {
    const ctx = ctxOf();
    const photos = [img("3-0.jpg", 1000), img("1-0.jpg", 5000), img("2-0.jpg", 3000)];
    const r = await tool.planAndQueuePhotoVideo(ctx, { lines: LINES3, idea: "Bộ áo dài thu" }, deps(photos));
    assert.equal(r.ok, true, r.ok ? "" : r.text);
    if (!r.ok) return;
    assert.match(r.text, /Em nhận 3 ảnh rồi ạ/);
    assert.match(r.text, /mỗi ảnh một lời thoại riêng/);
    assert.match(r.text, /① gom 3 ảnh ✓ ② kịch bản 3 câu ✓ ③ dựng video/);
    const job = (await store.getPhotoVideoJob(r.jobId))!;
    assert.equal(job.status, "queued");
    assert.deepEqual(job.images.map((i) => i.relPath.split("/").pop()), ["1-0.jpg", "2-0.jpg", "3-0.jpg"]);
    assert.deepEqual(job.params.lines, LINES3);
    assert.equal(job.params.durations?.length, 3);
    assert.ok(job.params.durations!.every((d) => d >= 2 && d <= 15));
    assert.ok(job.params.durations![1]! > job.params.durations![0]!, "dòng dài hơn ⇒ ảnh hiện lâu hơn");
    assert.equal(job.script, LINES3.join("\n"));
    assert.equal(job.subject, "Bộ áo dài thu");
    assert.equal(job.tenantId, 7);
    assert.equal(job.userHash, "h".repeat(64));
    assert.equal(job.params.aspect, "9:16");
    assert.equal(job.params.voice, "female");
    assert.equal(job.params.clipDuration, Math.max(...job.params.durations!.map((d, i, a) => (i === a.length - 1 ? Math.min(15, d + 3) : d))), "trần mỗi cảnh = thời lượng lớn nhất (đã gồm phần dư ảnh cuối)");
  });

  it("lời thoại bị model gắn nhãn 'Ảnh 1:' ⇒ nhãn bị gỡ trước khi lưu (giọng đọc không đọc 'Ảnh một')", async () => {
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Ảnh 1: Xin chào mọi người, mình là Peppa!", "Ảnh 2: Chiếc áo vàng hoa cúc thật xinh.", "3) Cảm ơn mọi người đã xem."] }, deps([img("1.jpg", 3000), img("2.jpg", 2000), img("3.jpg", 1000)]));
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const job = (await store.getPhotoVideoJob(r.jobId))!;
    assert.deepEqual(job.params.lines, ["Xin chào mọi người, mình là Peppa!", "Chiếc áo vàng hoa cúc thật xinh.", "Cảm ơn mọi người đã xem."]);
    assert.doesNotMatch(job.script, /Ảnh\s*\d|^\d\)/m);
  });

  it("số dòng KHÁC số ảnh ⇒ không ghi việc, báo đúng số ảnh cần để model viết lại (không đoán gộp/chia)", async () => {
    let created = 0;
    const d = deps([img("1.jpg", 3000), img("2.jpg", 2000), img("3.jpg", 1000)], { create: async (...a) => { created++; return store.createPhotoVideoJob(...a); } });
    const few = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Một dòng thôi.", "Hai dòng thôi."] }, d);
    assert.equal(few.ok, false);
    assert.match(few.text, /Số dòng lời thoại \(2\) không khớp số ảnh \(3\)/);
    assert.match(few.text, /ĐÚNG 3 ảnh dùng được: viết lại 'lines' thành đúng 3 dòng/);
    assert.match(few.text, /Đừng hỏi lại người dùng/);
    const many = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: [...LINES3, "Dòng thừa thứ tư."] }, d);
    assert.equal(many.ok, false);
    assert.match(many.text, /\(4\) không khớp số ảnh \(3\)/);
    assert.equal(created, 0);
  });

  it("số ảnh dùng được ít hơn số ảnh gửi (ảnh bé bị loại) ⇒ số dòng phải khớp số ẢNH THỰC DÙNG", async () => {
    const photos = [img("1.jpg", 4000), img("2.jpg", 3000, 60, 60), img("3.jpg", 2000), img("4.jpg", 1000)];
    const wrong = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: [...LINES3, "Dòng thứ tư cho ảnh bé."] }, deps(photos));
    assert.equal(wrong.ok, false);
    assert.match(wrong.text, /\(4\) không khớp số ảnh \(3\)/);
    const right = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: LINES3 }, deps(photos));
    assert.equal(right.ok, true);
    if (right.ok) assert.match(right.text, /Lưu ý: 3\/4 ảnh được dùng — 1 ảnh quá nhỏ/);
  });

  it("dòng chỉ có dấu câu/khoảng trắng ⇒ từ chối; dòng rỗng bị bỏ trước khi đếm", async () => {
    const d = deps([img("1.jpg", 2000), img("2.jpg", 1000)]);
    const junk = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Một dòng có chữ thật.", "........"] }, d);
    assert.equal(junk.ok, false);
    assert.match(junk.text, /không có chữ để đọc/);
    const blanks = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Dòng một có chữ.", "   ", "Dòng hai có chữ."] }, d);
    assert.equal(blanks.ok, true, "dòng rỗng không tính");
  });

  it("người gửi KHÔNG phải chủ, hoặc không phải chat riêng với chủ ⇒ từ chối, không ghi việc", async () => {
    let created = 0;
    const d = deps([img("1.jpg", 1000), img("2.jpg", 2000)], { create: async (...a) => { created++; return store.createPhotoVideoJob(...a); } });
    const L2 = ["Dòng một cho ảnh.", "Dòng hai cho ảnh."];
    assert.equal((await tool.planAndQueuePhotoVideo(ctxOf({ sender: "customer-9", thread: "customer-9" }), { lines: L2 }, d)).ok, false);
    assert.equal((await tool.planAndQueuePhotoVideo(ctxOf({ sender: "owner-1", thread: "group-1" }), { lines: L2 }, d)).ok, false);
    assert.equal((await tool.planAndQueuePhotoVideo(ctxOf({ ownerUid: "" }), { lines: L2 }, d)).ok, false, "số chưa khai UID chủ ⇒ không ai là chủ (fail closed)");
    assert.equal(created, 0);
  });

  it("dưới 2 ảnh dùng được ⇒ từ chối, nói rõ vì sao (ảnh bé/webp), dặn đừng hứa", async () => {
    const photos = [img("a.jpg", 1000), img("b.webp", 2000), img("c.jpg", 3000, 60, 80)];
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Một dòng.", "Hai dòng."] }, deps(photos));
    assert.equal(r.ok, false);
    assert.match(r.text, /cần ít nhất 2 ảnh/);
    assert.match(r.text, /1\/3 ảnh được dùng — 1 ảnh quá nhỏ.*1 ảnh sai định dạng/);
    assert.match(r.text, /đừng hứa dựng/);
  });

  it("đang có việc dựng của account ⇒ không tạo việc thứ hai", async () => {
    let created = 0;
    const running = { jobId: "pv_x" } as import("../../photo-video/photo-video-store.js").PhotoVideoJob;
    const d = deps([img("1.jpg", 1000), img("2.jpg", 2000)], { active: async () => running, create: async (...a) => { created++; return store.createPhotoVideoJob(...a); } });
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Dòng một cho ảnh.", "Dòng hai cho ảnh."] }, d);
    assert.equal(r.ok, false);
    assert.match(r.text, /Đang có một video được dựng/);
    assert.equal(created, 0);
  });

  it("ảnh của việc trước (trước mốc lastJobMs) không bị dùng lại", async () => {
    const photos = [img("old1.jpg", 8 * 60_000), img("old2.jpg", 7 * 60_000), img("new1.jpg", 2 * 60_000), img("new2.jpg", 1 * 60_000)];
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Ảnh mới thứ nhất đẹp.", "Ảnh mới thứ hai đẹp."] }, deps(photos, { lastJobMs: async () => NOW - 5 * 60_000 }));
    assert.equal(r.ok, true, r.ok ? "" : r.text);
    if (!r.ok) return;
    assert.deepEqual((await store.getPhotoVideoJob(r.jobId))!.images.map((i) => i.relPath.split("/").pop()), ["new1.jpg", "new2.jpg"]);
  });

  it("imageCount lấy N ảnh MỚI NHẤT; aspect/voice đi vào việc", async () => {
    const photos = [img("1.jpg", 5000), img("2.jpg", 4000), img("3.jpg", 3000), img("4.jpg", 2000)];
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Dòng cho ảnh ba.", "Dòng cho ảnh bốn."], imageCount: 2, aspect: "16:9", voice: "male" }, deps(photos));
    assert.equal(r.ok, true, r.ok ? "" : r.text);
    if (!r.ok) return;
    const job = (await store.getPhotoVideoJob(r.jobId))!;
    assert.deepEqual(job.images.map((i) => i.relPath.split("/").pop()), ["3.jpg", "4.jpg"]);
    assert.equal(job.params.aspect, "16:9");
    assert.equal(job.params.voice, "male");
  });

  it("MƯỜI ảnh một lúc (không bị giới hạn ở 4): 10 dòng ⇒ một việc, 10 thời lượng, tổng ≈ 50 giây khi mỗi dòng ≈ 70 ký tự", async () => {
    const photos = Array.from({ length: 10 }, (_, i) => img(`${100 + i}-0.jpg`, (10 - i) * 1000));
    const lines = Array.from({ length: 10 }, (_, i) => `Mẫu số ${i + 1} có kiểu dáng rất đẹp, chất vải mềm mại và dễ mặc hằng ngày nhé.`); // ~70 ký tự
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines }, deps(photos));
    assert.equal(r.ok, true, r.ok ? "" : r.text);
    if (!r.ok) return;
    const job = (await store.getPhotoVideoJob(r.jobId))!;
    assert.equal(job.images.length, 10);
    assert.equal(job.params.durations!.length, 10);
    const total = job.params.durations!.reduce((a, b) => a + b, 0);
    assert.ok(total >= 40 && total <= 60, `tổng thời lượng ${total}s (10 dòng × ~5 s)`);
    assert.match(r.text, /Em nhận 10 ảnh rồi ạ/);
    assert.match(r.text, /khoảng 27–40 phút/, "lời hẹn theo số ảnh: 10 ảnh ≈ 27–40 phút (đo 2,7–4 phút/ảnh)");
  });

  it("11 ảnh ⇒ chỉ lấy 10 ảnh MỚI NHẤT; dòng phải đúng 10", async () => {
    const photos = Array.from({ length: 11 }, (_, i) => img(`${100 + i}-0.jpg`, (11 - i) * 1000));
    const lines = Array.from({ length: 10 }, (_, i) => `Lời cho ảnh số ${i + 1} của bộ sưu tập.`);
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines }, deps(photos));
    assert.equal(r.ok, true, r.ok ? "" : r.text);
    if (r.ok) assert.match(r.text, /Lưu ý: 10\/11 ảnh được dùng — 1 ảnh cũ hơn vượt mức 10/);
  });

  it("tin tool nói đúng thời gian chờ theo số ảnh (không còn hẹn '2–4 phút')", async () => {
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Dòng cho ảnh một.", "Dòng cho ảnh hai.", "Dòng cho ảnh ba."] }, deps([img("1.jpg", 3000), img("2.jpg", 2000), img("3.jpg", 1000)]));
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.match(r.text, /khoảng 8–12 phút/);
      assert.doesNotMatch(r.text, /2–4 phút/);
    }
  });

  it("tin nhận nói có video dựng trước (hàng chờ)", async () => {
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: ["Dòng cho ảnh một.", "Dòng cho ảnh hai."] }, deps([img("1.jpg", 2000), img("2.jpg", 1000)], { queuedAhead: async () => 2 }));
    assert.equal(r.ok, true);
    if (r.ok) assert.match(r.text, /Đang có 2 video dựng trước/);
  });

  it("photoVideoAvailable theo env (mặc định test: không có khoá ⇒ tắt)", () => {
    assert.equal(tool.photoVideoAvailable(), false);
  });

  // [2026-10-15 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6 — chế độ chuyển động AI: cần khoá PiAPI + xác nhận một lần
  it("motion=true: chưa có khoá PiAPI ⇒ từ chối nói thật, không tạo việc", async () => {
    const photos = [img("1-0.jpg", 3000), img("2-0.jpg", 2000), img("3-0.jpg", 1000)];
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: LINES3, motion: true, confirmed: true }, deps(photos, { motionReady: () => false }));
    assert.equal(r.ok, false);
    assert.match(r.text, /chưa bật/);
  });

  it("motion=true chưa confirmed ⇒ KHÔNG tạo việc, nêu số đoạn để hỏi người dùng; confirmed ⇒ ghi việc có params.motion đúng số đoạn", async () => {
    const photos = [img("1-0.jpg", 3000), img("2-0.jpg", 2000), img("3-0.jpg", 1000)];
    const ctx = ctxOf();
    const ask = await tool.planAndQueuePhotoVideo(ctx, { lines: LINES3, motion: true }, deps(photos, { motionReady: () => true }));
    assert.equal(ask.ok, false);
    assert.match(ask.text, /CHƯA TẠO việc/);
    assert.match(ask.text, /3 đoạn/);
    assert.equal(await store.activePhotoVideoJobOf(7, (ctx.account as unknown as { id: string }).id), null, "chưa xác nhận ⇒ chưa có việc");
    const ok = await tool.planAndQueuePhotoVideo(ctx, { lines: LINES3, motion: true, confirmed: true }, deps(photos, { motionReady: () => true }));
    assert.equal(ok.ok, true, ok.ok ? "" : ok.text);
    if (!ok.ok) return;
    assert.match(ok.text, /chuyển động/);
    const job = (await store.getPhotoVideoJob(ok.jobId))!;
    assert.equal(job.params.motion?.clips.length, 3);
    assert.ok(job.params.motion!.clips.every((c) => c.state === "pending" && (c.seconds === 5 || c.seconds === 10)));
  });

  it("không đặt motion ⇒ việc KHÔNG có params.motion (slide thường, không tốn PiAPI)", async () => {
    const photos = [img("1-0.jpg", 3000), img("2-0.jpg", 2000), img("3-0.jpg", 1000)];
    const r = await tool.planAndQueuePhotoVideo(ctxOf(), { lines: LINES3 }, deps(photos, { motionReady: () => true }));
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal((await store.getPhotoVideoJob(r.jobId))!.params.motion, undefined);
  });
});
