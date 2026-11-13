import assert from "node:assert/strict";
import { loiCuaTool } from "./tool-failure-result-test-helper.js";
import { after, before, describe, it } from "node:test";
import { DateTime } from "luxon";
import type { API } from "zca-js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";

// Mốc "once" phải luôn ở TƯƠNG LAI so với giờ chạy test thật (parseSchedule từ
// chối mốc quá khứ) - +7 ngày cách xa hiện tại đủ để không tự "hết hạn" theo
// thời gian, khác bản cũ hardcode "2026-08-01" từng tự rơi vào quá khứ đúng
// ngày đó và làm test đỏ vĩnh viễn từ hôm sau.
const ONCE_TEST_MOMENT = DateTime.now()
  .setZone("Asia/Ho_Chi_Minh")
  .plus({ days: 7 })
  .set({ minute: 0, second: 0, millisecond: 0 });
const ONCE_TEST_DATE = ONCE_TEST_MOMENT.toFormat("yyyy-LL-dd");
const ONCE_TEST_TIME = ONCE_TEST_MOMENT.toFormat("HH:mm");
const ONCE_TEST_DATE_VN = ONCE_TEST_MOMENT.toFormat("dd/LL/yyyy");
const ONCE_TEST_RUN_AT_UTC = ONCE_TEST_MOMENT.toUTC().toJSDate().toISOString();

// Kéo theo env + DB nên phải setupTestEnv trước, import động sau
let dataDir: string;
let toolModule: typeof import("./schedule-task-tool.js");
let store: typeof import("../../scheduler/scheduled-job-store.js");
let tuning: typeof import("../../config/runtime-tuning-settings.js");
let database: typeof import("../../conversation/database.js");
type ToolContext = import("./tool-registry.js").ToolContext;

before(async () => {
  dataDir = setupTestEnv();
  toolModule = await import("./schedule-task-tool.js");
  store = await import("../../scheduler/scheduled-job-store.js");
  tuning = await import("../../config/runtime-tuning-settings.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

function msg(overrides: Partial<ParsedMessage> = {}): ParsedMessage {
  return {
    accountId: "acc-1",
    threadId: "t-1",
    threadType: 1,
    isGroup: true,
    senderId: "u-1",
    senderName: "Hải",
    text: "",
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: true,
    rawData: {},
    ...overrides,
  };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    port: { surface: "zalo_personal", zalo: {} as API },
    account: {
      id: "acc-1",
      label: "Test",
      enabled: true,
      agentId: "agent-test",
      allowlist: { mode: "all" as const, userIds: [] },
      groupRequireMention: true,
      respondToGroups: true,
      groupPassiveListen: true,
      autoReactEnabled: true,
      autoReactIcon: "heart",
      typingIndicatorEnabled: true,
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
    },
    agent: fakeAgentProfile(),
    message: msg(),
    batch: [],
    ...overrides,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const run = (ctx: ToolContext, input: unknown): Promise<string> =>
  (toolModule.createScheduleTaskTool(ctx) as any).execute(input, {});
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9 — cancel / update go through the confirm card: turn 1 returns the token, turn 2 writes
const tokenOf = (r: unknown): string => /confirm_token="(sch-[0-9a-f]+)"/.exec(String(r))?.[1] ?? "";
const runConfirmed = async (ctx: ToolContext, input: Record<string, unknown>): Promise<string> => {
  const card = await run(ctx, input);
  const token = tokenOf(card);
  if (!token) return card;
  return run(ctx, { ...input, confirm_token: token });
};

describe("schedule_task - action create", () => {
  it("once date+time quy đổi đúng UTC (BOT_TIMEZONE mặc định Asia/Ho_Chi_Minh), không phụ thuộc TZ tiến trình", async () => {
    const originalTz = process.env.TZ;
    try {
      for (const tz of ["UTC", "America/New_York"]) {
        process.env.TZ = tz;
        const ctx = makeCtx({ message: msg({ threadId: `t-once-${tz}` }) });
        const result = await run(ctx, {
          action: "create",
          name: "Nhắc họp",
          kind: "message",
          payload: "Họp với anh Nam",
          schedule: { kind: "once", date: ONCE_TEST_DATE, time: ONCE_TEST_TIME },
        });

        const [job] = await store.listJobsForThread("acc-1", `t-once-${tz}`);
        assert.equal(job?.runAt, ONCE_TEST_RUN_AT_UTC, `TZ=${tz} phải ra đúng cùng 1 mốc UTC`);
        assert.match(
          result,
          new RegExp(`${ONCE_TEST_TIME} ngày ${ONCE_TEST_DATE_VN.replace(/\//g, "\\/")}`),
          "phải đọc lại đúng mốc giờ cho người dùng xác nhận",
        );
      }
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });

  it("kind='agent' lưu đúng payload là prompt, trả về id để list/cancel sau này dùng", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-agent" }) });
    const result = await run(ctx, {
      action: "create",
      name: "Báo cáo sáng",
      kind: "agent",
      payload: "Tóm tắt tin công nghệ nổi bật hôm nay",
      schedule: { kind: "every", minutes: 60 },
    });

    const [job] = await store.listJobsForThread("acc-1", "t-agent");
    assert.equal(job?.kind, "agent");
    assert.equal(job?.payload, "Tóm tắt tin công nghệ nổi bật hôm nay");
    assert.match(result, new RegExp(job!.id));
  });

  // [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — "mỗi sáng 8h đăng bài web" nói trên Zalo ⇒ lịch agent mang kịch bản đăng
  it("publish_scenario: chủ có mode automation, chat 1-1, kịch bản có trong gói ⇒ lưu kèm kịch bản, chạy như lượt job_due", async () => {
    const wf = await import("../../scheduler/site-workflow-job.js");
    const axis = { role: "owner", modes: ["automation"], automationItems: [{ slug: "web_post", name: "Đăng bài web", status: "usable" }, { slug: "fb_post", name: "Đăng FB", status: "not_configured" }] } as never;
    const ok = makeCtx({ message: msg({ threadId: "t-pub", isGroup: false, threadType: 0 }), axis });
    const res = await run(ok, { action: "create", name: "Đăng web 8h", kind: "agent", payload: "Viết bài về chăm da rồi đăng.", schedule: { kind: "cron", expr: "0 8 * * *" }, publish_scenario: "web_post" });
    const [job] = await store.listJobsForThread("acc-1", "t-pub");
    assert.equal(job?.publishScenario, "web_post");
    assert.equal(wf.bizcityIsWorkflowAnchorJob(job!), true);
    assert.match(res, /web_post/);

    const refuse = async (ctx: ToolContext, input: Record<string, unknown>, re: RegExp, thread: string) => {
      const r = await run(ctx, { action: "create", name: "x", kind: "agent", payload: "x", schedule: { kind: "cron", expr: "0 8 * * *" }, publish_scenario: "web_post", ...input });
      assert.match(loiCuaTool(r), re);
      assert.equal((await store.listJobsForThread("acc-1", thread)).length, 0, `no job on ${thread}`);
    };
    await refuse(makeCtx({ message: msg({ threadId: "t-pub-msg", isGroup: false }), axis }), { kind: "message" }, /kind='agent'/, "t-pub-msg");
    await refuse(makeCtx({ message: msg({ threadId: "t-pub-group", isGroup: true }), axis }), {}, /nhóm/, "t-pub-group");
    await refuse(makeCtx({ message: msg({ threadId: "t-pub-mode", isGroup: false }), axis: { role: "owner", modes: ["notebook"], automationItems: [{ slug: "web_post", name: "Đăng bài web", status: "usable" }] } as never }), {}, /mode automation/, "t-pub-mode"); // [2026-10-26 Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B12: mã ĐÚNG mà thiếu quyền vẫn từ chối
    // [2026-10-26 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B12 (D141-15, T141-14): mã kịch bản KHÔNG có trên website ⇒ bỏ, lịch vẫn được đặt, có ghi chú
    const rSlug = await run(makeCtx({ message: msg({ threadId: "t-pub-slug", isGroup: false, threadType: 0 }), axis }), { action: "create", name: "Tin nóng 8h", kind: "agent", payload: "Tìm tin nóng", schedule: { kind: "cron", expr: "0 8,13 * * *" }, publish_scenario: "tin_nong" });
    assert.match(String(rSlug), /Đã tạo lịch/);
    assert.match(String(rSlug), /Kịch bản «tin_nong» không có trên website/);
    const [jSlug] = await store.listJobsForThread("acc-1", "t-pub-slug");
    assert.equal(jSlug?.publishScenario ?? null, null);
    assert.equal(jSlug?.cronExpr, "0 8,13 * * *");
    await refuse(makeCtx({ message: msg({ threadId: "t-pub-off", isGroup: false }), axis }), { publish_scenario: "fb_post" }, /chưa dùng được/, "t-pub-off");
  });

  it("job ghim cứng vào (accountId, threadId) của người tạo - không có tham số đích khác", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-pin", senderId: "u-pin" }) });
    await run(ctx, {
      action: "create",
      name: "x",
      kind: "message",
      payload: "y",
      schedule: { kind: "every", minutes: 30 },
    });

    const [job] = await store.listJobsForThread("acc-1", "t-pin");
    assert.equal(job?.accountId, "acc-1");
    assert.equal(job?.threadId, "t-pin");
    assert.equal(job?.createdBy, "u-pin");
  });

  it("người NGOÀI allowlist bị từ chối tạo lịch - job không được lưu", async () => {
    const ctx = makeCtx({
      account: { ...makeCtx().account, allowlist: { mode: "list", userIds: ["u-duoc-phep"] } },
      message: msg({ threadId: "t-allowlist-tu-choi", senderId: "u-la" }),
    });

    const result = await run(ctx, {
      action: "create",
      name: "x",
      kind: "message",
      payload: "y",
      schedule: { kind: "every", minutes: 30 },
    });

    assert.match(loiCuaTool(result), /allowlist|danh sách được phép/i);
    assert.equal((await store.listJobsForThread("acc-1", "t-allowlist-tu-choi")).length, 0, "không được tạo job nào");
  });

  it("người TRONG allowlist tạo được lịch bình thường", async () => {
    const ctx = makeCtx({
      account: { ...makeCtx().account, allowlist: { mode: "list", userIds: ["u-duoc-phep"] } },
      message: msg({ threadId: "t-allowlist-ok", senderId: "u-duoc-phep" }),
    });

    await run(ctx, {
      action: "create",
      name: "x",
      kind: "message",
      payload: "y",
      schedule: { kind: "every", minutes: 30 },
    });

    assert.equal((await store.listJobsForThread("acc-1", "t-allowlist-ok")).length, 1);
  });

  it("chạm trần SCHEDULER_MAX_JOBS_PER_THREAD job đang bật thì bị từ chối", async () => {
    await tuning.setTuning("SCHEDULER_MAX_JOBS_PER_THREAD", 2);
    try {
      const ctx = makeCtx({ message: msg({ threadId: "t-cap" }) });
      const create = (name: string) =>
        run(ctx, { action: "create", name, kind: "message", payload: "p", schedule: { kind: "every", minutes: 30 } });

      await create("job 1");
      await create("job 2");
      const ketQua = await create("job 3 - phải bị chặn");

      assert.match(loiCuaTool(ketQua), /trần|chạm|đủ 2/i);
      assert.equal((await store.listJobsForThread("acc-1", "t-cap")).length, 2, "job thứ 3 không được lưu");
    } finally {
      await tuning.setTuning("SCHEDULER_MAX_JOBS_PER_THREAD", null);
    }
  });

  it("job đã TẮT không tính vào trần - hủy bớt rồi vẫn tạo lại được", async () => {
    await tuning.setTuning("SCHEDULER_MAX_JOBS_PER_THREAD", 1);
    try {
      const ctx = makeCtx({ message: msg({ threadId: "t-cap-tat" }) });
      await run(ctx, {
        action: "create",
        name: "job 1",
        kind: "message",
        payload: "p",
        schedule: { kind: "every", minutes: 30 },
      });
      const [job1] = await store.listJobsForThread("acc-1", "t-cap-tat");
      await store.setEnabled("acc-1", "t-cap-tat", job1!.id, false);

      const ketQua = await run(ctx, {
        action: "create",
        name: "job 2",
        kind: "message",
        payload: "p",
        schedule: { kind: "every", minutes: 30 },
      });
      assert.doesNotMatch(ketQua, /trần|chạm/i, "job đã tắt không được tính vào trần");
    } finally {
      await tuning.setTuning("SCHEDULER_MAX_JOBS_PER_THREAD", null);
    }
  });

  it("lịch không hợp lệ (every quá dày) trả câu lỗi có chữ, KHÔNG throw, không lưu job", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-invalid-every" }) });
    const result = await run(ctx, {
      action: "create",
      name: "x",
      kind: "message",
      payload: "y",
      schedule: { kind: "every", minutes: 1 },
    });

    assert.match(loiCuaTool(result), /tối thiểu|spam/i);
    assert.equal((await store.listJobsForThread("acc-1", "t-invalid-every")).length, 0);
  });

  it("lịch once đã ở quá khứ trả câu lỗi có chữ, không lưu job", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-invalid-past" }) });
    const result = await run(ctx, {
      action: "create",
      name: "x",
      kind: "message",
      payload: "y",
      schedule: { kind: "once", date: "2020-01-01", time: "08:00" },
    });

    assert.match(loiCuaTool(result), /quá khứ/);
    assert.equal((await store.listJobsForThread("acc-1", "t-invalid-past")).length, 0);
  });
});

describe("schedule_task - action list", () => {
  it("chỉ liệt kê job của đúng thread, không lẫn thread khác", async () => {
    const ctxA = makeCtx({ message: msg({ threadId: "t-list-a" }) });
    const ctxB = makeCtx({ message: msg({ threadId: "t-list-b" }) });
    await run(ctxA, { action: "create", name: "A1", kind: "message", payload: "p", schedule: { kind: "every", minutes: 30 } });
    await run(ctxB, { action: "create", name: "B1", kind: "message", payload: "p", schedule: { kind: "every", minutes: 30 } });

    const result = await run(ctxA, { action: "list" });
    assert.match(result, /A1/);
    assert.doesNotMatch(result, /B1/, "không được thấy job của thread khác");
  });

  it("thread chưa có job nào thì trả câu rõ ràng, không phải chuỗi rỗng", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-list-rong" }) });
    const result = await run(ctx, { action: "list" });
    assert.match(result, /chưa có lịch/i);
  });
});

describe("schedule_task - action cancel", () => {
  it("hủy đúng job của thread mình - job biến mất khỏi list", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-cancel-ok" }) });
    await run(ctx, { action: "create", name: "x", kind: "message", payload: "p", schedule: { kind: "every", minutes: 30 } });
    const [job] = await store.listJobsForThread("acc-1", "t-cancel-ok");

    const card = await run(ctx, { action: "cancel", id: job!.id });
    assert.match(String(card), /CHƯA thay đổi gì/);
    assert.equal((await store.listJobsForThread("acc-1", "t-cancel-ok")).length, 1, "lượt 1 chỉ hỏi, chưa xoá");
    const result = await run(ctx, { action: "cancel", id: job!.id, confirm_token: tokenOf(card) });
    assert.match(result, /Đã hủy/);
    assert.equal((await store.listJobsForThread("acc-1", "t-cancel-ok")).length, 0);
  });

  it("hủy job của THREAD KHÁC bị từ chối - job vẫn còn nguyên (chặn IDOR ở tầng store)", async () => {
    const ctxOwner = makeCtx({ message: msg({ threadId: "t-cancel-chu" }) });
    await run(ctxOwner, {
      action: "create",
      name: "job của chủ",
      kind: "message",
      payload: "p",
      schedule: { kind: "every", minutes: 30 },
    });
    const [job] = await store.listJobsForThread("acc-1", "t-cancel-chu");

    const ctxKhac = makeCtx({ message: msg({ threadId: "t-cancel-la", senderId: "u-2" }) });
    const result = await runConfirmed(ctxKhac, { action: "cancel", id: job!.id });

    assert.match(loiCuaTool(result), /Không tìm thấy/);
    assert.equal((await store.getJob("acc-1", "t-cancel-chu", job!.id))?.id, job!.id, "job của chủ vẫn còn nguyên");
  });

  it("id không tồn tại trả câu rõ ràng, không throw", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-cancel-khong-ton-tai" }) });
    const result = await run(ctx, { action: "cancel", id: "khong-ton-tai" });
    assert.match(loiCuaTool(result), /Không tìm thấy/);
  });
});

describe("schedule_task - action update", () => {
  it("sửa payload và lịch - đọc lại thấy đúng giá trị mới", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-update-ok" }) });
    await run(ctx, {
      action: "create",
      name: "cũ",
      kind: "message",
      payload: "nội dung cũ",
      schedule: { kind: "every", minutes: 30 },
    });
    const [job] = await store.listJobsForThread("acc-1", "t-update-ok");

    const result = await runConfirmed(ctx, {
      action: "update",
      id: job!.id,
      payload: "nội dung mới",
      schedule: { kind: "every", minutes: 60 },
    });

    assert.match(result, /Đã cập nhật/);
    assert.match(result, /read_back: {"before"/);
    const sau = (await store.getJob("acc-1", "t-update-ok", job!.id))!;
    assert.equal(sau.payload, "nội dung mới");
    assert.equal(sau.everyMinutes, 60);
  });

  it("sửa job của THREAD KHÁC bị từ chối - job vẫn còn nguyên giá trị cũ", async () => {
    const ctxOwner = makeCtx({ message: msg({ threadId: "t-update-chu" }) });
    await run(ctxOwner, {
      action: "create",
      name: "cũ",
      kind: "message",
      payload: "nội dung cũ",
      schedule: { kind: "every", minutes: 30 },
    });
    const [job] = await store.listJobsForThread("acc-1", "t-update-chu");

    const ctxKhac = makeCtx({ message: msg({ threadId: "t-update-la", senderId: "u-2" }) });
    const result = await runConfirmed(ctxKhac, { action: "update", id: job!.id, payload: "bị đổi trái phép" });

    assert.match(loiCuaTool(result), /Không tìm thấy/);
    assert.equal((await store.getJob("acc-1", "t-update-chu", job!.id))?.payload, "nội dung cũ");
  });

  it("đổi sang lịch không hợp lệ thì báo lỗi, KHÔNG áp phần thay đổi khác (all-or-nothing)", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-update-invalid" }) });
    await run(ctx, {
      action: "create",
      name: "cũ",
      kind: "message",
      payload: "nội dung cũ",
      schedule: { kind: "every", minutes: 30 },
    });
    const [job] = await store.listJobsForThread("acc-1", "t-update-invalid");

    const result = await run(ctx, {
      action: "update",
      id: job!.id,
      payload: "nội dung mới lẽ ra không được áp dụng",
      schedule: { kind: "every", minutes: 1 },
    });

    assert.match(loiCuaTool(result), /tối thiểu|spam/i);
    const sau = (await store.getJob("acc-1", "t-update-invalid", job!.id))!;
    assert.equal(sau.payload, "nội dung cũ", "lịch hỏng thì payload cũng không được đổi");
    assert.equal(sau.everyMinutes, 30);
  });
});

describe("schedule_task - schema đầu vào (đi qua inputSchema thật)", () => {
  const parse = (input: unknown) => (toolModule.createScheduleTaskTool(makeCtx()) as any).inputSchema.safeParse(input);

  it("action lạ bị chặn ngay ở schema", async () => {
    assert.equal(parse({ action: "delete" }).success, false);
  });

  it("create thiếu schedule bị chặn ngay ở schema", async () => {
    assert.equal(parse({ action: "create", name: "x", kind: "message", payload: "y" }).success, false);
  });

  it("schedule.kind='once' nhận cả 2 dạng date+time và inMinutes (không phải discriminatedUnion, không ném lỗi)", async () => {
    assert.equal(
      parse({
        action: "create",
        name: "x",
        kind: "message",
        payload: "y",
        schedule: { kind: "once", date: "2026-08-01", time: "15:00" },
      }).success,
      true,
    );
    assert.equal(
      parse({
        action: "create",
        name: "x",
        kind: "message",
        payload: "y",
        schedule: { kind: "once", inMinutes: 30 },
      }).success,
      true,
    );
  });

  it("cancel thiếu id bị chặn ngay ở schema", async () => {
    assert.equal(parse({ action: "cancel" }).success, false);
  });

  it("inMinutes vượt trần 525600 (1 năm) bị chặn ngay ở schema, không lọt xuống tới new Date() gây RangeError (Mục M3)", async () => {
    assert.equal(
      parse({
        action: "create",
        name: "x",
        kind: "message",
        payload: "y",
        schedule: { kind: "once", inMinutes: 999_999_999 },
      }).success,
      false,
    );
  });
});

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill (doc 102 §6.5, D102-5)
describe("schedule_task skill (S102-B7)", () => {
  it("chủ có mode notebook, chat 1-1, skill đã duyệt ⇒ lưu skill_name, chạy như lượt job_due; sai điều kiện ⇒ từ chối, không tạo lịch", async () => {
    const wf = await import("../../scheduler/site-workflow-job.js");
    const axis = { role: "owner", modes: ["notebook"], skillNames: ["nghien-cuu-dinh-duong"] } as never;
    const res = await run(makeCtx({ message: msg({ threadId: "t-skill", isGroup: false, threadType: 0 }), axis }), {
      action: "create",
      name: "Nghiên cứu thứ Hai",
      kind: "agent",
      payload: "Nghiên cứu mới về omega-3 và trí nhớ",
      schedule: { kind: "cron", expr: "0 8 * * 1" },
      skill: "nghien-cuu-dinh-duong",
    });
    const [job] = await store.listJobsForThread("acc-1", "t-skill");
    assert.equal(job?.skillName, "nghien-cuu-dinh-duong");
    assert.equal(wf.bizcityIsWorkflowAnchorJob(job!), true, "lượt chủ (không cô lập) như job_due");
    assert.match(res, /skill «nghien-cuu-dinh-duong»/);
    const letter = wf.bizcityWorkflowJobDueLetter(job!, 7, 1);
    assert.equal(letter.job.skill, "nghien-cuu-dinh-duong");

    const refuse = async (ctx: ToolContext, input: Record<string, unknown>, re: RegExp, thread: string) => {
      const r = await run(ctx, { action: "create", name: "x", kind: "agent", payload: "x", schedule: { kind: "cron", expr: "0 8 * * 1" }, skill: "nghien-cuu-dinh-duong", ...input });
      assert.match(loiCuaTool(r), re);
      assert.equal((await store.listJobsForThread("acc-1", thread)).length, 0, `no job on ${thread}`);
    };
    await refuse(makeCtx({ message: msg({ threadId: "t-sk-msg", isGroup: false }), axis }), { kind: "message" }, /kind='agent'/, "t-sk-msg");
    await refuse(makeCtx({ message: msg({ threadId: "t-sk-grp", isGroup: true }), axis }), {}, /nhóm/, "t-sk-grp");
    await refuse(makeCtx({ message: msg({ threadId: "t-sk-mode", isGroup: false }), axis: { role: "owner", modes: ["automation"], skillNames: ["nghien-cuu-dinh-duong"] } as never }), {}, /chưa có quyền dùng skill/, "t-sk-mode");
    // [2026-10-26 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B12: skill KHÔNG có trên website ⇒ bỏ, lịch vẫn được đặt
    const rSk = await run(makeCtx({ message: msg({ threadId: "t-sk-name", isGroup: false, threadType: 0 }), axis }), { action: "create", name: "x", kind: "agent", payload: "x", schedule: { kind: "cron", expr: "0 8 * * 1" }, skill: "khong-co-skill" });
    assert.match(String(rSk), /Skill «khong-co-skill» không có trên website/);
    assert.equal((await store.listJobsForThread("acc-1", "t-sk-name")).length, 1);
  });

  it("lượt job_due không có request_harness (lịch không đẻ việc nền)", async () => {
    const policy = await import("./job-due-tool-policy.js");
    assert.equal(policy.bizcityJobDueNativeAllowed("request_harness"), false);
    assert.equal(policy.bizcityJobDueNativeAllowed("web_search"), true);
  });
});

// [2026-10-26 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14/B15 (D141-16, T141-11…13) — action='create_many' + mã lô SB- + huỷ theo lô
describe("schedule_task create_many (S141-B14)", () => {
  // the AI SDK parses the model input with the schema before execute(): do the same here (create_many is transformed there)
  const runMany = async (ctx: ToolContext, input: Record<string, unknown>): Promise<string> => {
    const { scheduleTaskInputSchema } = await import("./schedule-task-tool-schema.js");
    return run(ctx, scheduleTaskInputSchema.parse(input));
  };
  const hours = (h: number, m = 0) => ({ kind: "cron" as const, expr: `${m} ${h} * * *` });
  it("3 việc khác nhau ⇒ 3 job, một câu trả lời có mã lô SB-; lịch hỏng được báo, các lịch còn lại vẫn đặt", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-many", isGroup: false, threadType: 0 }) });
    const res = await runMany(ctx, {
      action: "create_many",
      items: [
        { name: "Uống thuốc", kind: "message", payload: "Anh uống thuốc nhé", schedule: hours(8) },
        { name: "Ăn trưa", kind: "message", payload: "Anh ăn trưa nhé", schedule: hours(12) },
        { name: "Hỏng", kind: "message", payload: "x", schedule: { kind: "once", date: "không phải ngày", time: "??" } },
        { name: "Họp giao ban", kind: "message", payload: "Họp giao ban 9h", schedule: { kind: "cron", expr: "0 9 * * 1" } },
      ],
    });
    const text = String(res);
    assert.match(text, /Đã đặt 3 lịch \(SB-[A-Z0-9]{4}\)/);
    assert.match(text, /Chưa đặt:\n- «Hỏng»: /);
    const jobs = await store.listJobsForThread("acc-1", "t-many");
    assert.equal(jobs.length, 3);
    const ref = /\((SB-[A-Z0-9]{4})\)/.exec(text)![1]!;
    assert.ok(jobs.every((j) => j.name.endsWith(`[${ref}]`)));
    // T141-13: "huỷ SB-…" huỷ đủ lô
    const del = await runConfirmed(ctx, { action: "cancel", id: ref });
    assert.match(String(del), /Đã huỷ 3 lịch của lô/);
    assert.equal((await store.listJobsForThread("acc-1", "t-many")).length, 0);
  });

  it("T141-10: cùng một việc 8h và 13h ⇒ gộp thành MỘT cron '0 8,13 * * *'", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-merge", isGroup: false, threadType: 0 }) });
    const payload = "Tìm 5 tin nóng hôm nay về văn hoá, thể thao, du lịch, ca nhạc, công nghệ, sức khoẻ; mỗi tin một dòng kèm nguồn.";
    const res = await runMany(ctx, { action: "create_many", items: [{ name: "Tin nóng sáng", kind: "agent", payload, schedule: hours(8) }, { name: "Tin nóng trưa", kind: "agent", payload, schedule: hours(13) }] });
    assert.match(String(res), /Đã đặt 1 lịch/);
    assert.match(String(res), /gộp thành MỘT lịch cron/);
    const jobs = await store.listJobsForThread("acc-1", "t-merge");
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]?.cronExpr, "0 8,13 * * *");
  });

  it("lịch giống hệt lịch đang bật ⇒ bỏ, nói đã có; không có item nào hợp lệ ⇒ lỗi rõ", async () => {
    const ctx = makeCtx({ message: msg({ threadId: "t-dup", isGroup: false, threadType: 0 }) });
    const it = { name: "Uống thuốc", kind: "message", payload: "Anh uống thuốc", schedule: hours(8) };
    await runMany(ctx, { action: "create_many", items: [it] });
    const again = await runMany(ctx, { action: "create_many", items: [it] });
    assert.match(loiCuaTool(again), /đã có lịch id/);
    assert.equal((await store.listJobsForThread("acc-1", "t-dup")).length, 1);
    const none = await runMany(ctx, { action: "create_many", items: [{ name: "x", kind: "message", payload: "x", schedule: { kind: "once", date: "x", time: "y" } }] });
    assert.match(loiCuaTool(none), /Chưa đặt được lịch nào/);
  });

  it("action='create_many' thiếu items ⇒ schema từ chối; trần 10 item", async () => {
    const { scheduleTaskInputSchema } = await import("./schedule-task-tool-schema.js");
    assert.equal(scheduleTaskInputSchema.safeParse({ action: "create_many" }).success, false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `n${i}`, kind: "message", payload: "p", schedule: hours(8, i) }));
    assert.equal(scheduleTaskInputSchema.safeParse({ action: "create_many", items: eleven }).success, false);
  });
});
