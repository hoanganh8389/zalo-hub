import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

// Store mở SQLite lúc import theo DATA_DIR -> setupTestEnv trước, import động sau
let dataDir: string;
let threads: typeof import("./thread-store.js");
let history: typeof import("./history-store.js");

before(async () => {
  dataDir = setupTestEnv();
  threads = await import("./thread-store.js");
  history = await import("./history-store.js");
});

after(async () => {
  await history.closeHistoryStore();
  cleanupTestEnv(dataDir);
});

const activity = (threadId: string, overrides: Record<string, string> = {}) => ({
  accountId: "acc-1",
  threadId,
  threadType: 0,
  displayName: overrides.displayName ?? "Hải",
  lastSenderName: overrides.lastSenderName ?? "Hải",
});

describe("thread-store", () => {
  it("upsert tạo thread mới rồi tăng message_count các lần sau", async () => {
    await threads.recordThreadActivity(activity("t-dem"));
    await threads.recordThreadActivity(activity("t-dem"));
    await threads.recordThreadActivity(activity("t-dem"));

    const rows = await threads.listThreads({ accountId: "acc-1", query: "t-dem" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.messageCount, 3);
    assert.equal(rows[0]!.displayName, "Hải");
  });

  it("displayName rỗng không ghi đè tên đã có", async () => {
    await threads.recordThreadActivity(activity("t-ten", { displayName: "Nhóm Gia Đình" }));
    await threads.recordThreadActivity(activity("t-ten", { displayName: "" }));

    const rows = await threads.listThreads({ accountId: "acc-1", query: "t-ten" });
    assert.equal(rows[0]!.displayName, "Nhóm Gia Đình");
  });

  it("thread chưa từng thấy mặc định bot bật", async () => {
    assert.equal(await threads.isBotEnabled("acc-1", "t-chua-co"), true);
  });

  it("tắt rồi bật lại bot cho thread", async () => {
    await threads.recordThreadActivity(activity("t-toggle"));

    assert.equal(await threads.setBotEnabled("acc-1", "t-toggle", false), true);
    assert.equal(await threads.isBotEnabled("acc-1", "t-toggle"), false);

    assert.equal(await threads.setBotEnabled("acc-1", "t-toggle", true), true);
    assert.equal(await threads.isBotEnabled("acc-1", "t-toggle"), true);
  });

  it("setBotEnabled trả false với thread không tồn tại", async () => {
    assert.equal(await threads.setBotEnabled("acc-1", "t-khong-ton-tai", false), false);
  });

  it("hasDisplayName + setThreadDisplayName cho group lấy tên async", async () => {
    await threads.recordThreadActivity({ ...activity("t-group"), displayName: "" });
    assert.equal(await threads.hasDisplayName("acc-1", "t-group"), false);

    await threads.setThreadDisplayName("acc-1", "t-group", "Nhóm Dev");
    assert.equal(await threads.hasDisplayName("acc-1", "t-group"), true);
  });

  it("backfill dựng threads từ messages cũ, không chạy lại khi đã có dữ liệu", async () => {
    // threads đã có dữ liệu từ các test trên -> backfill phải no-op
    assert.equal(await threads.backfillThreadsFromMessages(), 0);
  });
});

// PHASE-0.91 R-CLIENT-TREE (doc 81 §1.2-1.4): kênh của thread + vai/kết quả lượt cuối
describe("thread-store - kênh và lượt (R-CLIENT-TREE)", () => {
  const read = async (threadId: string) =>
    (await (await import("../db/index.js")).getDb().get<{ platform: string; channel_ref: string; role: string; last_turn_status: string | null }>(
      "SELECT platform, channel_ref, role, last_turn_status FROM threads WHERE account_id = ? AND thread_id = ?",
      ["acc-1", threadId],
    ))!;

  it("mặc định Zalo, kênh = số; thread web ghi wp + site, không đổi ở tin sau", async () => {
    await threads.recordThreadActivity(activity("tree-zalo"));
    assert.deepEqual({ ...(await read("tree-zalo")) }, { platform: "zalo", channel_ref: "acc-1", role: "customer", last_turn_status: null });
    await threads.recordThreadActivity({ ...activity("web:gpt:9"), platform: "wp", channelRef: "ci_site" });
    await threads.recordThreadActivity({ ...activity("web:gpt:9"), platform: "zalo", channelRef: "khac" });
    const w = await read("web:gpt:9");
    assert.equal(w.platform, "wp");
    assert.equal(w.channel_ref, "ci_site");
  });

  it("dòng tạo trước với kênh rỗng được điền một lần", async () => {
    const db = (await import("../db/index.js")).getDb();
    await db.run("INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, summary, channel_ref) VALUES (0, 'acc-1', 'web:twinchat:1', 0, '', 0, '', '')");
    await threads.recordThreadActivity({ ...activity("web:twinchat:1"), platform: "wp", channelRef: "ci_site" });
    const w = await read("web:twinchat:1");
    assert.equal(w.platform, "wp");
    assert.equal(w.channel_ref, "ci_site");
  });

  it("markThreadTurn ghi kết quả + vai; vai bỏ trống giữ vai cũ; vai lạ bị bỏ qua", async () => {
    await threads.recordThreadActivity(activity("tree-turn"));
    await threads.markThreadTurn("acc-1", "tree-turn", { status: "ok", role: "owner" });
    assert.equal((await read("tree-turn")).role, "owner");
    await threads.markThreadTurn("acc-1", "tree-turn", { status: "error" });
    const r = await read("tree-turn");
    assert.equal(r.role, "owner");
    assert.equal(r.last_turn_status, "error");
    await threads.markThreadTurn("acc-1", "tree-turn", { status: "blocked", role: "admin" });
    assert.equal((await read("tree-turn")).role, "owner");
    await threads.markThreadTurn("acc-1", "khong-co", { status: "ok" }); // không ném khi thread chưa có
  });
});
