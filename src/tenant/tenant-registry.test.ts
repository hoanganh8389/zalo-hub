import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let reg: typeof import("./tenant-registry.js");
let store: typeof import("../config/account-store.js");

before(async () => {
  dataDir = setupTestEnv();
  reg = await import("./tenant-registry.js");
  store = await import("../config/account-store.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tenant-registry", () => {
  it("account chưa có ⇒ tenant 0; requireTenantOf ném (fail-closed)", () => {
    assert.equal(reg.tenantIdOf("khong-co"), 0);
    assert.throws(() => reg.requireTenantOf("khong-co"), /fail-closed/);
    assert.equal(reg.accountBelongsToTenant("khong-co", 0), false, "không có trong map ⇒ false kể cả tenant 0");
  });

  it("createAccount/updateAccount/deleteAccount write-through vào registry", async () => {
    await store.createAccount({ id: "r-1", label: "1", tenantId: 111 });
    await store.createAccount({ id: "r-0", label: "local" });
    assert.equal(reg.tenantIdOf("r-1"), 111);
    assert.equal(reg.requireTenantOf("r-1"), 111);
    assert.equal(reg.tenantIdOf("r-0"), 0);
    assert.equal(reg.accountBelongsToTenant("r-0", 0), true);
    assert.equal(reg.accountBelongsToTenant("r-1", 111), true);
    assert.equal(reg.accountBelongsToTenant("r-1", 222), false);
    assert.deepEqual(reg.listAccountIdsOfTenant(111), ["r-1"]);
    // đổi chủ account bị DB từ chối (tenant bất biến) và registry KHÔNG bị đổi theo
    await assert.rejects(store.updateAccount("r-1", { tenantId: 222 }), /tenant_immutable|agent_tenant_mismatch/);
    assert.equal(reg.tenantIdOf("r-1"), 111);
    assert.deepEqual(reg.listAccountIdsOfTenant(111), ["r-1"]);
    await store.deleteAccount("r-1");
    assert.equal(reg.tenantIdOf("r-1"), 0);
  });

  it("setTenantOf/forgetAccount thủ công; reset rồi tra cứu tự nạp lại từ DB (sync)", async () => {
    await store.createAccount({ id: "r-2", label: "2", tenantId: 333 });
    reg.setTenantOf("r-2", 444);
    assert.equal(reg.tenantIdOf("r-2"), 444);
    reg.forgetAccount("r-2");
    assert.equal(reg.tenantIdOf("r-2"), 0);
    reg.resetTenantRegistry();
    assert.equal(reg.tenantIdOf("r-2"), 333, "nạp lại từ accounts.tenant_id");
    assert.equal(reg.tenantIdOf("r-0"), 0);
    assert.deepEqual(reg.listAccountIdsOfTenant(333), ["r-2"]);
  });

  it("loadTenantRegistry (async) thay toàn bộ map", async () => {
    reg.setTenantOf("ma", 9);
    await reg.loadTenantRegistry();
    assert.equal(reg.tenantIdOf("ma"), 0);
    assert.equal(reg.tenantIdOf("r-2"), 333);
  });
});
