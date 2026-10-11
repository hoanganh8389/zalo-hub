import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { s85Body } from "../s85-fixture.js";
import { dayKey } from "../usage/day-key.js";
import type { TenantSnapshot } from "../entitlement/schema.js";

let dataDir: string;
let database: typeof import("../../conversation/database.js");
let db: typeof import("../../db/index.js");
let tenantStore: typeof import("../../tenant/tenant-store.js");
let accountStore: typeof import("../../config/account-store.js");
let entitlement: typeof import("../entitlement/store.js");
let counters: typeof import("../usage/counters.js");
let evaluator: typeof import("./evaluator.js");
let botTimeZone: () => string;
let schema: typeof import("../entitlement/schema.js");

const KEY = 8501;
const ACC = "acc-alert-eval";

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  database = await import("../../conversation/database.js");
  db = await import("../../db/index.js");
  ({ botTimeZone } = await import("../../config/runtime-tuning-settings.js"));
  tenantStore = await import("../../tenant/tenant-store.js");
  accountStore = await import("../../config/account-store.js");
  entitlement = await import("../entitlement/store.js");
  counters = await import("../usage/counters.js");
  evaluator = await import("./evaluator.js");
  schema = await import("../entitlement/schema.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  await db.getDb().exec("DELETE FROM tenant_alerts; DELETE FROM tenant_usage_counters; DELETE FROM tool_usage; DELETE FROM account_presence;");
  counters.resetUnitsCache();
});

function snapV11(patch: Record<string, unknown> = {}): TenantSnapshot {
  return schema.tenantSnapshotSchema.parse({ ...s85Body<Record<string, unknown>>("tenant-snapshot.v11"), key_id: KEY, ...patch });
}

async function alertRows(): Promise<{ id: string; code: string; resolved_at: string | null }[]> {
  return db.getDb().all("SELECT id, code, resolved_at FROM tenant_alerts WHERE tenant_id = ?", [KEY]);
}

describe("evaluateAlerts (Z6, S85-A10) - mở rồi tự đóng", () => {
  it("tool hết quota ngày -> mở zh_tool_quota_reached; quota reset (ngày mới) -> tự đóng", async () => {
    await tenantStore.touchTenant(KEY, "b2i_alert_test");
    await accountStore.createAccount({ id: ACC, label: "Acc cảnh báo", tenantId: KEY });
    await entitlement.putSnapshot(snapV11());

    // Cùng khoá ngày với evaluator (giờ của bot, không phải UTC) - trước đây lệch ⇒ đỏ mỗi ngày 00:00-07:00 giờ VN
    const now = new Date();
    const day = dayKey(now, botTimeZone());
    await db.getDb().run(
      "INSERT INTO tenant_usage_counters (tenant_id, day, tool, units, requests, errors) VALUES (?, ?, ?, ?, ?, ?)",
      [KEY, day, "create_image", 999, 5, 0],
    );

    await evaluator.evaluateAlerts(now);
    let rows = await alertRows();
    const quota = rows.find((r) => r.code === "zh_tool_quota_reached");
    assert.ok(quota, "phải mở cảnh báo hết quota");
    assert.equal(quota!.resolved_at, null);

    // Đưa units về dưới hạn mức (mô phỏng đã sang ngày mới) -> đánh giá lại phải đóng
    await db.getDb().run(
      "UPDATE tenant_usage_counters SET units = 0 WHERE tenant_id = ? AND day = ? AND tool = ?",
      [KEY, day, "create_image"],
    );
    await evaluator.evaluateAlerts(now);
    rows = await alertRows();
    const quotaAfter = rows.find((r) => r.code === "zh_tool_quota_reached");
    assert.ok(quotaAfter!.resolved_at, "phải tự đóng khi hết điều kiện");
  });

  it("số mất kết nối > 10 phút -> mở zh_account_disconnected critical; nối lại -> tự đóng", async () => {
    const acc = "acc-alert-eval-2";
    await tenantStore.touchTenant(KEY, "b2i_alert_test2");
    await accountStore.createAccount({ id: acc, label: "Acc cảnh báo 2", tenantId: KEY });
    await accountStore.setAccountStatus(acc, "expired");
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    await db.getDb().run("UPDATE account_presence SET since = ? WHERE account_id = ? AND until IS NULL", [since, acc]);

    await evaluator.evaluateAlerts(new Date());
    let rows = await alertRows();
    const disc = rows.find((r) => r.code === "zh_account_disconnected");
    assert.ok(disc, "phải mở cảnh báo mất kết nối");
    assert.equal(disc!.resolved_at, null);

    await accountStore.setAccountStatus(acc, "connected");
    await evaluator.evaluateAlerts(new Date());
    rows = await alertRows();
    const discAfter = rows.find((r) => r.code === "zh_account_disconnected");
    assert.ok(discAfter!.resolved_at, "phải tự đóng khi nối lại");
  });

  it("tenant suspended -> không đánh giá, không ghi cảnh báo nào", async () => {
    const KEY2 = 8502;
    await tenantStore.touchTenant(KEY2, "b2i_alert_suspended");
    await tenantStore.setTenantStatus(KEY2, "suspended");
    await accountStore.createAccount({ id: "acc-suspended", label: "Acc suspended", tenantId: KEY2 });
    await accountStore.setAccountStatus("acc-suspended", "expired");

    await evaluator.evaluateAlerts(new Date());
    const rows = await db.getDb().all("SELECT id FROM tenant_alerts WHERE tenant_id = ?", [KEY2]);
    assert.equal(rows.length, 0);
  });
});
