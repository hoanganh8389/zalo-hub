import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * `tenant-registry` = bản đồ account → tenant trong bộ nhớ. Kiểm nạp từ DB,
 * write-through (set/forget) và `requireTenantOf` FAIL-CLOSED: account không
 * thuộc tenant nào (0 hoặc không biết) ⇒ ném, không bao giờ trả 0 êm.
 */
let dataDir: string;
let reg: typeof import("../tenant/tenant-registry.js");
let db: typeof import("./index.js");

before(async () => {
  dataDir = setupTestEnv();
  reg = await import("../tenant/tenant-registry.js");
  db = await import("./index.js");
  const now = db.nowIso();
  for (const [id, tenant] of [
    ["acc-t1", 1],
    ["acc-t1b", 1],
    ["acc-t2", 2],
    ["acc-local", 0],
  ] as const) {
    await db.getDb().run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", [
      id,
      id,
      "agent-x",
      tenant,
      now,
    ]);
  }
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tenant-registry", () => {
  it("load: đọc accounts từ DB; tenantIdOf trả đúng, account lạ = 0", async () => {
    await reg.loadTenantRegistry(db.getDb());
    assert.equal(reg.tenantIdOf("acc-t1"), 1);
    assert.equal(reg.tenantIdOf("acc-t2"), 2);
    assert.equal(reg.tenantIdOf("acc-local"), 0);
    assert.equal(reg.tenantIdOf("khong-co"), 0);
  });

  it("requireTenantOf fail-closed: tenant 0 và account lạ đều ném", () => {
    assert.equal(reg.requireTenantOf("acc-t1"), 1);
    assert.throws(() => reg.requireTenantOf("acc-local"), /không thuộc tenant nào/);
    assert.throws(() => reg.requireTenantOf("khong-co"), /fail-closed/);
  });

  it("accountBelongsToTenant / listAccountIdsOfTenant", () => {
    assert.equal(reg.accountBelongsToTenant("acc-t1", 1), true);
    assert.equal(reg.accountBelongsToTenant("acc-t1", 2), false);
    assert.equal(reg.accountBelongsToTenant("khong-co", 0), false, "account lạ không thuộc cả tenant 0");
    assert.deepEqual(reg.listAccountIdsOfTenant(1).sort(), ["acc-t1", "acc-t1b"]);
    assert.deepEqual(reg.listAccountIdsOfTenant(99), []);
  });

  it("setTenantOf ghi bộ nhớ ngay (write-through từ account-store)", () => {
    reg.setTenantOf("acc-moi", 5);
    assert.equal(reg.tenantIdOf("acc-moi"), 5);
    assert.equal(reg.requireTenantOf("acc-moi"), 5);
    reg.setTenantOf("acc-t2", 3);
    assert.equal(reg.tenantIdOf("acc-t2"), 3);
  });

  it("forgetAccount xoá khỏi bản đồ ⇒ về 0 và requireTenantOf ném", () => {
    reg.forgetAccount("acc-moi");
    assert.equal(reg.tenantIdOf("acc-moi"), 0);
    assert.throws(() => reg.requireTenantOf("acc-moi"));
  });

  it("reset rồi tra: nạp lại đồng bộ từ SQLite (bỏ thay đổi chỉ trong bộ nhớ)", () => {
    reg.resetTenantRegistry();
    // acc-t2 trong DB vẫn là 2 (setTenantOf ở trên chỉ sửa bộ nhớ)
    assert.equal(reg.tenantIdOf("acc-t2"), 2);
    assert.equal(reg.tenantIdOf("acc-t1"), 1);
  });

  it("load lại sau khi DB đổi: bản đồ thay thế hoàn toàn (account bị xoá biến mất)", async () => {
    await db.getDb().run("DELETE FROM accounts WHERE id = ?", ["acc-t1b"]);
    await db.getDb().run("UPDATE accounts SET tenant_id = 4 WHERE id = ?", ["acc-local"]);
    await reg.loadTenantRegistry();
    assert.equal(reg.tenantIdOf("acc-t1b"), 0);
    assert.equal(reg.tenantIdOf("acc-local"), 4);
    assert.deepEqual(reg.listAccountIdsOfTenant(1), ["acc-t1"]);
  });
});
