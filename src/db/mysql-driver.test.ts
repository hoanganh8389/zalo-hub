import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Test driver MySQL + vài store chạy với STORE_DRIVER=mysql. CHỈ chạy khi có
 * `ZALOHUB_MYSQL_TEST_URL=mysql://user:pass@host:port/db` (CSDL test riêng,
 * KHÔNG phải zalohub production - test chạy migration và ghi/xoá dòng tiền tố
 * `mtest-`). Không có biến ⇒ skip có thông báo rõ, không giả vờ đã kiểm MySQL.
 *
 * CI: dựng container `mysql:8` rồi export biến này trước `pnpm test`.
 */
const TEST_URL = process.env.ZALOHUB_MYSQL_TEST_URL;
const PREFIX = "mtest-";

function parseUrl(url: string): { host: string; port: string; user: string; password: string; database: string } {
  const u = new URL(url);
  if (u.protocol !== "mysql:") throw new Error("ZALOHUB_MYSQL_TEST_URL phải là mysql://user:pass@host:port/db");
  return {
    host: u.hostname || "127.0.0.1",
    port: u.port || "3306",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ""),
  };
}

if (!TEST_URL) {
  it.skip("MySQL driver: ZALOHUB_MYSQL_TEST_URL chưa đặt (mysql://user:pass@host:port/db) ⇒ bỏ qua - MySQL CHƯA được kiểm ở lần chạy này", () => {});
} else {
  let dataDir: string;
  let db: typeof import("./index.js");
  let mig: typeof import("./migrations/index.js");
  let accounts: typeof import("../config/account-store.js");
  let threads: typeof import("../conversation/thread-store.js");
  let history: typeof import("../conversation/history-store.js");
  let proactive: typeof import("../scheduler/proactive-send-counter-store.js");

  async function donDep(): Promise<void> {
    const d = db.getDb();
    for (const t of ["messages", "threads", "contacts", "agent_turns", "agent_steps", "proactive_send_counters", "outbox"]) {
      await d.run(`DELETE FROM ${t} WHERE account_id LIKE ?`, [`${PREFIX}%`]);
    }
    await d.run("DELETE FROM accounts WHERE id LIKE ?", [`${PREFIX}%`]);
    await d.run("DELETE FROM agents WHERE id LIKE ?", [`${PREFIX}%`]);
    await d.exec("DROP TABLE IF EXISTS mtest_items");
  }

  before(async () => {
    const u = parseUrl(TEST_URL);
    dataDir = setupTestEnv({
      STORE_DRIVER: "mysql",
      MYSQL_HOST: u.host,
      MYSQL_PORT: u.port,
      MYSQL_USER: u.user,
      MYSQL_PASSWORD: u.password,
      MYSQL_DATABASE: u.database,
      MYSQL_SOCKET: "",
      MYSQL_POOL_SIZE: "4",
    });
    db = await import("./index.js");
    mig = await import("./migrations/index.js");
    accounts = await import("../config/account-store.js");
    threads = await import("../conversation/thread-store.js");
    history = await import("../conversation/history-store.js");
    proactive = await import("../scheduler/proactive-send-counter-store.js");
    await db.initDatabase();
    await donDep();
  });

  after(async () => {
    await donDep();
    await db.closeDatabase();
    cleanupTestEnv(dataDir);
  });

  describe("mysql driver (STORE_DRIVER=mysql)", () => {
    it("dialect mysql, ping OK, storeDriver() = mysql, rawSqlite() ném", async () => {
      const d = db.getDb();
      assert.equal(d.dialect, "mysql");
      assert.equal(await d.ping(), true);
      assert.equal(db.storeDriver(), "mysql");
      assert.throws(() => db.rawSqlite(), /chỉ có ở STORE_DRIVER=sqlite/);
    });

    it("migration đã tạo đủ DATA_TABLES + view ro_*; chạy lại không làm gì", async () => {
      const d = db.getDb();
      const rows = await d.all<{ name: string }>(
        "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = DATABASE()",
      );
      const co = new Set(rows.map((r) => r.name));
      for (const t of mig.DATA_TABLES) assert.ok(co.has(t), `thiếu bảng ${t}`);
      for (const v of ["ro_accounts", "ro_usage_7d", "ro_sessions", "ro_schedule", "ro_traces", "ro_outbox"]) assert.ok(co.has(v), `thiếu view ${v}`);
      assert.deepEqual(await mig.runMysqlMigrations(d), []);
      const sm = await d.all<{ name: string; n: number }>("SELECT name, COUNT(*) AS n FROM schema_migrations GROUP BY name");
      assert.equal(sm.length, mig.MIGRATIONS.length);
      for (const r of sm) assert.equal(Number(r.n), 1);
    });

    it("get/all/run/exec + lastInsertId + changes", async () => {
      const d = db.getDb();
      await d.exec(
        "DROP TABLE IF EXISTS mtest_items;\nCREATE TABLE mtest_items (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(64) NOT NULL, n INT NOT NULL DEFAULT 0) ENGINE=InnoDB;\n",
      );
      const r1 = await d.run("INSERT INTO mtest_items (name, n) VALUES (?, ?)", ["a", 1]);
      assert.equal(r1.changes, 1);
      assert.ok(r1.lastInsertId >= 1);
      const r2 = await d.run("INSERT INTO mtest_items (name, n) VALUES (?, ?)", ["b", 2]);
      assert.equal(r2.lastInsertId, r1.lastInsertId + 1);
      const one = await d.get<{ id: number; name: string; n: number }>("SELECT id, name, n FROM mtest_items WHERE id = ?", [r1.lastInsertId]);
      assert.deepEqual({ ...one }, { id: r1.lastInsertId, name: "a", n: 1 });
      assert.equal(await d.get("SELECT 1 AS x FROM mtest_items WHERE id = ?", [-1]), undefined);
      const all = await d.all<{ name: string }>("SELECT name FROM mtest_items ORDER BY id LIMIT ? OFFSET ?", [10, 0]);
      assert.deepEqual(
        all.map((r) => r.name),
        ["a", "b"],
      );
      assert.equal((await d.run("UPDATE mtest_items SET n = n + 1")).changes, 2);
    });

    it("withTx commit và rollback", async () => {
      const d = db.getDb();
      const id = await d.withTx(async (tx) => {
        assert.equal(tx.dialect, "mysql");
        const r = await tx.run("INSERT INTO mtest_items (name) VALUES (?)", ["tx-ok"]);
        return r.lastInsertId;
      });
      assert.ok(await d.get("SELECT 1 AS x FROM mtest_items WHERE id = ?", [id]));

      await assert.rejects(
        d.withTx(async (tx) => {
          await tx.run("INSERT INTO mtest_items (name) VALUES (?)", ["tx-fail"]);
          throw new Error("hỏng");
        }),
        /hỏng/,
      );
      assert.equal(await d.get("SELECT 1 AS x FROM mtest_items WHERE name = ?", ["tx-fail"]), undefined);
    });

    it("account-store: create/get/update/delete + tenant registry", async () => {
      const a = await accounts.createAccount({ id: `${PREFIX}acc-1`, label: "Số test", tenantId: 77 });
      assert.equal(a.tenantId, 77);
      assert.equal(a.enabled, true);
      assert.deepEqual(a.allowlist, { mode: "all", userIds: [] });
      const upd = await accounts.updateAccount(a.id, { enabled: false, allowlist: { mode: "list", userIds: ["u1"] }, mode: "hybrid" });
      assert.equal(upd?.enabled, false);
      assert.deepEqual(upd?.allowlist, { mode: "list", userIds: ["u1"] });
      assert.equal(upd?.mode, "hybrid");
      assert.deepEqual((await accounts.listAccountsOfTenant(77)).map((x) => x.id), [a.id]);
      assert.equal(await accounts.deleteAccount(a.id), true);
      assert.equal(await accounts.getAccount(a.id), null);
    });

    it("thread-store: upsert tăng message_count, giữ tên khi tên mới rỗng, pause", async () => {
      const acc = `${PREFIX}acc-2`;
      await threads.recordThreadActivity({ accountId: acc, threadId: "th-1", threadType: 0, displayName: "Khách", lastSenderName: "Khách" });
      await threads.recordThreadActivity({ accountId: acc, threadId: "th-1", threadType: 0, displayName: "", lastSenderName: "Khách" });
      const rows = await threads.listThreadsForAccount(acc);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.messageCount, 2);
      assert.equal(rows[0]!.displayName, "Khách");
      assert.equal(await threads.isBotEnabled(acc, "th-1"), true);
      assert.equal(await threads.setBotEnabled(acc, "th-1", false), true);
      assert.equal(await threads.isBotEnabled(acc, "th-1"), false);
    });

    it("history-store: appendMessage trả id, getRecentMessages đúng thứ tự, JSON images là chuỗi", async () => {
      const acc = `${PREFIX}acc-3`;
      const id1 = await history.appendMessage(acc, "th-1", { role: "user", content: "một", senderName: "K", senderId: "u1" });
      const id2 = await history.appendMessage(acc, "th-1", { role: "assistant", content: "hai", images: ["media/x.jpg"] });
      assert.ok(id2 > id1);
      const msgs = await history.getRecentMessages(acc, "th-1", 10);
      assert.deepEqual(
        msgs.map((m) => m.content),
        ["một", "hai"],
      );
      assert.deepEqual(msgs[1]!.images, ["media/x.jpg"]);
      const raw = await db.getDb().get<{ images: string }>("SELECT images FROM messages WHERE id = ?", [id2]);
      assert.equal(typeof raw?.images, "string", "jsonStrings: cột JSON trả chuỗi như SQLite");
    });

    it("proactive-send-counter: reserve nguyên tử tới trần, refund kẹp sàn 0", async () => {
      const acc = `${PREFIX}acc-4`;
      assert.equal(await proactive.tryReserveProactiveSlot(acc, "th", "2026-09-26", 2), true);
      assert.equal(await proactive.tryReserveProactiveSlot(acc, "th", "2026-09-26", 2), true);
      assert.equal(await proactive.tryReserveProactiveSlot(acc, "th", "2026-09-26", 2), false, "đủ trần ⇒ CASE giữ nguyên ⇒ changes = 0");
      assert.deepEqual(await proactive.getProactiveCounter(acc, "th", "2026-09-26"), { count: 2, noticeSent: false });
      await proactive.refundProactiveSlot(acc, "th", "2026-09-26");
      assert.equal((await proactive.getProactiveCounter(acc, "th", "2026-09-26")).count, 1);
      assert.equal(await proactive.tryReserveProactiveSlot(acc, "th", "2026-09-26", 2), true);
      assert.equal(await proactive.tryReserveCapNotice(acc, "th", "2026-09-26"), true);
      assert.equal(await proactive.tryReserveCapNotice(acc, "th", "2026-09-26"), false);
      await proactive.refundProactiveSlot(acc, "th", "2026-09-26");
      await proactive.refundProactiveSlot(acc, "th", "2026-09-26");
      await proactive.refundProactiveSlot(acc, "th", "2026-09-26");
      assert.equal((await proactive.getProactiveCounter(acc, "th", "2026-09-26")).count, 0, "GREATEST(0, …) không âm");
    });
  });
}
