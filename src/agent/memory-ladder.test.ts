/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-1/2 — thang tóm tắt theo tầng: kho, ngân sách cắt từ tầng thấp, đọc theo chat/nhóm/người
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("../conversation/memory-ladder-store.js");
let ladder: typeof import("./memory-ladder.js");
let threads: typeof import("../conversation/thread-store.js");
let database: typeof import("../conversation/database.js");
const ACC = "1711111111111";

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../conversation/memory-ladder-store.js");
  ladder = await import("./memory-ladder.js");
  threads = await import("../conversation/thread-store.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("memory-ladder-store (S94-MEM-1)", () => {
  it("ghi/đọc theo (account, scope, key); cắt về trần tầng ở ranh giới câu; bytes + as_of", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `Câu số ${i} nói về cửa hàng này.`).join(" ");
    const r = await store.bizcityPutSummary(ACC, "client", "", { summary: long, asOf: "2026-10-07T10:00:00.000Z" });
    assert.ok([...r.summary].length <= 600, "client ≤ 600");
    assert.ok(r.summary.endsWith("."), "cắt ở ranh giới câu");
    assert.equal(r.bytes, Buffer.byteLength(r.summary, "utf8"));
    assert.equal((await store.bizcityGetSummary(ACC, "client", ""))?.asOf, "2026-10-07T10:00:00.000Z");
    await store.bizcityPutSummary(ACC, "client", "", { summary: "Spa nhỏ, giọng thân mật." });
    assert.equal((await store.bizcityGetSummary(ACC, "client", ""))?.summary, "Spa nhỏ, giọng thân mật.", "upsert ghi đè");
    assert.equal(await store.bizcityGetSummary(ACC, "channel", "x"), null);
    assert.equal(store.bizcityPersonKeyOf({ personId: "p-1", platform: "zalo", platformUid: "u" }), "p-1");
    assert.equal(store.bizcityPersonKeyOf({ platform: "zalo", platformUid: "8123456789" }), "zalo:8123456789");
    assert.equal(store.bizcityPersonKeyOf({}), "");
  });

  it("đếm theo tầng và byte của tenant", async () => {
    await store.bizcityPutSummary(ACC, "channel", ACC, { summary: "Số bán hàng chính." });
    const counts = await store.bizcityLadderCounts(0);
    assert.equal(counts.client.rows, 1);
    assert.equal(counts.channel.rows, 1);
    assert.ok((await store.bizcityLadderBytes(0)) > 0);
  });
});

describe("bizcityFitLadder (D94-31)", () => {
  const lv = (scope: "client" | "channel" | "group" | "thread" | "person", n: number) => ({ scope, label: scope, text: "x".repeat(n), asOf: "" });
  it("đủ ngân sách ⇒ giữ hết, thứ tự L0→L4", () => {
    const r = ladder.bizcityFitLadder([lv("client", 10), lv("channel", 10), lv("thread", 10), lv("person", 10)], 4000);
    assert.deepEqual(r.dropped, []);
    assert.ok(r.text.indexOf("Về cửa hàng") < r.text.indexOf("Về kênh") && r.text.indexOf("Về kênh") < r.text.indexOf("Tóm tắt phần hội thoại") && r.text.indexOf("Tóm tắt phần hội thoại") < r.text.indexOf("Về người"));
  });
  it("vượt ngân sách ⇒ bỏ người trước, rồi chat, nhóm, kênh; client giữ tới cùng", () => {
    const r = ladder.bizcityFitLadder([lv("client", 300), lv("channel", 300), lv("group", 300), lv("thread", 300), lv("person", 300)], 700);
    assert.deepEqual(r.dropped, ["person", "thread", "group"]);
    assert.equal(r.levels.client, true);
    assert.equal(r.levels.channel, true);
    assert.ok(r.chars <= 700);
    const tiny = ladder.bizcityFitLadder([lv("client", 300), lv("channel", 300)], 100);
    assert.equal(tiny.levels.client, true, "client không bao giờ bị bỏ");
    assert.deepEqual(tiny.dropped, ["channel"]);
  });
});

describe("bizcityBuildMemoryLadder (S94-MEM-2)", () => {
  it("chat 1-1: L0 + L1 + L3 (từ threads.summary) + L4; nhóm: L2 thay L3; lượt lịch (noThread): không có tầng chat", async () => {
    await threads.recordThreadActivity({ accountId: ACC, threadId: "8123456789", threadType: 0, displayName: "Khách A", lastSenderName: "Khách A" });
    await threads.setThreadSummary(ACC, "8123456789", "Khách A hỏi size M, hẹn giao thứ 6.", 10);
    await store.bizcityPutSummary(ACC, "person", "zalo:8123456789", { summary: "Tên gọi: Khách A · vai: khách · kênh đã gặp: zalo" });
    const dm = await ladder.bizcityBuildMemoryLadder({ accountId: ACC, threadId: "8123456789", isGroup: false, personKey: "zalo:8123456789", budgetChars: 4000 });
    assert.deepEqual(dm.levels, { client: true, channel: true, group: false, thread: true, person: true });
    assert.match(dm.text, /hẹn giao thứ 6/);
    await threads.recordThreadActivity({ accountId: ACC, threadId: "9123456789", threadType: 1, displayName: "Nhóm CSKH", lastSenderName: "Thành viên" });
    await store.bizcityPutSummary(ACC, "group", "9123456789", { summary: "Nhóm CSKH: hỏi lịch, quyết định mở cửa 8h.", asOf: "2026-09-20T00:00:00.000Z" });
    const grp = await ladder.bizcityBuildMemoryLadder({ accountId: ACC, threadId: "9123456789", isGroup: true, budgetChars: 4000 });
    assert.equal(grp.levels.group, true);
    assert.equal(grp.levels.thread, false);
    assert.match(grp.text, /Về nhóm chat này \(tính đến 2026-09-20\)/, "bản cuộn gọn mang as_of");
    const job = await ladder.bizcityBuildMemoryLadder({ accountId: ACC, threadId: "8123456789", isGroup: false, personKey: "zalo:8123456789", budgetChars: 4000, noThread: true });
    assert.deepEqual(job.levels, { client: true, channel: true, group: false, thread: false, person: true });
  });
});
