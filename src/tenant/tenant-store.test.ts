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

  // [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — site host from the Hub rides touchTenant's one upsert
  it('bizcitySiteHostOf: hostname only, lowercase, no www., must have a dot', () => {
    assert.equal(ts.bizcitySiteHostOf('Shop-Huong.VN'), 'shop-huong.vn');
    assert.equal(ts.bizcitySiteHostOf(' www.shop-huong.vn '), 'shop-huong.vn');
    for (const bad of ['', 'localhost', 'https://shop.vn', 'shop.vn/path', 'shop .vn', 'aé.vn', '.vn', 'shop.', 'a..vn', 'x'.repeat(260) + '.vn', undefined, null]) {
      assert.equal(ts.bizcitySiteHostOf(bad as string), '', String(bad));
    }
  });

  it('touchTenant(siteHost): stored as https://<host>, empty/bad keeps the old, deleted untouched', async () => {
    assert.equal((await ts.touchTenant(21, 'b2i_s', 'www.Shop-Huong.vn'))!.callbackUrl, 'https://shop-huong.vn');
    assert.equal((await ts.touchTenant(21, 'b2i_s'))!.callbackUrl, 'https://shop-huong.vn');
    assert.equal((await ts.touchTenant(21, 'b2i_s', 'not a host'))!.callbackUrl, 'https://shop-huong.vn');
    // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — chế độ off giữ hành vi cũ (domain mới nhất thắng); warn / enforce giữ domain đã ghim (test bên dưới)
    assert.equal((await ts.touchTenant(21, 'b2i_s', 'moi.vn', 'off'))!.callbackUrl, 'https://moi.vn');
    await ts.touchTenant(22, 'b2i_d', 'cu.vn');
    await ts.setTenantStatus(22, 'deleted');
    assert.equal(await ts.touchTenant(22, 'b2i_d', 'la.vn'), null);
    assert.equal((await ts.getTenant(22))!.callbackUrl, 'https://cu.vn');
  });

  // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — một khoá một domain
  it("touchTenantPinned: domain đầu tiên được ghim; domain lạ KHÔNG ghi đè (warn / enforce); www. không tính; xoá ghim thì ghim domain mới", async () => {
    const t1 = await ts.touchTenantPinned(31, "b2i_p", "www.Shop-A.vn", "warn");
    assert.deepEqual([t1.pin, t1.pinnedHost, t1.seenHost], ["pinned", "", "shop-a.vn"]);
    assert.equal(t1.tenant!.callbackUrl, "https://shop-a.vn");
    const t2 = await ts.touchTenantPinned(31, "b2i_p", "shop-a.vn", "warn");
    assert.equal(t2.pin, "ok");
    const t3 = await ts.touchTenantPinned(31, "b2i_p", "staging.shop-a.vn", "warn");
    assert.deepEqual([t3.pin, t3.pinnedHost, t3.seenHost], ["mismatch", "shop-a.vn", "staging.shop-a.vn"]);
    assert.equal(t3.tenant!.callbackUrl, "https://shop-a.vn", "domain lạ không ghi đè");
    assert.equal((await ts.touchTenantPinned(31, "b2i_p", "shop-b.vn", "enforce")).pin, "mismatch");
    assert.equal((await ts.getTenant(31))!.callbackUrl, "https://shop-a.vn");
    assert.equal((await ts.touchTenantPinned(31, "b2i_p", "", "enforce")).pin, "none", "không có header ⇒ không so");
    assert.equal((await ts.touchTenantPinned(31, "b2i_p", "not a host", "enforce")).pin, "none");
    await ts.clearTenantPin(31);
    const t4 = await ts.touchTenantPinned(31, "b2i_p", "shop-b.vn", "enforce");
    assert.deepEqual([t4.pin, t4.tenant!.callbackUrl], ["pinned", "https://shop-b.vn"]);
  });

  it("chế độ mặc định của cell là warn (log, không từ chối) và touchTenant dùng nó", async () => {
    const { env } = await import("../config/env.js");
    assert.equal(env.TENANT_DOMAIN_PIN, "warn");
    await ts.touchTenant(32, "b2i_w", "one.vn");
    assert.equal((await ts.touchTenant(32, "b2i_w", "two.vn"))!.callbackUrl, "https://one.vn");
  });

  it("status lạ trong DB rơi về active; listTenants sắp theo key_id", async () => {
    const { getDb } = await import("../db/index.js");
    await getDb().run("UPDATE tenants SET status = 'la' WHERE key_id = 11");
    assert.equal((await ts.getTenant(11))!.status, "active");
    await ts.touchTenant(5, "");
    assert.deepEqual((await ts.listTenants()).map((t) => t.keyId), [5, 11, 12, 21, 22, 31, 32]);
  });
});
