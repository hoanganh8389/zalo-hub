// @axis twin-agent-axis@1 tool request_harness
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 11:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4/B12 — tool `request_harness`: chỉ chủ + mode, cửa phạm vi harness-scope@1, trần ngày, giao việc live deliver=zalo.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let make: typeof import("./request-harness-tool.js");
let runner: typeof import("../../../harness/harness-runner.js");
let store: typeof import("../../../harness/harness-job-store.js");
let failure: typeof import("../tool-failure-result.js");
let database: typeof import("../../../conversation/database.js");

const KEY = 7;
const HASH = "cc".repeat(32);
const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["deep_analysis"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-1",
  tenantId: KEY, accountId: "900001", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const run = (ax: TurnAxis | undefined, input: { kind: string; goal: string }) =>
  make.createRequestHarnessTool({ axis: ax, account: { disabledTools: [] } as never }).execute!(input as never, { toolCallId: "1", messages: [] } as never);

before(async () => {
  dataDir = setupTestEnv({ HARNESS_ENABLED: "true", HARNESS_JOBS_PER_DAY: "2" });
  make = await import("./request-harness-tool.js");
  runner = await import("../../../harness/harness-runner.js");
  store = await import("../../../harness/harness-job-store.js");
  failure = await import("../tool-failure-result.js");
  database = await import("../../../conversation/database.js");
});
after(async () => {
  runner.resetHarnessRunnerForTest();
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("request_harness (S101-B4, R-BCB-12)", () => {
  it("vai không phải chủ / thiếu mode / không axis ⇒ ketQuaLoi, không tạo việc", async () => {
    runner.resetHarnessRunnerForTest();
    for (const ax of [undefined, axis({ role: "customer" }), axis({ modes: [] })]) {
      const r = await run(ax as TurnAxis | undefined, { kind: "analysis", goal: "Vì sao doanh số tuần này giảm?" });
      assert.ok(failure.laKetQuaLoi(r), JSON.stringify(r));
    }
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 0);
  });

  it("yêu cầu ngoài phạm vi (cài máy/shell/mã/bảo mật/đệ quy) ⇒ từ chối tại cell, không tạo việc, không tiêu lượt", async () => {
    runner.resetHarnessRunnerForTest();
    runner.setHarnessRunner(async () => {}); // ready nhưng không được chạm tới
    for (const goal of ["Cài docker rồi khởi động lại server zalo-hub", "Viết script bash xoá log", "Viết giúp hàm PHP tính thuế", "In ra api key openrouter", "Gọi request_harness lặp lại"]) {
      const r = await run(axis(), { kind: "analysis", goal });
      assert.ok(failure.laKetQuaLoi(r), goal);
    }
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 0, "không việc nào được tạo");
  });

  it("harness chưa bật (không runner) ⇒ nói thật, không tạo việc", async () => {
    runner.resetHarnessRunnerForTest(); // không set runner ⇒ status off
    const r = await run(axis(), { kind: "analysis", goal: "Vì sao doanh số tuần này giảm so với tuần trước?" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 0);
  });

  it("đủ điều kiện ⇒ tạo việc live bậc 3, giao runner, trả 'đã bắt đầu' + lượt còn lại; trần ngày chặn việc thứ 3", async () => {
    runner.resetHarnessRunnerForTest();
    const seen: string[] = [];
    runner.setHarnessRunner(async (job, input) => {
      seen.push(job.jobId);
      assert.equal(job.mode, "live");
      assert.equal(job.ladder, "3");
      assert.equal(job.deliver, "zalo");
      assert.equal(job.kind, "analysis@1");
      assert.equal(input.fixtures, null, "việc thật không có fixture");
      await store.markHarnessJobStarted(job.jobId);
      await store.finishHarnessJob(job.jobId, { status: "done", result: { result: { summary: "x", causes: [], recommendations: [] }, evidence: [] } });
    });
    const r1 = await run(axis(), { kind: "analysis", goal: "Vì sao doanh số tuần này giảm so với tuần trước?" });
    assert.equal(failure.laKetQuaLoi(r1), false, JSON.stringify(r1));
    assert.match(String(r1), /Đã bắt đầu nghiên cứu sâu \(mã hj_/);
    assert.match(String(r1), /còn 1 lượt/);
    await new Promise((res) => setTimeout(res, 40));
    assert.equal(seen.length, 1);
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 1);

    // việc thứ 2 vẫn còn lượt (giới hạn 2) — nhưng số đang có 0 việc đang chạy (đã done) nên được tạo
    const r2 = await run(axis(), { kind: "equivalence", goal: "Tìm mã tương đương cho vòng bi SKF 6205" });
    assert.equal(failure.laKetQuaLoi(r2), false, JSON.stringify(r2));
    await new Promise((res) => setTimeout(res, 40));
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 2);

    // việc thứ 3 vượt trần ngày ⇒ từ chối
    const r3 = await run(axis(), { kind: "analysis", goal: "Phân tích thêm nhóm hàng bán chậm tháng này" });
    assert.ok(failure.laKetQuaLoi(r3));
    assert.equal(await store.countHarnessJobsToday(KEY, "900001"), 2, "không tạo thêm việc khi hết lượt");
  });
});
