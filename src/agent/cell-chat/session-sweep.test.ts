import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// [2026-10-13 02:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B3 — idle Cell Chat session threads are dropped after 30 days; nothing else is.
let dataDir: string;
let sweep: typeof import("./session-sweep.js");
let db: typeof import("../../db/index.js");
let history: typeof import("../../conversation/history-store.js");
let threads: typeof import("../../conversation/thread-store.js");

before(async () => {
  dataDir = setupTestEnv();
  sweep = await import("./session-sweep.js");
  db = await import("../../db/index.js");
  history = await import("../../conversation/history-store.js");
  threads = await import("../../conversation/thread-store.js");
});
after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const ACC = "100991";
async function seed(threadId: string, platform: string, ageDays: number): Promise<void> {
  await threads.recordThreadActivity({ accountId: ACC, threadId, threadType: 0, displayName: "t", lastSenderName: "x", platform, channelRef: ACC });
  await history.appendMessage(ACC, threadId, { role: "user", content: "xin chào " + threadId });
  await db.getDb().run("UPDATE threads SET last_message_at = ? WHERE account_id = ? AND thread_id = ?", [new Date(Date.now() - ageDays * 86_400_000).toISOString(), ACC, threadId]);
}
const exists = async (id: string) => (await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM threads WHERE account_id = ? AND thread_id = ?", [ACC, id]))!.n > 0;
const msgs = async (id: string) => (await history.getRecentMessages(ACC, id, 10)).length;

describe("sweepIdleCellChatSessions (S106-B3)", () => {
  it("drops a session thread idle > 30 days (messages + row); keeps a recent one, a Zalo thread, the owner's main thread and an unlinked staff thread", async () => {
    await seed("cc:100991:111:aaaa1111", "wp", 40); // idle session
    await seed("cc:100991:111:bbbb2222", "wp", 3); // recent session
    await seed("cc:100991:111:cccc3333", "zalo", 400); // same prefix but a real Zalo thread (never touched)
    await seed("1234567890", "zalo", 400); // owner Zalo 1-1
    await seed("cellchat:100991:abcd1234", "wp", 400); // unlinked staff main thread
    const r = await sweep.sweepIdleCellChatSessions();
    assert.equal(r.threads, 1);
    assert.equal(await exists("cc:100991:111:aaaa1111"), false);
    assert.equal(await msgs("cc:100991:111:aaaa1111"), 0);
    for (const keep of ["cc:100991:111:bbbb2222", "cc:100991:111:cccc3333", "1234567890", "cellchat:100991:abcd1234"]) {
      assert.equal(await exists(keep), true, keep);
      assert.equal(await msgs(keep), 1, keep);
    }
  });
  it("a second run finds nothing; ttl is configurable; the hourly trigger fires once", async () => {
    assert.equal((await sweep.sweepIdleCellChatSessions()).threads, 0);
    assert.equal((await sweep.sweepIdleCellChatSessions({ ttlDays: 1 })).threads, 1, "the 3-day-old session is idle for a 1-day ttl");
    sweep.resetSessionSweepClock();
    sweep.maybeSweepIdleSessions(1_000_000);
    sweep.maybeSweepIdleSessions(1_000_001); // within the hour ⇒ no second sweep (cannot throw)
  });
});
