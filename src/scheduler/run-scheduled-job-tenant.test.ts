import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";

/**
 * Doc 23 R3 - lịch hẹn của TENANT:
 *  - trần (tin chủ động/ngày, số job/thread) đọc theo ACCOUNT - tick chạy ngoài ngữ cảnh lượt nên
 *    `getTuning` trước đây chỉ thấy giá trị toàn cell, override của tenant (daily_message_cap) vô tác dụng;
 *  - lượt agent theo lịch đi qua mạch LLM của tenant: mạch mở ⇒ KHÔNG chạy, KHÔNG mở lượt, giữ suất job.
 *
 * MUTATION CHECK (chỉ trên bản sao riêng): đổi lại `getTuningForAccount` → `getTuning` ở
 * proactive-send-guard ⇒ test trần ngày đỏ; bỏ `assertCircuitClosed` ở runAgentJob ⇒ test mạch mở đỏ.
 */
let dataDir: string;
let runJob: typeof import("./run-scheduled-job.js");
let accountManager: typeof import("../zalo/account-manager.js");
let accountStore: typeof import("../config/account-store.js");
let jobStore: typeof import("./scheduled-job-store.js");
let runLogStore: typeof import("./job-run-log-store.js");
let guard: typeof import("./proactive-send-guard.js");
let threadCap: typeof import("./scheduled-job-thread-cap.js");
let settings: typeof import("../config/settings-cache.js");
let quota: typeof import("../tenant/tenant-quota.js");
let database: typeof import("../conversation/database.js");

const ACC = "acc-tenant-job";
const THREAD = "t-tenant-job";
const KEY = 77;

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", LLM_CIRCUIT_FAILURES: "2" });
  runJob = await import("./run-scheduled-job.js");
  accountManager = await import("../zalo/account-manager.js");
  accountStore = await import("../config/account-store.js");
  jobStore = await import("./scheduled-job-store.js");
  runLogStore = await import("./job-run-log-store.js");
  guard = await import("./proactive-send-guard.js");
  threadCap = await import("./scheduled-job-thread-cap.js");
  settings = await import("../config/settings-cache.js");
  quota = await import("../tenant/tenant-quota.js");
  database = await import("../conversation/database.js");
  await accountStore.createAccount({ id: ACC, label: "Số tenant", tenantId: KEY });
  const threads = await import("../conversation/thread-store.js");
  await threads.recordThreadActivity({ accountId: ACC, threadId: THREAD, threadType: 0, displayName: "", lastSenderName: "" });
  const config = { ...(await accountStore.getAccount(ACC))!, status: "connected" } as AccountConfig;
  const api = {
    getOwnId: () => "self-1",
    listener: { on: () => {}, onConnected: () => {}, onError: () => {}, onClosed: () => {}, start: () => {}, stop: () => {} },
    sendMessage: async () => ({ msgId: "m-1" }),
  } as unknown as API;
  accountManager.attachAccount(config, api);
});

beforeEach(async () => {
  await guard.resetProactiveSendCounters();
  quota.resetTenantQuota();
});

after(async () => {
  accountManager.stopAllAccounts();
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("R3 trần theo account của tenant", () => {
  it("daily_message_cap của tenant (account_settings) được áp ở tick, không phải giá trị toàn cell", async () => {
    const now = new Date("2026-08-01T03:00:00Z");
    assert.equal((await guard.reserveProactiveSlot(ACC, THREAD, "Asia/Ho_Chi_Minh", now)).ok, true);
    await settings.writeAccountSetting(ACC, KEY, "tuning_SCHEDULER_MAX_PROACTIVE_PER_DAY", "1");
    const second = await guard.reserveProactiveSlot(ACC, THREAD, "Asia/Ho_Chi_Minh", now);
    assert.equal(second.ok, false, "cell mặc định 10/ngày, tenant đặt 1 ⇒ tin thứ 2 bị chặn");
    assert.equal((await guard.checkProactiveDailyCap(ACC, THREAD, "Asia/Ho_Chi_Minh", now)).ok, false);
    await settings.writeAccountSetting(ACC, KEY, "tuning_SCHEDULER_MAX_PROACTIVE_PER_DAY", "10");
  });

  it("số job đang bật mỗi thread theo account", async () => {
    await settings.writeAccountSetting(ACC, KEY, "tuning_SCHEDULER_MAX_JOBS_PER_THREAD", "1");
    assert.equal((await threadCap.checkThreadJobCap(ACC, "t-cap")).ok, true);
    await jobStore.createJob({ accountId: ACC, threadId: "t-cap", threadType: 0, name: "j", kind: "message", payload: "x", schedule: { kind: "once", runAtUtc: "2026-08-01T08:00:00.000Z" }, createdBy: "u", now: new Date("2026-08-01T00:00:00Z") });
    assert.equal((await threadCap.checkThreadJobCap(ACC, "t-cap")).ok, false);
    await settings.writeAccountSetting(ACC, KEY, "tuning_SCHEDULER_MAX_JOBS_PER_THREAD", "20");
  });
});

describe("R3 mạch LLM của tenant", () => {
  it("mạch mở ⇒ job agent không chạy, không mở lượt, giữ suất (skipped, next_run_at giữ nguyên, delivery_attempts 0)", async () => {
    quota.recordLlmFailure(KEY);
    quota.recordLlmFailure(KEY); // LLM_CIRCUIT_FAILURES=2 ⇒ mở mạch
    const job = await jobStore.createJob({ accountId: ACC, threadId: THREAD, threadType: 0, name: "agent", kind: "agent", payload: "Tóm tắt tin mới", schedule: { kind: "once", runAtUtc: "2026-08-01T08:00:00.000Z" }, createdBy: "u", now: new Date("2026-08-01T00:00:00Z") });
    const turnsBefore = (await database.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))!.n;
    let modelCalled = false;
    await runJob.runScheduledJob(job, {
      late: false,
      scheduledFor: job.nextRunAt!,
      now: new Date(),
      resolveModel: (() => {
        modelCalled = true;
        throw new Error("không được gọi model");
      }) as never,
    });
    const run = (await runLogStore.listRuns(job.id, 1))[0]!;
    assert.equal(run.status, "skipped");
    assert.match(run.detail, /tạm ngắt/);
    assert.equal(modelCalled, false);
    assert.equal((await database.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))!.n, turnsBefore, "không có dòng agent_turns rỗng");
    const after = (await jobStore.getJobUnscoped(job.id))!;
    assert.equal(after.nextRunAt, job.nextRunAt, "job once giữ suất");
    assert.equal(after.runCount, 0);
  });
});
