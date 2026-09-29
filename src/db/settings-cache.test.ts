import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * `settings-cache` = bản sao bộ nhớ của `runtime_settings` + `account_settings`,
 * đọc-ghi-xuyên. Kiểm: ghi qua cache thì DB có; xoá thì cả hai mất; ai đó ghi
 * thẳng DB (tiến trình khác) thì `refreshSettingsCache()` mới thấy.
 */
let dataDir: string;
let sc: typeof import("../config/settings-cache.js");
let db: typeof import("./index.js");

before(async () => {
  dataDir = setupTestEnv();
  sc = await import("../config/settings-cache.js");
  db = await import("./index.js");
  // account_settings chỉ nhận account thật của đúng tenant (migration 004)
  const accounts = await import("../config/account-store.js");
  await accounts.createAccount({ id: "acc-a", label: "a", tenantId: 7 });
  await accounts.createAccount({ id: "acc-b", label: "b", tenantId: 8 });
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("settings-cache", () => {
  it("chưa đặt ⇒ undefined; write ⇒ đọc được ngay và DB có dòng", async () => {
    assert.equal(sc.readSetting("k1"), undefined);
    await sc.writeSetting("k1", "v1");
    assert.equal(sc.readSetting("k1"), "v1");
    const row = await db.getDb().get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = ?", ["k1"]);
    assert.equal(row?.value, "v1");
  });

  it("write lần hai là upsert (ghi đè, không nhân đôi dòng)", async () => {
    await sc.writeSetting("k2", "a");
    await sc.writeSetting("k2", "b");
    assert.equal(sc.readSetting("k2"), "b");
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM runtime_settings WHERE `key` = ?", ["k2"]);
    assert.equal(Number(n?.n), 1);
  });

  it("delete xoá cả cache lẫn DB; xoá khoá không có không lỗi", async () => {
    await sc.writeSetting("k3", "x");
    await sc.deleteSetting("k3");
    assert.equal(sc.readSetting("k3"), undefined);
    assert.equal(await db.getDb().get("SELECT 1 AS x FROM runtime_settings WHERE `key` = ?", ["k3"]), undefined);
    await sc.deleteSetting("khong-co");
  });

  it("refresh: ghi thẳng DB (tiến trình khác) chỉ thấy sau refreshSettingsCache", async () => {
    await db.getDb().run("INSERT INTO runtime_settings (`key`, value, updated_at) VALUES (?, ?, ?)", ["k4", "ngoai", db.nowIso()]);
    assert.equal(sc.readSetting("k4"), undefined);
    await sc.refreshSettingsCache();
    assert.equal(sc.readSetting("k4"), "ngoai");
    // refresh cũng bỏ khoá đã bị xoá ngoài cache
    await db.getDb().run("DELETE FROM runtime_settings WHERE `key` = ?", ["k4"]);
    assert.equal(sc.readSetting("k4"), "ngoai");
    await sc.refreshSettingsCache();
    assert.equal(sc.readSetting("k4"), undefined);
  });

  it("account settings: write/read/list/delete theo account, kèm tenant_id", async () => {
    await sc.writeAccountSetting("acc-a", 7, "SEND_DELAY_MIN_MS", "10");
    await sc.writeAccountSetting("acc-a", 7, "SEND_DELAY_MAX_MS", "20");
    await sc.writeAccountSetting("acc-b", 8, "SEND_DELAY_MIN_MS", "99");
    assert.equal(sc.readAccountSetting("acc-a", "SEND_DELAY_MIN_MS"), "10");
    assert.equal(sc.readAccountSetting("acc-b", "SEND_DELAY_MIN_MS"), "99");
    assert.equal(sc.readAccountSetting("acc-a", "KHONG_CO"), undefined);
    assert.deepEqual(sc.listAccountSettings("acc-a"), { SEND_DELAY_MIN_MS: "10", SEND_DELAY_MAX_MS: "20" });
    assert.deepEqual(sc.listAccountSettings("acc-x"), {});

    const row = await db
      .getDb()
      .get<{ tenant_id: number; value: string }>("SELECT tenant_id, value FROM account_settings WHERE account_id = ? AND `key` = ?", [
        "acc-a",
        "SEND_DELAY_MIN_MS",
      ]);
    assert.equal(Number(row?.tenant_id), 7);
    assert.equal(row?.value, "10");

    // upsert: đổi giá trị; KHÔNG được đổi tenant (tenant thuộc về account, DB cưỡng chế)
    await sc.writeAccountSetting("acc-a", 7, "SEND_DELAY_MIN_MS", "11");
    assert.equal(sc.readAccountSetting("acc-a", "SEND_DELAY_MIN_MS"), "11");
    await assert.rejects(sc.writeAccountSetting("acc-a", 9, "SEND_DELAY_MIN_MS", "12"), /tenant_mismatch:account_settings/);
    assert.equal(sc.readAccountSetting("acc-a", "SEND_DELAY_MIN_MS"), "11", "ghi bị từ chối không làm bẩn cache");

    await sc.deleteAccountSetting("acc-a", "SEND_DELAY_MIN_MS");
    assert.equal(sc.readAccountSetting("acc-a", "SEND_DELAY_MIN_MS"), undefined);
    assert.equal(sc.readAccountSetting("acc-a", "SEND_DELAY_MAX_MS"), "20");

    await sc.deleteAllAccountSettings("acc-a");
    assert.deepEqual(sc.listAccountSettings("acc-a"), {});
    assert.equal(sc.readAccountSetting("acc-b", "SEND_DELAY_MIN_MS"), "99");
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM account_settings WHERE account_id = ?", ["acc-a"]);
    assert.equal(Number(n?.n), 0);
  });

  it("reset rồi đọc: nạp lại đồng bộ từ SQLite (lazy load)", async () => {
    await sc.writeSetting("k5", "con");
    sc.resetSettingsCache();
    // Sau reset, lần đọc đầu tự nạp đồng bộ từ raw SQLite
    assert.equal(sc.readSetting("k5"), "con");
  });

  it("loadSettingsCache(db) nạp từ port truyền vào", async () => {
    await db.getDb().run("INSERT INTO runtime_settings (`key`, value, updated_at) VALUES (?, ?, ?)", ["k6", "port", db.nowIso()]);
    sc.resetSettingsCache();
    await sc.loadSettingsCache(db.getDb());
    assert.equal(sc.readSetting("k6"), "port");
  });
});
