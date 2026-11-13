/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B12 (B9/B10/B11) — schedule_task safety: owner check, site lock, two-turn card,
// read-back ⇒ backend_failed, ambiguous, id prefix, pause / resume, journal row BEFORE the delete, outreach system path, list scope "mine".
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { loiCuaTool } from "./tool-failure-result-test-helper.js";

let dataDir: string;
let toolModule: typeof import("./schedule-task-tool.js");
let actions: typeof import("./schedule-task-actions.js");
let guard: typeof import("./schedule-task-guard.js");
let store: typeof import("../../scheduler/scheduled-job-store.js");
let database: typeof import("../../conversation/database.js");
type ToolContext = import("./tool-registry.js").ToolContext;
let original: Record<string, unknown>;

before(async () => {
  dataDir = setupTestEnv();
  toolModule = await import("./schedule-task-tool.js");
  actions = await import("./schedule-task-actions.js");
  guard = await import("./schedule-task-guard.js");
  store = await import("../../scheduler/scheduled-job-store.js");
  database = await import("../../conversation/database.js");
  original = { ...actions.scheduleBackend };
});

afterEach(() => {
  Object.assign(actions.scheduleBackend, original);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const msg = (o: Partial<ParsedMessage> = {}): ParsedMessage => ({
  accountId: "acc-s",
  threadId: "t-1",
  threadType: 0,
  isGroup: false,
  senderId: "u-1",
  senderName: "Hải",
  text: "",
  images: [],
  msgId: "m1",
  cliMsgId: "c1",
  isSelf: false,
  mentionsMe: true,
  rawData: {},
  ...o,
});

function makeCtx(m: Partial<ParsedMessage> = {}, extra: Partial<ToolContext> = {}, ownerUserId = "owner-1"): ToolContext {
  return {
    port: { surface: "zalo_personal", zalo: {} as API },
    account: {
      id: "acc-s", label: "Test", enabled: true, agentId: "agent-test", allowlist: { mode: "all" as const, userIds: [] }, groupRequireMention: true, respondToGroups: true,
      groupPassiveListen: true, autoReactEnabled: true, autoReactIcon: "heart", typingIndicatorEnabled: true, disabledTools: [], ownerUserId, autoKickFloodEnabled: false,
      tenantId: 0, mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
    },
    agent: fakeAgentProfile(),
    message: msg(m),
    batch: [],
    ...extra,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const run = (ctx: ToolContext, input: unknown, toolCallId = "call_model_1"): Promise<any> => (toolModule.createScheduleTaskTool(ctx) as any).execute(input, { toolCallId, messages: [] });
const tokenOf = (r: unknown): string => /confirm_token="(sch-[0-9a-f]+)"/.exec(String(r))?.[1] ?? "";
const job = (o: Partial<import("../../scheduler/scheduled-job-store.js").CreateScheduledJobInput> = {}) =>
  store.createJob({ accountId: "acc-s", threadId: "t-1", threadType: 0, name: "Nhắc cào FB 10:00", kind: "message", payload: "cào FB", schedule: { kind: "every", minutes: 60 }, createdBy: "u-1", ...o });

describe("S145-B9 — quyền huỷ / sửa", () => {
  it("not_owner: người khác trong nhóm không huỷ được lịch của u-1, lịch còn nguyên, không lộ tên", async () => {
    const j = await job({ threadId: "g-1", threadType: 1, name: "Lịch riêng của Hải" });
    const r = await run(makeCtx({ threadId: "g-1", isGroup: true, threadType: 1, senderId: "u-2" }), { action: "cancel", id: j.id });
    assert.equal(r.code, "schedule_not_owner");
    assert.doesNotMatch(loiCuaTool(r), /Lịch riêng của Hải/);
    assert.ok(await store.getJob("acc-s", "g-1", j.id));
  });

  it("chủ số (UID chủ) và quản trị (cap manage_options) huỷ được lịch người khác tạo", async () => {
    const a = await job({ threadId: "g-2", threadType: 1 });
    const owner = makeCtx({ threadId: "g-2", isGroup: true, threadType: 1, senderId: "owner-1" });
    const card = await run(owner, { action: "cancel", id: a.id });
    assert.match(String(await run(owner, { action: "cancel", id: a.id, confirm_token: tokenOf(card) })), /Đã hủy/);
    const b = await job({ threadId: "g-2", threadType: 1 });
    const mgr = makeCtx({ threadId: "g-2", isGroup: true, threadType: 1, senderId: "u-9" }, { axis: { role: "staff", caps: ["manage_options"], userHash: "ab".repeat(32) } as never });
    assert.equal(guard.callerOf(mgr).role, "manager");
    const card2 = await run(mgr, { action: "cancel", id: b.id });
    assert.match(String(await run(mgr, { action: "cancel", id: b.id, confirm_token: tokenOf(card2) })), /Đã hủy/);
  });

  it("locked_site: lịch origin=site bị khoá kể cả với chủ số", async () => {
    const j = await job({ origin: "site", siteEventId: 77, siteRev: 1, createdBy: "owner-1" });
    const r = await run(makeCtx({ senderId: "owner-1" }), { action: "cancel", id: j.id });
    assert.equal(r.code, "schedule_locked_site");
    assert.match(loiCuaTool(r), /tab Lịch trên web/);
  });

  it("outreach: tin gửi thay đã hẹn chỉ xem (Q145-4)", async () => {
    const j = await job({ threadId: "t-recipient", createdBy: "outreach:od_1", name: "Gửi thay: Lan" });
    const owner = makeCtx({ senderId: "owner-1" });
    const list = await run(owner, { action: "list", scope: "mine" });
    assert.match(String(list), /Gửi thay: Lan.*gửi thay — chỉ xem/);
    const r = await run(owner, { action: "cancel", id: j.id });
    assert.equal(r.code, "schedule_locked_outreach");
  });
});

describe("S145-B9 — thẻ xác nhận hai lượt + read_back", () => {
  it("cancel: lượt 1 chỉ hỏi (chưa xoá), lượt 2 với token ⇒ xoá, getJob null; token dùng một lần", async () => {
    const j = await job({ threadId: "t-2" });
    const ctx = makeCtx({ threadId: "t-2" });
    const card = await run(ctx, { action: "cancel", id: j.id });
    assert.match(String(card), new RegExp(`Huỷ lịch ${j.id.slice(0, 6)} 'Nhắc cào FB 10:00'`));
    assert.ok(await store.getJob("acc-s", "t-2", j.id), "lượt 1 không xoá");
    const tok = tokenOf(card);
    const done = await run(ctx, { action: "cancel", confirm_token: tok, id: "" });
    assert.match(String(done), /Đã hủy lịch "Nhắc cào FB 10:00"/);
    assert.equal(await store.getJob("acc-s", "t-2", j.id), undefined);
    const again = await run(ctx, { action: "cancel", id: j.id, confirm_token: tok });
    assert.equal(again.code, "schedule_not_found", "token đã dùng ⇒ không còn gì");
  });

  it("token của người khác không dùng được (gắn người gọi)", async () => {
    const j = await job({ threadId: "g-3", threadType: 1 });
    const owner = makeCtx({ threadId: "g-3", isGroup: true, threadType: 1, senderId: "owner-1" });
    const card = await run(owner, { action: "cancel", id: j.id });
    const other = makeCtx({ threadId: "g-3", isGroup: true, threadType: 1, senderId: "u-2" });
    const r = await run(other, { action: "cancel", id: j.id, confirm_token: tokenOf(card) });
    assert.equal(r.code, "schedule_not_owner");
    assert.ok(await store.getJob("acc-s", "g-3", j.id));
  });

  it("update đổi giờ: thẻ old → new, lượt 2 ghi + read_back{before, after}; đổi tên không cần thẻ", async () => {
    const j = await job({ threadId: "t-3", schedule: { kind: "cron", expr: "0 10 * * *", timeZone: "Asia/Ho_Chi_Minh" } });
    const ctx = makeCtx({ threadId: "t-3" });
    const card = await run(ctx, { action: "update", id: j.id, schedule: { kind: "cron", expr: "0 9 * * *" } });
    assert.match(String(card), /giờ: .*10:00.* → .*09:00/);
    assert.equal((await store.getJob("acc-s", "t-3", j.id))!.cronExpr, "0 10 * * *");
    const done = await run(ctx, { action: "update", id: j.id, confirm_token: tokenOf(card) });
    assert.match(String(done), /Đã cập nhật/);
    assert.match(String(done), /read_back: \{"before":\{.*"after":\{/);
    assert.equal((await store.getJob("acc-s", "t-3", j.id))!.cronExpr, "0 9 * * *");
    const rename = await run(ctx, { action: "update", id: j.id, name: "Nhắc cào FB 9h" });
    assert.match(String(rename), /Đã cập nhật lịch "Nhắc cào FB 9h"/);
  });

  it("read_back mismatch: xoá báo xong nhưng đọc lại vẫn còn ⇒ schedule_backend_failed, không nói đã huỷ", async () => {
    const j = await job({ threadId: "t-4" });
    const ctx = makeCtx({ threadId: "t-4" });
    actions.scheduleBackend.deleteJob = async () => true;
    const card = await run(ctx, { action: "cancel", id: j.id });
    const r = await run(ctx, { action: "cancel", id: j.id, confirm_token: tokenOf(card) });
    assert.equal(r.code, "schedule_backend_failed");
    assert.doesNotMatch(loiCuaTool(r), /^Đã/);
    assert.ok(await store.getJob("acc-s", "t-4", j.id));
  });

  it("update ném lỗi ⇒ schedule_backend_failed", async () => {
    const j = await job({ threadId: "t-5" });
    const ctx = makeCtx({ threadId: "t-5" });
    actions.scheduleBackend.updateJob = async () => {
      throw new Error("db down");
    };
    const card = await run(ctx, { action: "update", id: j.id, payload: "nội dung mới" });
    const r = await run(ctx, { action: "update", id: j.id, confirm_token: tokenOf(card) });
    assert.equal(r.code, "schedule_backend_failed");
  });

  it("S145-B11: dòng sổ schedule.changed được ghi TRƯỚC khi xoá; lỗi sổ không chặn việc huỷ", async () => {
    const j = await job({ threadId: "t-6" });
    const ctx = makeCtx({ threadId: "t-6" });
    const order: string[] = [];
    const del = original.deleteJob as typeof store.deleteJob;
    actions.scheduleBackend.recordChange = async (_c, ch) => {
      order.push(`journal:${ch.action}:${ch.before ? "before" : "-"}:${ch.caller.role}`);
      throw new Error("site down");
    };
    actions.scheduleBackend.deleteJob = async (...a) => {
      order.push("delete");
      return del(...a);
    };
    const card = await run(ctx, { action: "cancel", id: j.id });
    const r = await run(ctx, { action: "cancel", id: j.id, confirm_token: tokenOf(card) });
    assert.match(String(r), /Đã hủy/);
    assert.equal(order[0]!.startsWith("journal:cancel:before"), true);
    assert.equal(order[1], "delete");
  });

  it("dòng sổ: payload đúng hình (schedule_ref, action, before, actor{principal, role}, backend_receipt) — không chứa nội dung payload", async () => {
    const { scheduleChangedEntry, snapshotOf } = await import("./schedule-task-audit.js");
    const j = await job({ threadId: "t-7", payload: "BÍ MẬT nội dung" });
    const e = scheduleChangedEntry({ job: j, action: "cancel", before: snapshotOf(j), after: null, caller: guard.callerOf(makeCtx({ threadId: "t-7" })), channel: "zalo_personal", receipt: { ok: null, read_back: null }, at: new Date().toISOString() });
    assert.equal(e.kind, "schedule.changed");
    const card = e.card as Record<string, any>;
    assert.equal(card.schedule_ref, `sch:${j.id}`);
    assert.equal(card.action, "cancel");
    assert.deepEqual(Object.keys(card.actor).sort(), ["principal", "role"]);
    assert.match(String(e.idempotency_key), /^chat:[0-9a-f]{24}$/);
    assert.doesNotMatch(JSON.stringify(e), /BÍ MẬT/);
  });
});

describe("S145-B9 — tìm đúng lịch: tiền tố id, tên, mơ hồ", () => {
  it("id rút gọn ≥ 6 ký tự (duy nhất) được nhận; < 6 ký tự ⇒ not_found", async () => {
    const j = await job({ threadId: "t-8" });
    const ctx = makeCtx({ threadId: "t-8" });
    assert.match(String(await run(ctx, { action: "cancel", id: j.id.slice(0, 6) })), /CHƯA thay đổi gì/);
    assert.equal((await run(ctx, { action: "cancel", id: j.id.slice(0, 5) })).code, "schedule_not_found");
  });

  it("2 lịch cùng 10h / cùng tên ⇒ schedule_ambiguous{candidates}, không huỷ lịch nào", async () => {
    const tz = { kind: "cron" as const, expr: "0 10 * * *", timeZone: "Asia/Ho_Chi_Minh" };
    const a = await job({ threadId: "t-9", name: "Nhắc uống nước", schedule: tz });
    const b = await job({ threadId: "t-9", name: "Nhắc gọi khách", schedule: tz });
    const ctx = makeCtx({ threadId: "t-9" });
    const r = await run(ctx, { action: "cancel", id: "10h" });
    assert.equal(r.code, "schedule_ambiguous");
    assert.deepEqual(r.candidates.map((c: { id: string }) => c.id).sort(), [a.id, b.id].sort());
    const byName = await run(ctx, { action: "cancel", id: "nhắc" });
    assert.equal(byName.code, "schedule_ambiguous");
    assert.equal((await store.listJobsForThread("acc-s", "t-9")).length, 2);
    assert.match(String(await run(ctx, { action: "cancel", id: "uống nước" })), /CHƯA thay đổi gì/);
  });

  it("resolveJob thuần: id đúng thắng, tiền tố trùng ⇒ ambiguous", () => {
    const mk = (id: string, name: string) => ({ id, name, nextRunAt: null }) as never;
    assert.equal(guard.resolveJob([mk("abcdef111111", "x"), mk("abcdef222222", "y")], "abcdef", "Asia/Ho_Chi_Minh").kind, "ambiguous");
    assert.equal(guard.resolveJob([mk("abcdef111111", "x"), mk("abcdef222222", "y")], "abcdef1", "Asia/Ho_Chi_Minh").kind, "one");
    assert.equal(guard.timeOfQuery("9h30"), "09:30");
  });
});

describe("S145-B10 — pause / resume + list mine", () => {
  it("pause ⇒ enabled=0 đọc lại; resume ⇒ enabled=1 + next_run tính lại từ bây giờ", async () => {
    const j = await job({ threadId: "t-10", schedule: { kind: "every", minutes: 60 } });
    const ctx = makeCtx({ threadId: "t-10" });
    const p = await run(ctx, { action: "pause", id: j.id });
    assert.match(String(p), /Đã tạm dừng/);
    assert.equal((await store.getJob("acc-s", "t-10", j.id))!.enabled, false);
    const t0 = Date.now();
    const r = await run(ctx, { action: "resume", id: j.id });
    assert.match(String(r), /Đã bật lại/);
    const after = (await store.getJob("acc-s", "t-10", j.id))!;
    assert.equal(after.enabled, true);
    const next = Date.parse(after.nextRunAt!);
    assert.ok(next >= t0 + 59 * 60_000 && next <= Date.now() + 61 * 60_000, "next run = bây giờ + 60 phút");
  });

  it("listJobsForCreator: mọi thread của người tạo ở số này; includeOutreach thêm tin gửi thay", async () => {
    await job({ accountId: "acc-m", threadId: "a", createdBy: "u-7" });
    await job({ accountId: "acc-m", threadId: "b", createdBy: "u-7" });
    await job({ accountId: "acc-m", threadId: "c", createdBy: "u-8" });
    await job({ accountId: "acc-m", threadId: "d", createdBy: "outreach:od_9" });
    await job({ accountId: "acc-other", threadId: "a", createdBy: "u-7" });
    assert.equal((await store.listJobsForCreator("acc-m", "u-7")).length, 2);
    assert.equal((await store.listJobsForCreator("acc-m", "u-7", { includeOutreach: true })).length, 3);
    assert.equal((await store.listJobsForCreator("acc-m", "")).length, 0);
  });

  it("list scope=mine gộp lịch ở cuộc trò chuyện khác (ghi rõ), lịch site ghi khoá; scope mặc định giữ dòng '- id: … | \"name\"'", async () => {
    await job({ threadId: "t-11a", createdBy: "u-11", name: "Nhắc A" });
    await job({ threadId: "t-11b", createdBy: "u-11", name: "Nhắc B", origin: "site", siteEventId: 911, siteRev: 1 });
    const ctx = makeCtx({ threadId: "t-11a", senderId: "u-11" });
    const mine = String(await run(ctx, { action: "list", scope: "mine" }));
    assert.match(mine, /"Nhắc A"/);
    assert.match(mine, /"Nhắc B".*ở cuộc trò chuyện khác.*nguồn: site \(khoá/);
    const thread = String(await run(ctx, { action: "list" }));
    assert.match(thread, /^- id: \S+ \| "Nhắc A" \|/);
    assert.doesNotMatch(thread, /Nhắc B/);
  });
});

describe("S145-B9 — đường hệ thống outreach-flow (không thẻ)", () => {
  it("system_confirmed + toolCallId cell-flow-… ⇒ huỷ ngay; cùng cờ từ lời gọi model ⇒ vẫn ra thẻ", async () => {
    const a = await job({ threadId: "t-12", name: "Nhắc: gọi chị Lan" });
    const ctx = makeCtx({ threadId: "t-12" });
    const fromModel = await run(ctx, { action: "cancel", id: a.id, system_confirmed: true }, "toolu_123");
    assert.match(String(fromModel), /CHƯA thay đổi gì/);
    const sys = await run(ctx, { action: "cancel", id: a.id, system_confirmed: true }, "cell-flow-schedule_task");
    assert.match(String(sys), /^Đã hủy lịch "Nhắc: gọi chị Lan"/);
    assert.equal(await store.getJob("acc-s", "t-12", a.id), undefined);
  });

  it("schema: model không mang được system_confirmed (bị lược), pause cần id, cancel nhận confirm_token thay id", async () => {
    const { scheduleTaskInputSchema } = await import("./schedule-task-tool-schema.js");
    const p = scheduleTaskInputSchema.parse({ action: "cancel", id: "abc123", system_confirmed: true });
    assert.equal((p as Record<string, unknown>).system_confirmed, undefined);
    assert.equal(scheduleTaskInputSchema.safeParse({ action: "pause" }).success, false);
    assert.equal(scheduleTaskInputSchema.safeParse({ action: "cancel", confirm_token: "sch-0123456789" }).success, true);
    assert.deepEqual(scheduleTaskInputSchema.parse({ action: "list", scope: "mine" }), { action: "list", scope: "mine" });
  });
});
