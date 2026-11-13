/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8/B10 — /wp/harness/{tools,test,runs,runs/:id,runs/:id/stop}: thang bậc tại cell, trần, cầu dao, sổ việc
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { automationDir } from "../../../contracts/checksum.js";
import type { WpEnv } from "../middleware.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";

const KEY = 123;
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accountId: string;
let runner: typeof import("../../harness/harness-runner.js");
let store: typeof import("../../harness/harness-job-store.js");

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(automationDir(), f), "utf8")) as T;

before(async () => {
  ctx = await bootWpTest({ HARNESS_ENABLED: "true", HARNESS_JOBS_PER_DAY: "2" });
  app = ctx.app;
  accountId = await createTenantAccount(app, KEY, "Số thử harness", "1722222222222");
  runner = await import("../../harness/harness-runner.js");
  store = await import("../../harness/harness-job-store.js");
  // gói kịch bản 1.3 của fixture ⇒ có kịch bản để bậc 1/2 khớp
  const packs = await import("../../brain-core/packs/store.js");
  const packItems = await import("../../brain-core/packs/pack-items.js");
  const pack13 = read<{ pack: { items: unknown[]; version: string } }>("scenario.pack.v1.3.json");
  await packs.replacePack(KEY, accountId, { kind: "automation", userHash: packs.SITE_PACK_HASH, version: pack13.pack.version, asOf: "2026-10-11T09:00:00+07:00", items: packItems.cleanPackItems("automation", pack13.pack.items) });
});
after(async () => {
  runner.setHarnessRunner(null);
  await ctx.close();
});

const get = (p: string, key: number = KEY) => app.request(p, { headers: hdr(key) });
const post = (p: string, b: unknown, key: number = KEY) => app.request(p, { method: "POST", headers: hdr(key), body: JSON.stringify(b) });
const testCase = (over: Record<string, unknown> = {}) => ({ account_id: accountId, mode: "dry", case: { id: "HT-A1", prompt: "Vì sao doanh số tuần này giảm?", role: "owner", kind: "analysis@1", fixtures: { "sales.summary": { total: 1 } } }, ...over });

describe("GET /wp/harness/tools (S101-B10)", () => {
  it("trả builtin của cell (đọc ⇒ dùng được), trạng thái off khi chưa có runner, trần ngày; không user_hash", async () => {
    const r = await json<{ ok: boolean; harness: { status: string; quota: { used: number; limit: number }; runner: boolean; enabled: boolean }; tools: { name: string; read_only: boolean; harness_usable: boolean; owner: string }[] }>(await get(`/wp/harness/tools?account_id=${accountId}`));
    assert.equal(r.ok, true);
    assert.equal(r.harness.status, "off", "enabled but no runner ⇒ off");
    assert.equal(r.harness.enabled, true);
    assert.equal(r.harness.runner, false);
    assert.equal(r.harness.quota.limit, 2);
    assert.ok(r.tools.length > 5);
    // web_search bị TENANT_UNAVAILABLE_TOOLS chặn cho tenant > 0 (khoá nhà cung cấp riêng theo tenant) ⇒ dùng tool đọc luôn có
    const dt = r.tools.find((t) => t.name === "get_datetime");
    assert.ok(dt && dt.read_only && dt.harness_usable && dt.owner === "cell", JSON.stringify(r.tools.map((t) => t.name)));
    const action = r.tools.find((t) => !t.read_only);
    assert.ok(action && !action.harness_usable, "tool ghi chỉ thành đề xuất");
    assert.ok(!JSON.stringify(r).includes("user_hash"));
    assert.equal((await get("/wp/harness/tools")).status, 400);
    assert.equal((await get("/wp/harness/tools?account_id=9999")).status, 404);
  });
});

describe("POST /wp/harness/test (S101-B8)", () => {
  it("khách ⇒ deny tool_not_available; nhân sự ⇒ deny mode_denied (giai đoạn 1); không tạo việc", async () => {
    const c = await json<{ ladder_step: string; status: string; code: string; job_id: string }>(await post("/wp/harness/test", testCase({ case: { id: "HT-X1", prompt: "Phân tích giúp doanh số shop", role: "customer" } })));
    assert.equal(c.ladder_step, "deny");
    assert.equal(c.status, "refused");
    assert.equal(c.code, "tool_not_available");
    assert.equal(c.job_id, "");
    const s = await json<{ ladder_step: string; code: string }>(await post("/wp/harness/test", testCase({ case: { id: "HT-X2", prompt: "Phân tích sâu doanh số tuần này", role: "staff" } })));
    assert.equal(s.ladder_step, "deny");
    assert.equal(s.code, "mode_denied");
    assert.equal(await store.countHarnessJobsToday(KEY, accountId), 0);
  });

  it("câu khớp kịch bản đã khai ⇒ bậc 1/2 ngay tại cell, không việc harness", async () => {
    // fixture 1.3: `tra_don` usable, roles owner/staff/customer, keyword "tra don"
    const prompt = "tra don cua toi";
    const r = await json<{ ladder_step: number | string; status: string; job_id: string; scenario?: string; would?: string }>(await post("/wp/harness/test", testCase({ case: { id: "HT-S1", prompt, role: "owner" } })));
    assert.equal(r.job_id, "");
    assert.ok(r.ladder_step === 1 || r.ladder_step === 2, `ladder=${String(r.ladder_step)} would=${r.would}`);
    assert.equal(r.status, "done");
    assert.ok(r.scenario);
  });

  it("chưa có runner ⇒ việc bậc 3 ghi skipped/harness_off (site chấm SKIP), có trong runs", async () => {
    const r = await json<{ job_id: string; ladder_step: number; status: string; code: string }>(await post("/wp/harness/test", testCase()));
    assert.match(r.job_id, /^hj_/);
    assert.equal(r.ladder_step, 3);
    assert.equal(r.status, "skipped");
    assert.equal(r.code, "harness_off");
    const one = await json<{ run: { status: string; code: string; case_id: string; mode: string } }>(await get(`/wp/harness/runs/${r.job_id}?account_id=${accountId}`));
    assert.equal(one.run.status, "skipped");
    assert.equal(one.run.code, "harness_off");
    assert.equal(one.run.case_id, "HT-A1");
    assert.equal(one.run.mode, "dry");
    const list = await json<{ items: { job_id: string }[] }>(await get(`/wp/harness/runs?account_id=${accountId}&case=HT-A1`));
    assert.ok(list.items.some((i) => i.job_id === r.job_id));
    assert.equal(await store.countHarnessJobsToday(KEY, accountId), 0, "skipped không đếm vào trần ngày");
  });

  it("có runner ⇒ việc queued được giao, runner ghi sự kiện/kết quả; trần ngày 2; việc đang chạy chặn; dừng", async () => {
    let seen = 0;
    runner.setHarnessRunner(async (job, input) => {
      seen++;
      assert.equal(input.kind, "analysis@1");
      assert.deepEqual(input.fixtures, { "sales.summary": { total: 1 } });
      await store.markHarnessJobStarted(job.jobId);
      const seq = await store.addHarnessEvent(job.jobId, { kind: "mcp_call", tool: "sales.summary", args: { period: "week" } });
      await store.settleHarnessEvent(job.jobId, seq, { durationMs: 50, status: "ok" });
    });
    const tools = await json<{ harness: { status: string } }>(await get(`/wp/harness/tools?account_id=${accountId}`));
    assert.equal(tools.harness.status, "ready");

    const r1 = await json<{ job_id: string; status: string; queued_at: string; quota: { used: number; limit: number } }>(await post("/wp/harness/test", testCase()));
    assert.equal(r1.status, "queued");
    assert.deepEqual(r1.quota, { used: 1, limit: 2 });
    await new Promise((res) => setTimeout(res, 50));
    assert.equal(seen, 1);
    const running = await json<{ run: { status: string; tools_called: string[]; events: { tool?: string; ok: boolean }[] } }>(await get(`/wp/harness/runs/${r1.job_id}?account_id=${accountId}`));
    assert.equal(running.run.status, "running");
    assert.deepEqual(running.run.tools_called, ["sales.summary"]);
    assert.equal(running.run.events[0].ok, true);

    // việc đang chạy chặn việc mới của cùng số
    const busy = await post("/wp/harness/test", testCase({ case: { id: "HT-W3", prompt: "Sản phẩm nào sắp hết hàng tuần này, nên nhập gì?", role: "owner" } }));
    assert.equal(busy.status, 429);
    assert.equal((await json<{ code: string }>(busy)).code, "busy");

    // dừng việc đang chạy ⇒ stopping; runner kết thúc ⇒ capped/stopped
    const stop = await json<{ status: string }>(await post(`/wp/harness/runs/${r1.job_id}/stop`, { account_id: accountId }));
    assert.equal(stop.status, "stopping");
    await store.finishHarnessJob(r1.job_id, { status: "capped", capReason: "stopped" });

    // lượt 2 ⇒ còn đúng trần; lượt 3 ⇒ rate_limited
    const r2 = await json<{ status: string }>(await post("/wp/harness/test", testCase()));
    assert.equal(r2.status, "queued");
    await new Promise((res) => setTimeout(res, 20));
    const j2 = (await store.listHarnessJobs(KEY, accountId, { limit: 1 }))[0];
    await store.finishHarnessJob(j2.jobId, { status: "done", result: { result: { summary: "ok" }, evidence: [1, 2, 3] } });
    const r3 = await post("/wp/harness/test", testCase());
    assert.equal(r3.status, 429);
    assert.equal((await json<{ code: string }>(r3)).code, "rate_limited");

    // kết quả về đúng hình harness-job@1 §3.2
    const done = await json<{ run: { status: string; result: { summary: string }; evidence: unknown[] } }>(await get(`/wp/harness/runs/${j2.jobId}?account_id=${accountId}`));
    assert.equal(done.run.status, "done");
    assert.equal(done.run.result.summary, "ok");
    assert.equal(done.run.evidence.length, 3);
    assert.equal((await get(`/wp/harness/runs/${j2.jobId}?account_id=${accountId}`, 999)).status, 404, "tenant khác không thấy");
  });
});

// [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-H6 — Hub đọc trần gốc của cell để chia gói (R-BCB-12 (d) v1.6.4)
describe("GET /wp/harness/tools — tenant_limits cho Hub (S101-H6)", () => {
  it("trả trần gốc ở cell (20 việc · 5 USD) và trần hiệu lực; chưa có gói ⇒ source cell", async () => {
    const r = await json<{ harness: { tenant_limits: { cell: { jobs_per_day: number; cost_per_day_usd: number }; effective: { source: string; plan_excludes: boolean; jobs_per_day: number }; today: { jobs: number } } } }>(await get(`/wp/harness/tools?account_id=${accountId}`));
    assert.deepEqual(r.harness.tenant_limits.cell, { jobs_per_day: 20, cost_per_day_usd: 5 });
    assert.equal(r.harness.tenant_limits.effective.source, "cell");
    assert.equal(r.harness.tenant_limits.effective.plan_excludes, false);
    assert.equal(r.harness.tenant_limits.effective.jobs_per_day, 20);
    assert.equal(typeof r.harness.tenant_limits.today.jobs, "number");
  });
});
