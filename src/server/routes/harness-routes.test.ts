/**
 * Bizcity Central Brain - test /api/harness (PHASE-0.101 S101-B7): trạng thái không lộ bí mật, trần đọc từ tuning, bật lại cầu dao, chạy thử.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — new test.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let routes: typeof import("./harness-routes.js");
let runner: typeof import("../../harness/harness-runner.js");
let breaker: typeof import("../../harness/harness-breaker.js");
let tuning: typeof import("../../config/runtime-tuning-settings.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  routes = await import("./harness-routes.js");
  runner = await import("../../harness/harness-runner.js");
  breaker = await import("../../harness/harness-breaker.js");
  tuning = await import("../../config/runtime-tuning-settings.js");
  database = await import("../../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => runner.resetHarnessRunnerForTest());

describe("/api/harness", () => {
  it("GET: trạng thái + hàng chờ + trần từ tuning; container chỉ báo cờ đã đặt, không giá trị", async () => {
    await tuning.setTuning("HARNESS_JOBS_PER_DAY", 7);
    const app = routes.makeHarnessRoutes({ listRecent: async () => [] });
    const res = await app.request("/");
    assert.equal(res.status, 200);
    const b = (await res.json()) as Record<string, any>;
    assert.equal(b.status, "off");
    assert.equal(b.caps.jobs_per_day, 7, "đổi ở trang Cấu hình có hiệu lực ngay");
    assert.deepEqual(Object.keys(b.container).sort(), ["base_url_set", "gateway_token_set", "mcp_token_set", "model"]);
    assert.ok(!JSON.stringify(b).toLowerCase().includes("token\":\""), "không có giá trị token");
    assert.deepEqual(b.queue, { running: 0, queued: 0, concurrency: 1, queue_max: 3 });
    await tuning.setTuning("HARNESS_JOBS_PER_DAY", null);
  });

  it("POST /resume xoá cầu dao VPS", async () => {
    runner.setHarnessOpsPause(breaker.OPS_PAUSE_FOREVER);
    assert.equal(runner.harnessStatus().status, "paused");
    const res = await routes.makeHarnessRoutes().request("/resume", { method: "POST" });
    assert.equal(res.status, 200);
    assert.notEqual(runner.harnessStatus().status, "paused");
  });

  it("POST /try: thiếu account ⇒ 400 bốn trường; harness tắt ⇒ 409 harness_off (không tạo việc)", async () => {
    const app = routes.makeHarnessRoutes({ getAccount: async () => ({ id: "acc_t", tenantId: 3 }) as never });
    const bad = await app.request("/try", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    assert.equal(bad.status, 400);
    const e = (await bad.json()) as Record<string, string>;
    for (const k of ["code", "message", "hint", "help_code"]) assert.ok(e[k], k);
    const off = await app.request("/try", { method: "POST", body: JSON.stringify({ account_id: "acc_t" }), headers: { "content-type": "application/json" } });
    assert.equal(off.status, 409);
    assert.equal(((await off.json()) as Record<string, string>).code, "harness_off");
  });
});

// [2026-10-11 06:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — bảng theo doanh nghiệp + lọc theo tenant
describe("/api/harness — theo doanh nghiệp (S101-B25)", () => {
  it("summarizeHarnessTenants: gom việc/chi phí/token/p50·p95/lỗi hay gặp theo tenant; tenant chỉ có trong hàng chờ vẫn hiện", () => {
    const rows = [
      { tenant_id: 4560, status: "done", error_code: "", duration_s: 7, cost_usd: 0.01, input_tokens: 100, output_tokens: 50 },
      { tenant_id: 4560, status: "partial", error_code: "schema_invalid", duration_s: 9, cost_usd: 0.02, input_tokens: 120, output_tokens: 60 },
      { tenant_id: 4560, status: "partial", error_code: "schema_invalid", duration_s: 30, cost_usd: 0.02, input_tokens: 0, output_tokens: 0 },
      { tenant_id: 0, status: "failed", error_code: "tenant_circuit_open", duration_s: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 },
    ];
    const out = routes.summarizeHarnessTenants(rows, { 4561: { running: 0, queued: 1 } });
    assert.deepEqual(out.map((t) => t.tenant_id), [0, 4560, 4561]);
    const t = out.find((x) => x.tenant_id === 4560)!;
    assert.deepEqual(t.jobs, { done: 1, partial: 2 });
    assert.equal(t.cost_usd, 0.05);
    assert.deepEqual(t.tokens, { in: 220, out: 110 });
    assert.deepEqual(t.duration_s, { p50: 9, p95: 30 });
    assert.deepEqual(t.top_errors, [{ code: "schema_invalid", n: 2 }]);
    assert.deepEqual(out.find((x) => x.tenant_id === 4561)!.queue, { running: 0, queued: 1 });
  });

  it("GET /tenants đọc sổ thật: số hôm nay theo tenant, trần hiệu lực, không user_hash; GET /?tenant_id= lọc danh sách", async () => {
    const store = await import("../../harness/harness-job-store.js");
    const j1 = await store.createHarnessJob({ tenantId: 98761, accountId: "100001", userHash: "c".repeat(64), role: "owner", kind: "analysis@1", mode: "dry" });
    await store.finishHarnessJob(j1.jobId, { status: "done", costUsd: 0.01, inputTokens: 100, outputTokens: 50 });
    await store.createHarnessJob({ tenantId: 98762, accountId: "acc_77", role: "owner", kind: "analysis@1", mode: "dry", status: "skipped", errorCode: "harness_off" });
    const app = routes.makeHarnessRoutes();
    const res = await app.request("/tenants");
    assert.equal(res.status, 200);
    const b = (await res.json()) as { tenants: { tenant_id: number; jobs: Record<string, number>; tokens: { in: number }; limits: { jobs_per_day: number; source: string } }[] };
    const t = b.tenants.find((x) => x.tenant_id === 98761)!;
    assert.equal(t.jobs.done, 1);
    assert.equal(t.tokens.in, 100);
    assert.deepEqual([t.limits.jobs_per_day, t.limits.source], [20, "cell"]);
    assert.ok(!JSON.stringify(b).includes("c".repeat(64)), "không lộ user_hash");
    const f = (await (await app.request("/?tenant_id=98762")).json()) as { recent: { job_id: string; code?: string }[] };
    assert.equal(f.recent.length, 1);
    assert.equal(f.recent[0]!.code, "harness_off");
  });
});

// [2026-10-11 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — trang Trace hiện việc nghiên cứu sâu mà lượt chat đã mở
describe("Trace: lượt chat ⇒ việc harness đã mở (S101-B23)", () => {
  it("meta.harness_jobs chỉ gồm việc origin chat có origin_ref = trace_id của lượt; không nội dung", async () => {
    const { saveTurnMeta } = await import("../../brain-core/trace/turn-meta.js");
    const { getDb } = await import("../../db/index.js");
    const store = await import("../../harness/harness-job-store.js");
    // ràng buộc toàn vẹn tenant (migration 004): lượt phải thuộc một tài khoản có thật của đúng tenant
    await (await import("../../tenant/tenant-store.js")).touchTenant(98763, "inst-b23", "");
    await (await import("../../config/account-store.js")).createAccount({ id: "acc_tr", label: "số thử B23", tenantId: 98763 });
    const ins = await getDb().run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at) VALUES (?, ?, ?, ?, ?)", [98763, "acc_tr", "t1", "message", new Date().toISOString()]);
    await saveTurnMeta(ins.lastInsertId, { trace_id: "zh-trace-b23" } as never);
    const mine = await store.createHarnessJob({ tenantId: 98763, accountId: "acc_tr", role: "owner", kind: "analysis@1", mode: "live", origin: "chat", originRef: "zh-trace-b23" });
    await store.createHarnessJob({ tenantId: 98763, accountId: "acc_tr", role: "owner", kind: "analysis@1", mode: "live", origin: "wp_test", originRef: "zh-trace-b23" });
    const { bizcityTraceTurnMeta } = await import("./trace-routes.js");
    const meta = (await bizcityTraceTurnMeta(ins.lastInsertId, "acc_tr")) as { harness_jobs?: { job_id: string; status: string }[] } | null;
    assert.deepEqual(meta?.harness_jobs?.map((j) => j.job_id), [mine.jobId], "chỉ việc do chat mở");
    assert.equal(meta?.harness_jobs?.[0]?.status, "queued");
  });
});
