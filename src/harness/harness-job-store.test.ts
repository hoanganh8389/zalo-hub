/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — sổ việc harness: L1 ghi trước, L2/L6 không args, trần ngày, cầu dao, prune 30 ngày
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./harness-job-store.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("harness-job-store (S101-B6)", () => {
  it("tạo việc queued, sự kiện tăng bộ đếm, kết thúc ghi kết quả; view không có user_hash/args", async () => {
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "100001", userHash: "a".repeat(64), role: "owner", kind: "analysis@1", mode: "dry", caseId: "HT-A1" });
    assert.match(job.jobId, /^hj_/);
    assert.equal(job.status, "queued");
    assert.equal(job.caps.timeout_s, 600);
    await store.markHarnessJobStarted(job.jobId);
    const seq = await store.addHarnessEvent(job.jobId, { kind: "mcp_call", tool: "sales.summary", owner: "zalo-brain", args: { period: "week", phone: "0900000000" } });
    assert.equal(seq, 1);
    await store.settleHarnessEvent(job.jobId, seq, { durationMs: 820, status: "ok" });
    await store.addHarnessEvent(job.jobId, { kind: "llm_step" });
    await store.addHarnessEvent(job.jobId, { kind: "web_search", tool: "web_search", args: "giá ống thép", durationMs: 300 });
    await store.addHarnessEvent(job.jobId, { kind: "mcp_call", tool: "crm.customer.lookup", args: {}, status: "error", errorCode: "upstream_timeout" });
    assert.equal(await store.countToolErrors(job.jobId, "crm.customer.lookup"), 1);
    await store.finishHarnessJob(job.jobId, { status: "done", kind: "analysis@1", result: { result: { summary: "giảm 18 %" }, evidence: [{ uri: "bizcity://pack/sales" }], proposal: [{ kind: "tool_call" }] } });
    const j = (await store.getHarnessJob(job.jobId))!;
    assert.equal(j.status, "done");
    assert.equal(j.toolCalls, 2);
    assert.equal(j.steps, 1);
    assert.equal(j.webFetch, 1);
    assert.ok(j.finishedAt);
    const events = await store.listHarnessEvents(job.jobId);
    assert.equal(events.length, 4);
    assert.equal(events[0].durationMs, 820);
    assert.match(events[0].argsHash, /^[0-9a-f]{16}$/);
    const view = store.harnessJobView(j, events);
    const text = JSON.stringify(view);
    assert.ok(!text.includes("0900000000"), "args never stored");
    assert.ok(!text.includes("a".repeat(64)), "user_hash never exposed");
    assert.deepEqual(view.tools_called, ["sales.summary", "crm.customer.lookup"]);
    assert.equal((view.caps as { used: { tool_calls: number } }).used.tool_calls, 2);
    assert.equal((view.result as { summary: string }).summary, "giảm 18 %");
  });

  it("trần ngày đếm việc đã tạo (không đếm refused/skipped); việc đang chạy chặn việc mới", async () => {
    const before_ = await store.countHarnessJobsToday(8, "200002");
    await store.createHarnessJob({ tenantId: 8, accountId: "200002", role: "owner", mode: "live" });
    await store.createHarnessJob({ tenantId: 8, accountId: "200002", role: "owner", mode: "dry", status: "skipped", errorCode: "harness_off" });
    assert.equal(await store.countHarnessJobsToday(8, "200002"), before_ + 1);
    assert.equal(await store.hasActiveHarnessJob(8, "200002"), true);
    const act = await store.countHarnessActive();
    assert.ok(act.queued >= 1);
  });

  it("dừng: queued ⇒ capped/stopped; running ⇒ cờ stopping; đã xong ⇒ giữ nguyên", async () => {
    const a = await store.createHarnessJob({ tenantId: 9, accountId: "300003", role: "owner", mode: "dry" });
    assert.equal(await store.requestHarnessStop(a.jobId), "capped");
    assert.equal((await store.getHarnessJob(a.jobId))!.capReason, "stopped");
    const b = await store.createHarnessJob({ tenantId: 9, accountId: "300003", role: "owner", mode: "dry" });
    await store.markHarnessJobStarted(b.jobId);
    assert.equal(await store.requestHarnessStop(b.jobId), "stopping");
    assert.equal((await store.getHarnessJob(b.jobId))!.stopRequested, true);
    await store.finishHarnessJob(b.jobId, { status: "failed", errorCode: "upstream_error" });
    assert.equal(await store.requestHarnessStop(b.jobId), "failed");
    assert.equal(await store.requestHarnessStop("hj_nope"), null);
  });

  it("cầu dao: 3 việc live liên tiếp failed/capped ⇒ tạm dừng 24 h; một việc done xen vào ⇒ không", async () => {
    for (let i = 0; i < 3; i++) {
      const j = await store.createHarnessJob({ tenantId: 10, accountId: "400004", role: "owner", mode: "live" });
      await store.finishHarnessJob(j.jobId, { status: i === 1 ? "capped" : "failed", capReason: i === 1 ? "timeout" : "" });
    }
    const until = await store.harnessPausedUntil(10, "400004");
    assert.ok(until && Date.parse(until) > Date.now());
    const ok = await store.createHarnessJob({ tenantId: 10, accountId: "400004", role: "owner", mode: "live" });
    await store.finishHarnessJob(ok.jobId, { status: "done" });
    assert.equal(await store.harnessPausedUntil(10, "400004"), null);
  });

  it("prune: việc cũ hơn keepDays bị xoá cùng sự kiện; việc đang chạy giữ lại", async () => {
    const old = await store.createHarnessJob({ tenantId: 11, accountId: "500005", role: "owner", mode: "dry" }, "2026-01-01T00:00:00.000Z");
    await store.addHarnessEvent(old.jobId, { kind: "llm_step" });
    await store.finishHarnessJob(old.jobId, { status: "done" }, "2026-01-01T00:01:00.000Z");
    const live = await store.createHarnessJob({ tenantId: 11, accountId: "500005", role: "owner", mode: "dry" }, "2026-01-01T00:00:00.000Z");
    const n = await store.pruneHarnessJobs(Date.parse("2026-03-01T00:00:00.000Z"), 30);
    assert.ok(n >= 1);
    assert.equal(await store.getHarnessJob(old.jobId), null);
    assert.equal((await store.listHarnessEvents(old.jobId)).length, 0);
    assert.ok(await store.getHarnessJob(live.jobId), "queued job kept");
  });
});

// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B20 — ngày theo BOT_TIMEZONE (mặc định Asia/Ho_Chi_Minh), không theo UTC
describe("harnessDayStartUtc (S101-B20)", () => {
  it("23:30 và 00:30 giờ Việt Nam rơi vào hai ngày khác nhau; trần ngày đặt lại lúc 00:00 giờ VN, không phải 07:00", async () => {
    assert.equal(store.harnessDayStartUtc("2026-10-11T16:30:00.000Z"), "2026-10-10T17:00:00.000Z", "23:30 VN ngày 11 ⇒ đầu ngày 11 VN");
    assert.equal(store.harnessDayStartUtc("2026-10-11T17:30:00.000Z"), "2026-10-11T17:00:00.000Z", "00:30 VN ngày 12 ⇒ đầu ngày 12 VN");
    const j = await store.createHarnessJob({ tenantId: 41, accountId: "acc_tz", role: "owner", kind: "analysis@1", mode: "live" }, "2026-10-11T16:30:00.000Z");
    assert.equal(await store.countHarnessJobsToday(41, "acc_tz", "2026-10-11T16:45:00.000Z"), 1, "cùng ngày VN");
    assert.equal(await store.countHarnessJobsToday(41, "acc_tz", "2026-10-11T17:30:00.000Z"), 0, "sang ngày mới VN lúc 00:00, không đợi 07:00");
    assert.equal(await store.countHarnessJobsTodayTenant(41, "2026-10-11T17:30:00.000Z"), 0);
    void j;
  });
});
