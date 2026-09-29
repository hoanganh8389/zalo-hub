import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/** 1c-3 · hàng công bằng theo tenant + circuit breaker LLM. */
let dataDir: string;
let q: typeof import("./tenant-quota.js");

before(async () => {
  dataDir = setupTestEnv({ TENANT_MAX_CONCURRENT_TURNS: "2", LLM_CIRCUIT_FAILURES: "3", LLM_CIRCUIT_OPEN_SECONDS: "10" });
  q = await import("./tenant-quota.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const tick = () => new Promise((r) => setImmediate(r));

describe("acquireTurnSlot (semaphore theo tenant)", () => {
  it("tối đa TENANT_MAX_CONCURRENT_TURNS lượt đồng thời, lượt thứ ba xếp hàng tới khi có suất nhả", async () => {
    q.resetTenantQuota();
    const r1 = await q.acquireTurnSlot(7);
    const r2 = await q.acquireTurnSlot(7);
    let got3 = false;
    const p3 = q.acquireTurnSlot(7).then((r) => {
      got3 = true;
      return r;
    });
    await tick();
    assert.equal(got3, false, "lượt 3 phải chờ");
    assert.deepEqual(q.quotaSnapshot().tenants, [{ tenantId: 7, active: 2, queued: 1, circuitOpen: false }]);
    r1();
    const r3 = await p3;
    assert.equal(got3, true);
    assert.deepEqual(q.quotaSnapshot().tenants[0], { tenantId: 7, active: 2, queued: 0, circuitOpen: false });
    r1(); // nhả hai lần vô hại
    assert.equal(q.quotaSnapshot().tenants[0]!.active, 2);
    r2();
    r3();
    assert.deepEqual(q.quotaSnapshot().tenants, [], "hết lượt ⇒ dọn sem");
  });

  it("thứ tự FIFO: lượt chờ trước được suất trước", async () => {
    q.resetTenantQuota();
    const held = [await q.acquireTurnSlot(8), await q.acquireTurnSlot(8)];
    const order: number[] = [];
    const waiters = [3, 4, 5].map((n) => q.acquireTurnSlot(8).then((r) => (order.push(n), r)));
    await tick();
    assert.equal(q.quotaSnapshot().tenants[0]!.queued, 3);
    held[0]!();
    await tick();
    held[1]!();
    await tick();
    assert.deepEqual(order, [3, 4]);
    const r3 = await waiters[0]!;
    r3();
    await tick();
    assert.deepEqual(order, [3, 4, 5]);
    (await waiters[1]!)();
    (await waiters[2]!)();
  });

  it("tenant độc lập nhau; tenant 0 (cell-local) không giới hạn, không xuất hiện trong snapshot", async () => {
    q.resetTenantQuota();
    const a = [await q.acquireTurnSlot(1), await q.acquireTurnSlot(1)];
    let bDone = false;
    const b = q.acquireTurnSlot(2).then((r) => ((bDone = true), r));
    await tick();
    assert.equal(bDone, true, "tenant 2 không bị tenant 1 chặn");
    for (let i = 0; i < 10; i++) (await q.acquireTurnSlot(0))();
    const zero = q.acquireTurnSlot(0);
    await tick();
    assert.ok(!q.quotaSnapshot().tenants.some((t) => t.tenantId === 0));
    (await zero)();
    a.forEach((r) => r());
    (await b)();
  });
});

describe("circuit breaker LLM theo tenant", () => {
  it("dưới ngưỡng ⇒ đóng; đủ LLM_CIRCUIT_FAILURES lỗi liên tiếp ⇒ mở LLM_CIRCUIT_OPEN_SECONDS", () => {
    q.resetTenantQuota();
    const t0 = 1_000_000;
    q.recordLlmFailure(5, t0);
    q.recordLlmFailure(5, t0);
    assert.doesNotThrow(() => q.assertCircuitClosed(5, t0 + 1));
    q.recordLlmFailure(5, t0);
    assert.throws(
      () => q.assertCircuitClosed(5, t0 + 1),
      (err: unknown) => err instanceof q.LlmCircuitOpenError && err.tenantId === 5 && err.retryAtMs === t0 + 10_000,
    );
    assert.throws(() => q.assertCircuitClosed(5, t0 + 9_999));
    assert.equal(q.quotaSnapshot().tenants.find((t) => t.tenantId === 5)?.circuitOpen, Date.now() < t0 + 10_000);
  });

  it("hết giờ ⇒ half-open cho ĐÚNG MỘT lượt; thành công ⇒ đóng; thất bại ⇒ mở lại", () => {
    q.resetTenantQuota();
    const t0 = 2_000_000;
    for (let i = 0; i < 3; i++) q.recordLlmFailure(9, t0);
    const sau = t0 + 10_000;
    assert.doesNotThrow(() => q.assertCircuitClosed(9, sau), "lượt thử được qua");
    assert.throws(() => q.assertCircuitClosed(9, sau + 1), "lượt thứ hai trong half-open bị chặn");
    q.recordLlmSuccess(9);
    assert.doesNotThrow(() => q.assertCircuitClosed(9, sau + 2));
    assert.ok(!q.quotaSnapshot().tenants.some((t) => t.tenantId === 9), "đóng ⇒ xoá mạch");

    // half-open rồi thất bại ⇒ mở lại ngay (failures đã ≥ ngưỡng)
    for (let i = 0; i < 3; i++) q.recordLlmFailure(9, t0);
    q.assertCircuitClosed(9, sau);
    q.recordLlmFailure(9, sau);
    assert.throws(() => q.assertCircuitClosed(9, sau + 5_000));
    assert.throws(() => q.assertCircuitClosed(9, sau + 9_999));
    assert.doesNotThrow(() => q.assertCircuitClosed(9, sau + 10_000));
  });

  it("thành công xoá đếm lỗi lẻ; tenant 0 không bao giờ bị mạch", () => {
    q.resetTenantQuota();
    q.recordLlmFailure(4);
    q.recordLlmFailure(4);
    q.recordLlmSuccess(4);
    q.recordLlmFailure(4);
    q.recordLlmFailure(4);
    assert.doesNotThrow(() => q.assertCircuitClosed(4));
    for (let i = 0; i < 20; i++) q.recordLlmFailure(0);
    assert.doesNotThrow(() => q.assertCircuitClosed(0));
    assert.doesNotThrow(() => q.assertCircuitClosed(-1));
    assert.deepEqual(q.quotaSnapshot().tenants.map((t) => t.tenantId), [4]);
  });

  it("LlmCircuitOpenError có tên và message rõ", () => {
    const e = new q.LlmCircuitOpenError(3, 123);
    assert.equal(e.name, "LlmCircuitOpenError");
    assert.match(e.message, /tenant 3/);
    assert.ok(e instanceof Error);
  });
});
