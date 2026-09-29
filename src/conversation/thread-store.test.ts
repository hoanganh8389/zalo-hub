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
