import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
// import type bị xóa lúc chạy nên không kéo module lên trước setupTestEnv
import type { CreateScheduledJobInput } from "./scheduled-job-store.js";

/**
 * Test riêng cho race đã vá ở vòng review 2: "Chạy thử ngay" phải GIÀNH job
 * (next_run_at=NULL) trước khi dispatch, đúng bài clear-before-dispatch của
 * `scheduler-loop.ts` - nếu không, 1 tick THẬT xen vào giữa lúc trial còn
 * chạy dở (job kind='agent' gọi LLM dễ lâu hơn SCHEDULER_TICK_MS) sẽ dispatch
 * THẬT lần nữa, rồi bị restore của trial xoá mất tiến độ, khiến tick kế tiếp
 * gửi TRÙNG tin thật.
 *
 * CẢNH BÁO AN TOÀN: `api.sendMessage` LUÔN LÀ HÀM GIẢ - không chạm api thật.
 */

let dataDir: string;
let trialModule: typeof import("./run-scheduled-job-trial.js");
let schedulerLoop: typeof import("./scheduler-loop.js");
let accountManager: typeof import("../zalo/account-manager.js");
let accountStore: typeof import("../config/account-store.js");
let threadStore: typeof import("../conversation/thread-store.js");
let jobStore: typeof import("./scheduled-job-store.js");
let database: typeof import("../conversation/database.js");

const ACC = "acc-trial-race";

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0" });
  trialModule = await import("./run-scheduled-job-trial.js");
  schedulerLoop = await import("./scheduler-loop.js");
  accountManager = await import("../zalo/account-manager.js");
  accountStore = await import("../config/account-store.js");
  threadStore = await import("../conversation/thread-store.js");
  jobStore = await import("./scheduled-job-store.js");
  database = await import("../conversation/database.js");

  await accountStore.createAccount({ id: ACC, label: "Test" });
});

after(async () => {
  accountManager.stopAllAccounts();
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

/**
 * Online hoá ACC với `sendMessage` TREO tới khi test tự `release()` - dựng
 * đúng "cửa sổ" để tick thật có cơ hội xen vào giữa lúc trial còn chạy dở,
 * mô phỏng lượt agent gọi LLM lâu hơn SCHEDULER_TICK_MS mà không cần mock
 * model thật (cơ chế giành job xảy ra TRƯỚC cả khi runScheduledJob rẽ nhánh
 * theo job.kind, nên test bằng kind='message' + sendMessage chậm vẫn chứng
 * minh đúng ĐIỂM giành/restore đang được test).
 */
function attachOnlineWithGate(): { sent: { threadId: string; text: string }[]; release: () => void } {
  const sent: { threadId: string; text: string }[] = [];
  let releaseFn: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseFn = resolve;
  });
  const config: AccountConfig = {
    id: ACC,
    label: "Test",
    enabled: true,
    agentId: "khong-quan-tam",
    allowlist: { mode: "all", userIds: [] },
    groupRequireMention: true,
    respondToGroups: true,
    groupPassiveListen: true,
    autoReactEnabled: false,
    autoReactIcon: "heart",
    typingIndicatorEnabled: false,
    disabledTools: [],
    ownerUserId: "",
    autoKickFloodEnabled: false,
    tenantId: 0,
    mode: "auto",
    officeHours: null,
    pauseOnManualReply: false,
    aiEnabled: true,
    status: "connected",
    zaloUid: "",
    draining: false,
  };
  const api = {
    getOwnId: () => "self-1",
    listener: { on: () => {}, onConnected: () => {}, onError: () => {}, onClosed: () => {}, start: () => {}, stop: () => {} },
    sendMessage: async (payload: { msg: string }, threadId: string) => {
      sent.push({ threadId, text: payload.msg });
      await gate;
      return { msgId: `m-${sent.length}` };
    },
  } as unknown as API;
  accountManager.attachAccount(config, api);
  return { sent, release: releaseFn };
}

async function makeThread(threadId: string): Promise<void> {
  await threadStore.recordThreadActivity({ accountId: ACC, threadId, threadType: 0, displayName: "", lastSenderName: "" });
}

async function makeJob(overrides: Partial<CreateScheduledJobInput> & { threadId: string }) {
  return await jobStore.createJob({
    accountId: ACC,
    threadType: 0,
    name: "job quá hạn",
    kind: "message",
    payload: "Tin quá hạn, đang chờ tick thật",
    // createJob nhận thẳng ParsedSchedule đã chuẩn hoá, KHÔNG qua parseSchedule
    // (không kiểm "phải ở tương lai") - dùng đúng để dựng job ĐANG QUÁ HẠN,
    // khớp use-case brief nói là giá trị nhất: badge đỏ, bấm "Chạy thử ngay".
    schedule: { kind: "once", runAtUtc: new Date(Date.now() - 10 * 60_000).toISOString() },
    createdBy: "test",
    ...overrides,
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Chờ điều kiện thành true (poll 5ms), quá hạn thì assert đỏ với đúng thông điệp - thay cho sleep cố định đoán mò */
async function waitUntil(dieuKien: () => boolean, thongDiep: string, timeoutMs = 2000): Promise<void> {
  const hanChot = Date.now() + timeoutMs;
  while (!dieuKien()) {
    assert.ok(Date.now() < hanChot, `${thongDiep} (chờ quá ${timeoutMs}ms)`);
    await sleep(5);
  }
}

describe("runScheduledJobTrial - giành job trước khi dispatch (chống gửi trùng)", () => {
  it("job đang quá hạn: tick thật KHÔNG nhặt được job trong lúc trial còn treo, và trạng thái phục hồi đúng sau khi thử xong", async () => {
    const threadId = "t-trial-race";
    await makeThread(threadId);
    const { sent, release } = attachOnlineWithGate();
    const job = await makeJob({ threadId });
    assert.ok(new Date(job.nextRunAt!).getTime() < Date.now(), "job phải đang quá hạn để đúng use-case đang test");

    const trialPromise = trialModule.runScheduledJobTrial(job);

    // Đợi tới khi trial THẬT SỰ gọi tới sendMessage (đang treo ở gate) - đó là
    // bằng chứng nó đã đi hết guard/preflight. Không dùng sleep cố định: từ khi
    // tầng dữ liệu là cổng async (PHASE-0.80 P-4), giữa claim và sendMessage
    // có cả chục lượt await + hàng đợi rải đều (setTimeout), và lượt job ĐẦU
    // TIÊN trong process còn trả thêm phí nạp cache/module lười - 20ms cố định
    // là đoán mò, đỏ giả ở máy chậm. Chờ đúng điều kiện thì vẫn giữ nguyên
    // "cửa sổ" race đang test: sendMessage vẫn treo, trial vẫn chưa xong.
    await waitUntil(() => sent.length === 1, "trial đã gọi tới sendMessage (đang treo chờ gate)");

    const duringTrial = (await jobStore.getJobUnscoped(job.id))!;
    assert.equal(duringTrial.nextRunAt, null, "job phải bị GIÀNH (next_run_at=NULL) trong lúc trial còn chạy");
    assert.equal(sent.length, 1, "trial đã gọi tới sendMessage (đang treo chờ gate)");

    // Chạy 1 tick THẬT ngay trong lúc trial còn "treo" - đúng kịch bản race
    await schedulerLoop.runSchedulerTick();
    assert.equal(
      sent.length,
      1,
      "tick KHÔNG được dispatch job này lần nữa - next_run_at đang NULL nên listDueJobs() không thấy nó",
    );

    release();
    await trialPromise;

    assert.equal(sent.length, 1, "chỉ ĐÚNG 1 tin được gửi - không nhân đôi vì tick chen vào giữa");
    const after = (await jobStore.getJobUnscoped(job.id))!;
    assert.equal(
      after.nextRunAt,
      job.nextRunAt,
      "sau khi thử xong, next_run_at phải quay về ĐÚNG mốc quá hạn ban đầu để tick THẬT sau đó còn tự nhặt lại",
    );
    assert.equal(after.enabled, true);
    assert.equal(after.runCount, 0, "chạy thử không được tính là 1 lần chạy thật");

    // Job vẫn "due mãi" (mốc quá hạn được phục hồi nguyên vẹn) - dọn để không
    // bị tick THẬT của các test SAU trong file này (nếu có) nhặt nhầm.
    await jobStore.deleteJob(ACC, threadId, job.id);
  });
});
