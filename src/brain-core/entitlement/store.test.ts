import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { s81Body } from "../s81-fixture.js";
import type { TenantSnapshot } from "./schema.js";

let dataDir: string;
let store: typeof import("./store.js");
let schema: typeof import("./schema.js");
let spend: typeof import("./spend-counter.js");

const NOW = Date.parse("2026-09-27T13:00:00Z");

function snap(patch: Partial<TenantSnapshot> = {}): TenantSnapshot {
  return schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), ...patch });
}

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./store.js");
  schema = await import("./schema.js");
  spend = await import("./spend-counter.js");
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  await store.deleteSnapshot(123);
  store.resetSnapshotCache();
  spend.resetSpendCounters();
});

describe("entitlement store (A2.2) + spend counter (A2.5)", () => {
  it("fixture put hợp lệ theo schema; stale.json cũng hợp lệ", () => {
    assert.ok(schema.tenantSnapshotSchema.safeParse(s81Body<Record<string, unknown>>("tenant-snapshot.put")).success);
    assert.ok(schema.tenantSnapshotSchema.safeParse(s81Body("tenant-snapshot.put.stale")).success);
    assert.equal(schema.tenantSnapshotSchema.safeParse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), contract: "x/1" }).success, false);
  });

  it("put mới ⇒ applied; put stale sau đó ⇒ applied:false reason:stale, bản giữ không đổi", async () => {
    assert.deepEqual(await store.putSnapshot(snap()), { applied: true });
    const stale = schema.tenantSnapshotSchema.parse(s81Body("tenant-snapshot.put.stale"));
    assert.deepEqual(await store.putSnapshot(stale), { applied: false, reason: "stale" });
    store.resetSnapshotCache();
    const held = await store.getSnapshot(123);
    assert.equal(held?.allowed, true);
    assert.equal(held?.updated_at, "2026-09-27T12:00:00Z");
    // cùng updated_at cũng là stale (idempotent)
    assert.deepEqual(await store.putSnapshot(snap()), { applied: false, reason: "stale" });
  });

  it("evaluate: thiếu / hết hạn / allowed:false / exhausted / ok", async () => {
    assert.deepEqual(await store.evaluate(123, NOW), { ok: false, reason: "snapshot_missing" });
    await store.putSnapshot(snap());
    assert.equal((await store.evaluate(123, NOW)).ok, true);
    assert.deepEqual(
      (await store.evaluate(123, Date.parse("2026-09-29T00:00:00Z"))) as { ok: boolean; reason: string },
      { ok: false, reason: "snapshot_expired", snapshot: await store.getSnapshot(123) },
    );
    await store.putSnapshot(snap({ allowed: false, reason: "plan_expired", updated_at: "2026-09-27T12:10:00Z" }));
    assert.equal((await store.evaluate(123, NOW) as { reason: string }).reason, "plan_expired");
    await store.putSnapshot(snap({ allowed: false, reason: "", updated_at: "2026-09-27T12:20:00Z" }));
    assert.equal((await store.evaluate(123, NOW) as { reason: string }).reason, "entitlement_denied");
    await store.putSnapshot(snap({ budget: { state: "exhausted", remaining_usd: 0 }, updated_at: "2026-09-27T12:30:00Z" }));
    assert.equal((await store.evaluate(123, NOW) as { reason: string }).reason, "budget_exhausted");
  });

  it("A2.5: chi tiêu cục bộ vượt remaining_usd ⇒ budget_exhausted; snapshot mới đếm lại từ 0", async () => {
    await store.putSnapshot(snap()); // remaining 0.82
    spend.addSpend(123, 0.5);
    assert.equal((await store.evaluate(123, NOW)).ok, true);
    spend.addSpend(123, 0.4);
    assert.equal((await store.evaluate(123, NOW) as { reason: string }).reason, "budget_exhausted");
    await store.putSnapshot(snap({ updated_at: "2026-09-27T12:40:00Z" }));
    assert.equal((await store.evaluate(123, NOW)).ok, true);
    assert.equal(spend.spentSince(123, "2026-09-27T12:40:00Z"), 0);
  });

  it("peek đồng bộ sau khi get; delete ⇒ missing; tenant 0 không có snapshot", async () => {
    assert.equal(store.peekSnapshot(123), null);
    await store.putSnapshot(snap());
    store.resetSnapshotCache();
    assert.equal(store.peekSnapshot(123), null);
    await store.getSnapshot(123);
    assert.equal(store.peekSnapshot(123)?.key.domain, "tenant.example");
    assert.equal(await store.countSnapshots(), 1);
    assert.equal(await store.deleteSnapshot(123), true);
    assert.equal(await store.deleteSnapshot(123), false);
    assert.equal((await store.evaluate(123, NOW) as { reason: string }).reason, "snapshot_missing");
    assert.equal(await store.getSnapshot(0), null);
  });
});
