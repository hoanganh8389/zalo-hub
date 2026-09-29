import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let ts: typeof import("./tenant-store.js");

before(async () => {
  dataDir = setupTestEnv();
  ts = await import("./tenant-store.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tenant-store", () => {
  it("touchTenant tạo dòng active với client instance, version 0", async () => {
    assert.equal(await ts.getTenant(11), null);
    const t = await ts.touchTenant(11, "b2i_a");
    assert.ok(t);
    assert.equal(t!.keyId, 11);
    assert.equal(t!.clientInstanceId, "b2i_a");
    assert.equal(t!.status, "active");
    assert.equal(t!.callbackUrl, "");
    assert.equal(t!.configVersion, 0);
    assert.equal(t!.configAppliedAt, null);
    assert.equal(t!.createdAt, t!.updatedAt);
  });

  it("touch lại: client instance rỗng giữ cũ, khác thì cập nhật; updated_at tiến", async () => {
    const t1 = (await ts.touchTenant(11, ""))!;
    assert.equal(t1.clientInstanceId, "b2i_a");
    await new Promise((r) => setTimeout(r, 5));
    const t2 = (await ts.touchTenant(11, "b2i_b"))!;
    assert.equal(t2.clientInstanceId, "b2i_b");
    assert.ok(t2.updatedAt >= t1.updatedAt);
    assert.equal(t2.createdAt, t1.createdAt);
  });

  it("setTenantCallbackUrl / setTenantStatus", async () => {
    await ts.setTenantCallbackUrl(11, "https://site/wp-json/x");
    assert.equal((await ts.getTenant(11))!.callbackUrl, "https://site/wp-json/x");
    await ts.setTenantStatus(11, "suspended");
    assert.equal((await ts.getTenant(11))!.status, "suspended");
    // suspended vẫn touch được (middleware chưa chặn suspended)
    assert.equal((await ts.touchTenant(11, "b2i_c"))!.status, "suspended");
    await ts.setTenantStatus(11, "active");
  });

  it("advanceConfigVersion chỉ tiến, không lùi/bằng; tenant chưa có ⇒ false", async () => {
    assert.equal(await ts.advanceConfigVersion(11, 3), true);
    let t = (await ts.getTenant(11))!;
    assert.equal(t.configVersion, 3);
    assert.ok(t.configAppliedAt);
    assert.equal(await ts.advanceConfigVersion(11, 3), false);
    assert.equal(await ts.advanceConfigVersion(11, 2), false);
    assert.equal((await ts.getTenant(11))!.configVersion, 3);
    assert.equal(await ts.advanceConfigVersion(11, 10), true);
    t = (await ts.getTenant(11))!;
    assert.equal(t.configVersion, 10);
    assert.equal(await ts.advanceConfigVersion(404, 1), false);
  });

  it("tenant deleted: touch trả null và KHÔNG hồi sinh, không đổi client instance", async () => {
    await ts.touchTenant(12, "b2i_x");
    await ts.setTenantStatus(12, "deleted");
    assert.equal(await ts.touchTenant(12, "b2i_moi"), null);
    const t = (await ts.getTenant(12))!;
    assert.equal(t.status, "deleted");
    assert.equal(t.clientInstanceId, "b2i_x");
  });

  it("status lạ trong DB rơi về active; listTenants sắp theo key_id", async () => {
    const { getDb } = await import("../db/index.js");
    await getDb().run("UPDATE tenants SET status = 'la' WHERE key_id = 11");
    assert.equal((await ts.getTenant(11))!.status, "active");
    await ts.touchTenant(5, "");
    assert.deepEqual((await ts.listTenants()).map((t) => t.keyId), [5, 11, 12]);
  });
});
