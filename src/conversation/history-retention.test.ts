import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * D-ZA-3 (doc 23 §4.2): account của TENANT giữ cửa sổ ngắn 20-200 tin, chỉ xoá
 * tin đã tóm tắt (trần cứng khi bộ tóm tắt hỏng), TTL 14 ngày; account đơn chủ
 * (tenant 0) giữ hành vi HISTORY_MAX_MESSAGES_PER_THREAD cũ.
 *
 * MUTATION CHECK (chỉ trên bản sao riêng): bỏ `Math.min(beyond, coversTo)` (xoá
 * luôn tới `beyond`) ⇒ test "chưa tóm tắt thì không xoá" đỏ; bỏ nhánh
 * `tenantIdOf <= 0` ⇒ test đơn chủ đỏ; đổi TTL sang so mốc id ⇒ test tin nhập cũ đỏ.
 */
let dataDir: string;
let store: typeof import("./history-store.js");
let ret: typeof import("./history-retention.js");
let db: typeof import("../db/index.js");
let settings: typeof import("../config/settings-cache.js");

const T = "acc-tenant";
const LOCAL = "acc-local";

before(async () => {
  dataDir = setupTestEnv({ HISTORY_MAX_MESSAGES_PER_THREAD: "25", HISTORY_CONTEXT_LIMIT: "20", SUMMARY_TRIGGER_MESSAGES: "10" });
  db = await import("../db/index.js");
  const now = new Date().toISOString();
  await db.getDb().run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", [T, "Số tenant", "t7:default", 7, now]);
  await db.getDb().run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", [LOCAL, "Số local", "agent-cu", 0, now]);
  const reg = await import("../tenant/tenant-registry.js");
  await reg.loadTenantRegistry();
  store = await import("./history-store.js");
  ret = await import("./history-retention.js");
  settings = await import("../config/settings-cache.js");
});

after(async () => {
  await store.closeHistoryStore();
  cleanupTestEnv(dataDir);
});

async function fill(acc: string, thread: string, n: number, from = 0): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) ids.push(await store.appendMessage(acc, thread, { role: "user", content: `tin ${from + i}` }));
  return ids;
}
const count = async (acc: string, thread: string) =>
  Number((await db.getDb().get<{ c: number }>("SELECT COUNT(*) AS c FROM messages WHERE account_id = ? AND thread_id = ?", [acc, thread]))!.c);
async function summarise(acc: string, thread: string, coversTo: number) {
  await db.getDb().run(
    "INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, summary, summary_covers_to_message_id) VALUES (?, ?, ?, 0, ?, 0, ?, ?)",
    [acc === T ? 7 : 0, acc, thread, "t", "tóm tắt", coversTo],
  ).catch(async () => {
    await db.getDb().run("UPDATE threads SET summary = ?, summary_covers_to_message_id = ? WHERE account_id = ? AND thread_id = ?", ["tóm tắt", coversTo, acc, thread]);
  });
}

describe("D-ZA-3 cửa sổ lịch sử của tenant", () => {
  it("history_limit kẹp [20, 200]", async () => {
    assert.equal(ret.tenantHistoryKeep(T), 20);
    await settings.writeAccountSetting(T, 7, "tuning_HISTORY_CONTEXT_LIMIT", "5");
    assert.equal(ret.tenantHistoryKeep(T), 20, "dưới 20 ⇒ 20");
    await settings.writeAccountSetting(T, 7, "tuning_HISTORY_CONTEXT_LIMIT", "150");
    assert.equal(ret.tenantHistoryKeep(T), 150);
    await settings.writeAccountSetting(T, 7, "tuning_HISTORY_CONTEXT_LIMIT", "20");
  });

  it("tin ngoài cửa sổ nhưng CHƯA tóm tắt thì không xoá (không mất mạch chuyện)", async () => {
    await fill(T, "t-chua", 35);
    assert.equal(await count(T, "t-chua"), 35);
  });

  it("đã tóm tắt ⇒ chỉ xoá phần đã được gộp, giữ đúng cửa sổ", async () => {
    const ids = await fill(T, "t-da", 30);
    await summarise(T, "t-da", ids[5]!); // bản tóm tắt phủ tới tin thứ 6
    await fill(T, "t-da", 1, 30);
    assert.equal(await count(T, "t-da"), 31 - 6, "chỉ 6 tin đã tóm tắt bị xoá");
    await summarise(T, "t-da", ids[29]!);
    await fill(T, "t-da", 1, 31);
    assert.equal(await count(T, "t-da"), 20, "tóm tắt phủ hết ⇒ còn đúng 20 tin gần nhất");
  });

  it("bộ tóm tắt hỏng: trần cứng = giữ + 2 × SUMMARY_TRIGGER_MESSAGES", async () => {
    await fill(T, "t-hong", 60);
    assert.equal(await count(T, "t-hong"), 20 + 2 * 10);
  });

  it("account đơn chủ (tenant 0) giữ HISTORY_MAX_MESSAGES_PER_THREAD như cũ", async () => {
    await fill(LOCAL, "t-local", 40);
    assert.equal(await count(LOCAL, "t-local"), 25);
  });
});

describe("D-ZA-3 TTL", () => {
  it("xoá tin tenant quá HISTORY_RETENTION_DAYS theo created_at (kể cả tin nhập id mới) + xoá tóm tắt hội thoại im lặng; không đụng đơn chủ", async () => {
    const old = new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString();
    await fill(T, "t-ttl", 3);
    const imported = await store.appendMessage(T, "t-ttl", { role: "user", content: "tin nhập từ drain" });
    await db.getDb().run("UPDATE messages SET created_at = ? WHERE account_id = ? AND thread_id = ? AND id <> ?", [old, T, "t-ttl", imported]);
    await db.getDb().run("UPDATE messages SET created_at = ? WHERE id = ?", [old, imported]);
    const fresh = await store.appendMessage(T, "t-ttl", { role: "user", content: "tin mới" });
    await summarise(T, "t-idle", 0);
    await db.getDb().run("UPDATE threads SET last_message_at = ? WHERE account_id = ? AND thread_id = ?", [old, T, "t-idle"]);
    await db.getDb().run("UPDATE messages SET created_at = ? WHERE account_id = ? AND thread_id = ?", [old, LOCAL, "t-local"]);

    const r = await ret.pruneExpiredTenantHistory();
    assert.equal(r.messages >= 4, true, JSON.stringify(r));
    assert.equal(r.summaries, 1);
    const left = await db.getDb().all<{ id: number }>("SELECT id FROM messages WHERE account_id = ? AND thread_id = ?", [T, "t-ttl"]);
    assert.deepEqual(left.map((x) => Number(x.id)), [fresh], "tin nhập cũ (id lớn) cũng bị xoá, tin mới còn");
    assert.equal(await count(LOCAL, "t-local"), 25, "đơn chủ không có TTL");
    const idle = await db.getDb().get<{ summary: string }>("SELECT summary FROM threads WHERE account_id = ? AND thread_id = ?", [T, "t-idle"]);
    assert.equal(idle!.summary, "");
  });

  it("tenant chỉnh được số ngày (account override)", async () => {
    await settings.writeAccountSetting(T, 7, "tuning_HISTORY_RETENTION_DAYS", "30");
    const d20 = new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString();
    const [id] = await fill(T, "t-30", 1);
    await db.getDb().run("UPDATE messages SET created_at = ? WHERE id = ?", [d20, id]);
    await ret.pruneExpiredTenantHistory();
    assert.equal(await count(T, "t-30"), 1, "20 ngày < 30 ngày ⇒ còn");
  });
});
