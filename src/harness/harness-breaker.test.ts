/**
 * Bizcity Central Brain - test trần + cầu dao harness (PHASE-0.101 S101-B5): một cổng, cầu dao VPS, trần chi phí, câu báo tạm dừng, hàng chờ FIFO,
 * dọn việc dở sau khởi động lại. DB thật (SQLite tạm).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — new test.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let breaker: typeof import("./harness-breaker.js");
let runner: typeof import("./harness-runner.js");
let database: typeof import("../conversation/database.js");
let db: typeof import("../db/index.js");

const T = 7;
const A = "acc_brk";
const NOW = Date.parse("2026-10-11T10:00:00.000Z");
const ready = () => ({ status: "ready" as const, paused_until: null, runner: true, enabled: true });

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./harness-job-store.js");
  breaker = await import("./harness-breaker.js");
  runner = await import("./harness-runner.js");
  database = await import("../conversation/database.js");
  db = await import("../db/index.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  await db.getDb().run("DELETE FROM harness_jobs", []);
  runner.resetHarnessRunnerForTest();
});

async function job(status: string, over: { costUsd?: number; account?: string; finishedAt?: string; mode?: "live" | "dry"; tenant?: number; errorCode?: string } = {}) {
  const j = await store.createHarnessJob({ tenantId: over.tenant ?? T, accountId: over.account ?? A, role: "owner", mode: over.mode ?? "live", kind: "analysis@1", ladder: "3" }, "2026-10-11T09:00:00.000Z");
  if (status !== "queued") await store.finishHarnessJob(j.jobId, { status: status as never, costUsd: over.costUsd ?? 0, errorCode: over.errorCode }, over.finishedAt ?? "2026-10-11T09:30:00.000Z");
  return j;
}

describe("harnessGate — một cổng", () => {
  it("mở khi mọi trần còn, trả quota + chi phí hôm nay", async () => {
    await job("done", { costUsd: 0.4 });
    const g = await breaker.harnessGate(T, A, NOW, { status: ready });
    assert.equal(g.ok, true);
    if (g.ok) {
      assert.deepEqual(g.quota, { used: 1, limit: 10, left: 9 });
      assert.equal(g.cost_today_usd, 0.4);
    }
  });

  it("thứ tự đóng: tắt · ops tắt · tạm dừng · đang có việc · hàng chờ · trần ngày · trần chi phí", async () => {
    const code = async (deps: Record<string, unknown>) => {
      const g = await breaker.harnessGate(T, A, NOW, { status: ready, ...deps } as never);
      return g.ok ? "ok" : g.code;
    };
    assert.equal(await code({ status: () => ({ status: "off", paused_until: null, runner: false, enabled: false }) }), "harness_off");
    assert.equal(await code({ status: () => ({ status: "paused", paused_until: breaker.OPS_PAUSE_FOREVER, runner: true, enabled: true }) }), "ops_paused");
    assert.equal(await code({ pausedUntil: async () => "2026-10-12T09:30:00.000Z" }), "paused");
    assert.equal(await code({ active: async () => true }), "busy");
    assert.equal(await code({ queueDepth: () => ({ running: 1, queued: 3 }) }), "queue_full");
    assert.equal(await code({ countToday: async () => 10 }), "day_cap");
    assert.equal(await code({ costToday: async () => 3 }), "cost_cap");
    assert.equal(await code({ countToday: async () => { throw new Error("db"); } }), "busy", "lỗi đọc sổ ⇒ đóng an toàn");
  });

  it("đọc thật từ sổ: việc đang chạy ⇒ busy; tổng chi phí ≥ 3 USD ⇒ cost_cap; số khác không ảnh hưởng", async () => {
    await job("queued");
    assert.equal((await breaker.harnessGate(T, A, NOW, { status: ready })).ok, false);
    await db.getDb().run("DELETE FROM harness_jobs", []);
    await job("done", { costUsd: 1.6 });
    await job("partial", { costUsd: 1.5 });
    const g = await breaker.harnessGate(T, A, NOW, { status: ready });
    assert.equal(g.ok ? "ok" : g.code, "cost_cap");
    assert.equal((await breaker.harnessGate(T, "acc_other", NOW, { status: ready })).ok, true);
  });
});

describe("onHarnessJobFinished — cầu dao", () => {
  // [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B19 — VPS chỉ ngắt khi lỗi lan ≥ 2 tenant (trước đây một tenant cũng đủ)
  it("5 việc LIVE lỗi trong 1 giờ từ ≥ 2 tenant ⇒ tắt harness tới khi ops bật lại; resume ⇒ ready lại", async () => {
    for (let i = 0; i < 4; i++) await job("failed", { account: `acc_${i}`, tenant: i % 2 === 0 ? T : T + 1 });
    const last = await job("capped", { account: "acc_9", tenant: T + 1 });
    let paused: string | null = "unset";
    const fx = await breaker.onHarnessJobFinished(last.jobId, NOW, { opsPause: (u) => { paused = u; } });
    assert.equal(fx.vps_tripped, true);
    assert.equal(paused, breaker.OPS_PAUSE_FOREVER);
    runner.setHarnessOpsPause(breaker.OPS_PAUSE_FOREVER);
    assert.equal(runner.harnessStatus(NOW).status, "paused");
    breaker.resumeHarnessOps();
    assert.notEqual(runner.harnessStatus(NOW).status, "paused");
  });

  it("4 lỗi chưa đủ; việc thử (dry) không tính; lỗi cũ hơn 1 giờ không tính", async () => {
    for (let i = 0; i < 3; i++) await job("failed", { account: `acc_${i}` });
    await job("failed", { account: "acc_old", finishedAt: "2026-10-11T08:00:00.000Z" });
    await job("failed", { account: "acc_dry", mode: "dry" });
    const last = await job("failed", { account: "acc_4" });
    let called = false;
    const fx = await breaker.onHarnessJobFinished(last.jobId, NOW, { opsPause: () => { called = true; } });
    assert.equal(fx.vps_tripped, false);
    assert.equal(called, false);
  });

  it("3 việc liên tiếp lỗi của một số ⇒ câu báo tạm dừng cho chủ; vượt chi phí/việc ⇒ sự kiện breaker", async () => {
    await job("failed");
    await job("capped");
    const third = await job("failed", { costUsd: 0.9 });
    const fx = await breaker.onHarnessJobFinished(third.jobId, NOW);
    assert.equal(fx.cost_over, true);
    assert.equal(fx.number_paused_until, "2026-10-12T09:30:00.000Z");
    assert.match(fx.owner_notice, /tạm dừng tới 16:30 12\/10\/2026 \(giờ Việt Nam\)/); // 09:30Z = 16:30 giờ VN (reflect: không còn ghi UTC)
    const ev = await store.listHarnessEvents(third.jobId);
    assert.ok(ev.some((e) => e.kind === "breaker" && e.errorCode === "cost_over"));
    const ok = await job("done");
    assert.equal((await breaker.onHarnessJobFinished(ok.jobId, NOW)).owner_notice, "", "việc thành công không báo");
  });

  it("dọn việc dở sau khởi động lại: queued/running ⇒ capped/restart, không chạy lại", async () => {
    const q = await job("queued");
    await job("done");
    assert.equal(await breaker.reapStaleHarnessJobs("2026-10-11T10:00:00.000Z"), 1);
    const after1 = await store.getHarnessJob(q.jobId);
    assert.equal(after1?.status, "capped");
    assert.equal(after1?.errorCode, "restart");
  });
});

describe("hàng chờ FIFO của runner", () => {
  it("HARNESS_CONCURRENCY = 1: việc thứ hai chờ, chạy khi việc đầu xong; hook sau-việc gọi đúng thứ tự", async () => {
    const order: string[] = [];
    const gates: Record<string, () => void> = {};
    runner.setHarnessRunner((j) => new Promise<void>((res) => { order.push(`start:${j.jobId}`); gates[j.jobId] = res; }));
    runner.setHarnessAfterJob(async (j) => { order.push(`after:${j.jobId}`); });
    const a = await job("queued");
    const b = await job("queued", { account: "acc_b" });
    assert.equal(runner.dispatchHarnessJob(a, { prompt: "a", fixtures: null, kind: "analysis@1" }, () => {}), true);
    assert.equal(runner.dispatchHarnessJob(b, { prompt: "b", fixtures: null, kind: "analysis@1" }, () => {}), true);
    assert.deepEqual(runner.harnessQueueDepth(), { running: 1, queued: 1 });
    gates[a.jobId]!();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, [`start:${a.jobId}`, `after:${a.jobId}`, `start:${b.jobId}`]);
    assert.deepEqual(runner.harnessQueueDepth(), { running: 1, queued: 0 });
    gates[b.jobId]!();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(runner.harnessQueueDepth(), { running: 0, queued: 0 });
  });
});

// [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — trần theo tenant: cell là nguồn sự thật (20 việc · 5 USD/ngày mặc định), gói Hub chỉ hạ (R-BCB-12 (d) v1.6.4)
describe("trần theo tenant (S101-B18)", () => {
  const plan = (cap: Record<string, unknown> | undefined) => ({ capabilities: cap === undefined ? {} : { harness_job: cap } }) as never;

  it("resolveHarnessTenantLimits: không gói ⇒ trần cell; gói chỉ hạ, gói cao hơn bị kẹp về cell; allowed:false ⇒ loại", () => {
    assert.deepEqual(breaker.resolveHarnessTenantLimits(null), { jobs_per_day: 20, cost_per_day_usd: 5, source: "cell", plan_excludes: false });
    assert.deepEqual(breaker.resolveHarnessTenantLimits(plan(undefined)), { jobs_per_day: 20, cost_per_day_usd: 5, source: "cell", plan_excludes: false });
    assert.deepEqual(breaker.resolveHarnessTenantLimits(plan({ allowed: true, per_day: 8, cost_per_day_usd: 2 })), { jobs_per_day: 8, cost_per_day_usd: 2, source: "plan", plan_excludes: false });
    assert.deepEqual(breaker.resolveHarnessTenantLimits(plan({ allowed: true, per_day: 500, cost_per_day_usd: 99 })), { jobs_per_day: 20, cost_per_day_usd: 5, source: "plan", plan_excludes: false }, "gói không được nâng quá trần cell");
    assert.deepEqual(breaker.resolveHarnessTenantLimits(plan({ allowed: true, per_day: 6 })), { jobs_per_day: 6, cost_per_day_usd: 5, source: "plan", plan_excludes: false }, "chỉ khai một trần thì trần kia giữ của cell");
    assert.equal(breaker.resolveHarnessTenantLimits(plan({ allowed: false, reason: "plan_excludes_tool" })).plan_excludes, true);
  });

  it("cổng: gói loại ⇒ plan_excludes; chạm trần tenant ⇒ tenant_day_cap / tenant_cost_cap; tenant 0 không đọc gói", async () => {
    const code = async (deps: Record<string, unknown>, tenant = T) => {
      const g = await breaker.harnessGate(tenant, A, NOW, { status: ready, ...deps } as never);
      return g.ok ? "ok" : g.code;
    };
    assert.equal(await code({ snapshot: () => plan({ allowed: false }) }), "plan_excludes");
    assert.equal(await code({ tenantCountToday: async () => 20 }), "tenant_day_cap");
    assert.equal(await code({ tenantCostToday: async () => 5 }), "tenant_cost_cap");
    assert.equal(await code({ snapshot: () => plan({ allowed: true, per_day: 3 }), tenantCountToday: async () => 3 }), "tenant_day_cap", "gói hạ trần xuống 3");
    let read = 0;
    assert.equal(await code({ snapshot: () => { read++; return plan({ allowed: false }); } }, 0), "ok", "tenant 0 không có gói Hub");
    assert.equal(read, 0);
  });

  it("đọc thật từ sổ: trần tenant cộng dồn qua nhiều số; tenant khác không bị ảnh hưởng; ok trả tenant_quota", async () => {
    const snap = () => plan({ allowed: true, per_day: 2 });
    await job("done", { account: "acc_x" });
    await job("done", { account: "acc_y" });
    const g = await breaker.harnessGate(T, "acc_z", NOW, { status: ready, snapshot: snap });
    assert.equal(g.ok ? "ok" : g.code, "tenant_day_cap", "2 việc ở 2 số khác nhau đã chạm trần tenant 2");
    const other = await breaker.harnessGate(T + 1, "acc_z", NOW, { status: ready, snapshot: snap });
    assert.equal(other.ok, true);
    if (other.ok) {
      assert.deepEqual(other.tenant_quota, { used: 0, limit: 2, left: 2 });
      assert.equal(other.limits_source, "plan");
    }
  });
});

// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B17/B19 — hàng chờ công bằng + cầu dao hai tầng (doc 95 §3 H1, H3; T-ISO-7, T-ISO-8)
describe("cầu dao hai tầng (S101-B19)", () => {
  it("một tenant lỗi 5 việc trong 1 giờ ⇒ chỉ tenant đó tạm dừng 1 giờ, VPS KHÔNG ngắt, tenant khác vẫn mở", async () => {
    for (let i = 0; i < 4; i++) await job("failed", { account: `acc_${i}` });
    const last = await job("capped", { account: "acc_9" });
    let called = false;
    const fx = await breaker.onHarnessJobFinished(last.jobId, NOW, { opsPause: () => { called = true; } });
    assert.equal(fx.vps_tripped, false);
    assert.equal(called, false);
    assert.equal(fx.tenant_paused_until, "2026-10-11T10:30:00.000Z", "1 giờ sau lỗi mới nhất (09:30)");
    assert.match(fx.owner_notice, /doanh nghiệp tạm dừng tới 17:30 11\/10\/2026 \(giờ Việt Nam\)/); // 10:30Z
    const g = await breaker.harnessGate(T, "acc_new", NOW, { status: ready });
    assert.equal(g.ok ? "ok" : g.code, "tenant_paused");
    assert.equal((await breaker.harnessGate(T + 1, "acc_new", NOW, { status: ready })).ok, true, "tenant khác không bị ảnh hưởng");
  });

  it("lỗi không phải của harness (tenant_circuit_open, restart) không tính ở tầng nào", async () => {
    for (let i = 0; i < 6; i++) await job("failed", { account: `acc_${i}`, tenant: i % 2 === 0 ? T : T + 1, errorCode: i % 3 === 0 ? "restart" : "tenant_circuit_open" });
    const stats = await breaker.harnessVpsFailStatsLastHour(NOW);
    assert.deepEqual(stats, { fails: 0, tenants: 0, infra: 0 });
    assert.equal(await breaker.harnessTenantPausedUntil(T, NOW), null);
  });

  it("lỗi hạ tầng (harness_off) đủ mức ⇒ VPS ngắt dù chỉ một tenant", async () => {
    for (let i = 0; i < 4; i++) await job("failed", { account: `acc_${i}`, errorCode: "harness_off" });
    const last = await job("failed", { account: "acc_9", errorCode: "harness_off" });
    const fx = await breaker.onHarnessJobFinished(last.jobId, NOW, { opsPause: () => {} });
    assert.equal(fx.vps_tripped, true);
  });

  it("cổng: tenant đủ chỗ (chạy + chờ) ⇒ tenant_queue_full, kiểm trước hàng chờ chung", async () => {
    const g = await breaker.harnessGate(T, A, NOW, { status: ready, tenantQueueDepth: () => ({ running: 1, queued: 1 }) });
    assert.equal(g.ok ? "ok" : g.code, "tenant_queue_full");
    const g2 = await breaker.harnessGate(T, A, NOW, { status: ready, tenantQueueDepth: () => ({ running: 1, queued: 0 }) });
    assert.equal(g2.ok, true, "1 chạy + 0 chờ còn 1 chỗ chờ (mặc định 1 + 1)");
  });
});

describe("hàng chờ công bằng theo tenant (S101-B17, T-ISO-7)", () => {
  it("tenant A chạy việc 1, A xếp việc 2, rồi tenant B xếp việc ⇒ khi việc 1 xong, B chạy TRƯỚC việc 2 của A", async () => {
    const order: string[] = [];
    const gates: Record<string, () => void> = {};
    runner.setHarnessRunner((j) => new Promise<void>((res) => { order.push(j.accountId); gates[j.jobId] = res; }));
    runner.setHarnessAfterJob(async () => {});
    const a1 = await job("queued", { account: "a1", tenant: 31 });
    const a2 = await job("queued", { account: "a2", tenant: 31 });
    const b1 = await job("queued", { account: "b1", tenant: 32 });
    for (const j of [a1, a2, b1]) runner.dispatchHarnessJob(j, { prompt: "p", fixtures: null, kind: "analysis@1" }, () => {});
    assert.deepEqual(runner.harnessQueueDepth(), { running: 1, queued: 2 });
    assert.deepEqual(runner.harnessTenantQueueDepth(31), { running: 1, queued: 1 });
    assert.deepEqual(runner.harnessQueueDepthByTenant(), { 31: { running: 1, queued: 1 }, 32: { running: 0, queued: 1 } });
    gates[a1.jobId]!();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, ["a1", "b1"], "B chưa chạy lần nào ⇒ được ưu tiên hơn việc 2 của A");
    gates[b1.jobId]!();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, ["a1", "b1", "a2"]);
    gates[a2.jobId]!();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(runner.harnessQueueDepth(), { running: 0, queued: 0 });
    assert.deepEqual(runner.harnessQueueDepthByTenant(), {});
  });
});

// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B26 — dọn việc kẹt định kỳ
describe("reapStuckHarnessJobs (S101-B26)", () => {
  it("queued không còn trong RAM > 60 s ⇒ skipped/lost_on_restart; running mất > 60 s ⇒ capped/restart; treo quá timeout+300 s ⇒ capped/stale; việc mới/còn RAM giữ nguyên", async () => {
    const t0 = "2026-10-11T09:00:00.000Z";
    const lostQ = await store.createHarnessJob({ tenantId: T, accountId: "q1", role: "owner", mode: "live", kind: "analysis@1" }, t0);
    const freshQ = await store.createHarnessJob({ tenantId: T, accountId: "q2", role: "owner", mode: "live", kind: "analysis@1" }, "2026-10-11T09:59:30.000Z");
    const lostR = await store.createHarnessJob({ tenantId: T, accountId: "r1", role: "owner", mode: "live", kind: "analysis@1" }, t0);
    await store.markHarnessJobStarted(lostR.jobId, "2026-10-11T09:50:00.000Z");
    const hungR = await store.createHarnessJob({ tenantId: T, accountId: "r2", role: "owner", mode: "live", kind: "analysis@1", caps: { timeout_s: 600 } }, t0);
    await store.markHarnessJobStarted(hungR.jobId, "2026-10-11T09:40:00.000Z");
    const okR = await store.createHarnessJob({ tenantId: T, accountId: "r3", role: "owner", mode: "live", kind: "analysis@1" }, t0);
    await store.markHarnessJobStarted(okR.jobId, "2026-10-11T09:55:00.000Z");
    const inRam = new Set([hungR.jobId, okR.jobId]);
    const r = await breaker.reapStuckHarnessJobs(NOW, inRam);
    assert.deepEqual(r, { queued: 1, running: 2 });
    assert.equal((await store.getHarnessJob(lostQ.jobId))!.status, "skipped");
    assert.equal((await store.getHarnessJob(lostQ.jobId))!.errorCode, "lost_on_restart");
    assert.equal((await store.getHarnessJob(freshQ.jobId))!.status, "queued", "mới tạo < 60 s");
    assert.equal((await store.getHarnessJob(lostR.jobId))!.errorCode, "restart", "mất do khởi động lại ⇒ cầu dao không tính");
    assert.equal((await store.getHarnessJob(hungR.jobId))!.errorCode, "stale", "treo 20 phút > 600 + 300 s");
    assert.equal((await store.getHarnessJob(okR.jobId))!.status, "running");
    assert.equal(await breaker.harnessTenantPausedUntil(T, NOW), null, "restart không tính; một stale chưa đủ 3");
  });
});

// [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — giao việc khi chưa có runner; openclaw chỉ chạy 1 việc một lúc
describe("dispatchHarnessJob — biên (reflect)", () => {
  it("chưa có runner ⇒ trả false VÀ dòng việc thành skipped/harness_off ngay (không treo queued, không tính lượt ngày)", async () => {
    runner.resetHarnessRunnerForTest();
    const j = await job("queued", { account: "acc_norun" });
    assert.equal(runner.dispatchHarnessJob(j, { prompt: "p", fixtures: null, kind: "analysis@1" }, () => {}), false);
    await new Promise((r) => setTimeout(r, 20));
    const after = (await store.getHarnessJob(j.jobId))!;
    assert.equal(after.status, "skipped");
    assert.equal(after.errorCode, "harness_off");
    assert.equal(await store.hasActiveHarnessJob(T, "acc_norun"), false, "số không bị coi là đang có việc");
  });

  it("người thi hành openclaw: chỉ 1 việc chạy dù HARNESS_CONCURRENCY = 2 (proxy chỉ phân biệt được một việc)", async () => {
    const tuning = await import("../config/runtime-tuning-settings.js");
    await tuning.setTuning("HARNESS_CONCURRENCY", 2);
    await tuning.setTuning("HARNESS_RUNNER", "openclaw");
    try {
      const gates: Record<string, () => void> = {};
      runner.setHarnessRunner((j) => new Promise<void>((res) => { gates[j.jobId] = res; }));
      runner.setHarnessAfterJob(async () => {});
      const a = await job("queued", { account: "oc_a", tenant: 61 });
      const b = await job("queued", { account: "oc_b", tenant: 62 });
      runner.dispatchHarnessJob(a, { prompt: "a", fixtures: null, kind: "analysis@1" }, () => {});
      runner.dispatchHarnessJob(b, { prompt: "b", fixtures: null, kind: "analysis@1" }, () => {});
      assert.deepEqual(runner.harnessQueueDepth(), { running: 1, queued: 1 });
      await tuning.setTuning("HARNESS_RUNNER", "native");
      gates[a.jobId]!();
      await new Promise((r) => setTimeout(r, 10));
      gates[b.jobId]?.();
      await new Promise((r) => setTimeout(r, 10));
    } finally {
      await tuning.setTuning("HARNESS_CONCURRENCY", null);
      await tuning.setTuning("HARNESS_RUNNER", null);
    }
  });
});

// [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — gói Hub vẫn được áp sau khởi động lại (đệm RAM trống ⇒ đọc DB)
describe("trần tenant đọc gói từ DB khi đệm trống (reflect)", () => {
  it("gói allowed:false đã lưu, đệm vừa xoá ⇒ cổng vẫn plan_excludes (không rơi về trần cell)", async () => {
    const ent = await import("../brain-core/entitlement/store.js");
    const now = new Date();
    await ent.putSnapshot({
      contract: "bizcity-provider-plane/1.1", key_id: 71, allowed: true, reason: "", tier: "pro", plan: "pro",
      model_policy: { mode: "all" }, max_tokens_cap: null, budget: { state: "ok", remaining_usd: null }, soft_caps: {}, knowledge_max_bytes: null,
      key: { hash: "", domain: "" }, capabilities: { harness_job: { allowed: false, reason: "plan_excludes_tool" } },
      updated_at: now.toISOString(), expires_at: new Date(now.getTime() + 3600_000).toISOString(),
    } as never);
    ent.resetSnapshotCache();
    assert.equal(ent.peekSnapshot(71), null, "đệm trống như vừa khởi động lại");
    const g = await breaker.harnessGate(71, "acc_plan", NOW, { status: ready });
    assert.equal(g.ok ? "ok" : g.code, "plan_excludes");
  });
});

// [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — ba tầng cầu dao cùng luật loại trừ
describe("cầu dao không tính việc chủ bấm Dừng / khởi động lại / mạch tenant mở (reflect)", () => {
  async function ended(account: string, f: { capReason?: string; errorCode?: string; status?: "capped" | "failed" }) {
    const j = await store.createHarnessJob({ tenantId: T, accountId: account, role: "owner", mode: "live", kind: "analysis@1" }, "2026-10-11T09:00:00.000Z");
    await store.finishHarnessJob(j.jobId, { status: f.status ?? "capped", capReason: f.capReason, errorCode: f.errorCode }, "2026-10-11T09:30:00.000Z");
  }
  it("3 lần chủ bấm Dừng trên một số ⇒ không khoá số, không khoá tenant", async () => {
    for (let i = 0; i < 3; i++) await ended("acc_stop", { capReason: "stopped" });
    assert.equal(await store.harnessPausedUntil(T, "acc_stop", NOW), null);
    assert.equal(await breaker.harnessTenantPausedUntil(T, NOW), null);
    assert.equal((await breaker.harnessVpsFailStatsLastHour(NOW)).fails, 0);
  });
  it("3 việc bị đóng do khởi động lại / mạch tenant mở ⇒ không khoá số 24 giờ", async () => {
    await ended("acc_rs", { errorCode: "restart", capReason: "restart" });
    await ended("acc_rs", { status: "failed", errorCode: "tenant_circuit_open" });
    await ended("acc_rs", { errorCode: "restart", capReason: "stale" });
    assert.equal(await store.harnessPausedUntil(T, "acc_rs", NOW), null);
  });
  it("3 lỗi thật vẫn khoá số như cũ", async () => {
    for (let i = 0; i < 3; i++) await ended("acc_real", { status: "failed", errorCode: "upstream_error" });
    assert.equal(await store.harnessPausedUntil(T, "acc_real", NOW), "2026-10-12T09:30:00.000Z");
  });
});
