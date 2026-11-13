// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0/LC1 — T111-LC-1/2/4/6 (test, not shipped logic)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let at: typeof import("./after-turn.js");
let store: typeof import("./memory-ladder-store.js");
let database: typeof import("./database.js");
const ACC = "1722222222222";
const ACC_B = "1733333333333";
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dataDir = setupTestEnv({});
  at = await import("./after-turn.js");
  store = await import("./memory-ladder-store.js");
  database = await import("./database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bizcityAfterTurn", () => {
  it("T111-LC-1: dấu vết người + tóm tắt đều chạy, nền, không ném", async () => {
    const calls: string[] = [];
    at.bizcityAfterTurn({ accountId: ACC, threadId: "messenger:p1:u1", platform: "messenger", role: "customer", personKey: store.bizcityPersonKeyOf({ platform: "messenger", platformUid: "p1:u1" }), personName: "Lan", summarize: async (a, t) => void calls.push(`${a}|${t}`) });
    await wait();
    assert.deepEqual(calls, [`${ACC}|messenger:p1:u1`]);
    const row = await store.bizcityGetSummary(ACC, "person", "messenger:p1:u1");
    assert.match(row?.summary ?? "", /Tên gọi: Lan/);
    assert.match(row?.summary ?? "", /kênh đã gặp: messenger/);
  });

  it("T111-LC-2: lỗi ở móc tóm tắt không ném và không chặn dấu vết người", async () => {
    assert.doesNotThrow(() => at.bizcityAfterTurn({ accountId: ACC, threadId: "t", platform: "messenger", role: "customer", personKey: "messenger:x", summarize: async () => { throw new Error("boom"); } }));
    await wait();
    assert.ok(await store.bizcityGetSummary(ACC, "person", "messenger:x"));
  });

  it("thiếu personKey ⇒ không ghi dấu vết", async () => {
    at.bizcityAfterTurn({ accountId: ACC, threadId: "t2", platform: "messenger", role: "customer", summarize: async () => undefined });
    await wait();
    assert.equal(await store.bizcityGetSummary(ACC, "person", ""), null);
  });

  it("T111-LC-6: cùng khóa người ở hai tài khoản (hai tenant) không chung dấu vết", async () => {
    at.bizcityAfterTurnPersonTrace({ accountId: ACC_B, personKey: "messenger:same", personName: "Khách B", role: "customer", platform: "messenger" });
    at.bizcityAfterTurnPersonTrace({ accountId: ACC, personKey: "messenger:same", personName: "Khách A", role: "customer", platform: "messenger" });
    await wait();
    assert.match((await store.bizcityGetSummary(ACC_B, "person", "messenger:same"))?.summary ?? "", /Khách B/);
    assert.match((await store.bizcityGetSummary(ACC, "person", "messenger:same"))?.summary ?? "", /Khách A/);
  });
});

describe("bizcityHistoryWindow (T111-LC-4)", () => {
  it("là HISTORY_CONTEXT_LIMIT mặc định 20, không phải 40", () => {
    assert.equal(at.bizcityHistoryWindow(ACC), 20);
  });
});
