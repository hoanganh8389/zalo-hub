// [2026-10-17 12:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B6/B7/B10 — gửi kèm file, hẹn giờ, nội dung riêng từng người.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { ReplyResult } from "../zalo/send-reply-in-parts.js";

const ACC = "acc-disp";
const OWNER = "910000000000000001";
const NAM = "910000000000000002";
const HA = "910000000000000003";

let dataDir: string;
let store: typeof import("./outreach-store.js");
let dispatch: typeof import("./outreach-dispatch.js");
let search: typeof import("./recipient-search.js");
let tools: typeof import("../agent/tools/outreach-tools.js");
let media: typeof import("../conversation/media-store.js");
let jobs: typeof import("../scheduler/scheduled-job-store.js");
let guard: typeof import("../scheduler/proactive-send-guard.js");
let queue: typeof import("../scheduler/proactive-send-queue.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", OUTREACH_MAX_PER_DAY: "3" });
  store = await import("./outreach-store.js");
  dispatch = await import("./outreach-dispatch.js");
  search = await import("./recipient-search.js");
  tools = await import("../agent/tools/outreach-tools.js");
  media = await import("../conversation/media-store.js");
  jobs = await import("../scheduler/scheduled-job-store.js");
  guard = await import("../scheduler/proactive-send-guard.js");
  queue = await import("../scheduler/proactive-send-queue.js");
  database = await import("../conversation/database.js");
  const threads = await import("../conversation/thread-store.js");
  const history = await import("../conversation/history-store.js");
  for (const [id, name] of [[OWNER, "Chủ"], [NAM, "Nam Trần"], [HA, "Hà Vũ"]] as const) {
    await threads.recordThreadActivity({ accountId: ACC, threadId: id, threadType: 0, displayName: name, lastSenderName: name });
    await history.appendMessage(ACC, id, { role: "user", content: "hi", senderId: id });
  }
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  queue.resetProactiveSendQueue();
  await guard.resetProactiveSendCounters();
});

const api = {} as unknown as API;
const account = { id: ACC, ownerUserId: OWNER, tenantId: 0 } as unknown as AccountConfig;
const ctxOf = (turnId: number) =>
  ({
    account,
    agent: { disabledTools: [] },
    message: { accountId: ACC, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Chủ", text: "", images: [], msgId: "m", cliMsgId: "c", isSelf: false, mentionsMe: false } as unknown as ParsedMessage,
    batch: [],
    port: { surface: "zalo_personal", zalo: api },
    turnId,
  }) as never;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (t: any, input: unknown) => t.execute(t.inputSchema.parse(input), { toolCallId: "1", messages: [] });
const refOf = async (q: string) => (await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: q }))[0]!.ref;

const deps = (calls: string[]) => ({
  isRunning: () => true,
  send: async (_t: unknown, text: string): Promise<ReplyResult> => {
    calls.push(`text:${text}`);
    return { deliveredText: text, sentParts: 1, sentMsgIds: [], parts: [{ text }] };
  },
  sendFile: async (_t: unknown, name: string, data: Buffer, caption: string) => {
    calls.push(`file:${name}:${data.toString()}|${caption}`);
  },
});

describe("SW2 gửi kèm file", () => {
  it("chọn file trong kho chat CHỦ theo tên; gửi một tin kèm file + chữ ký; history ghi '[đã gửi file: …]'", async () => {
    media.persistDocumentBytes(ACC, OWNER, "gen1", "thu-moi-tong-ket.docx", Buffer.from("DOCX"));
    const d = await run(tools.createSendToContactTool(ctxOf(1)), { refs: [await refOf("Nam")], text: "Thư mời họp.", attachment: "thu moi" });
    assert.match(d.draft.preview, /📎 kèm file: thu-moi-tong-ket\.docx/);
    const draft = (await store.listOpenDrafts(ACC, OWNER, new Date())).find((x) => x.code === d.draft.code)!;
    const calls: string[] = [];
    const res = await dispatch.sendDraftNow(draft, api, new Date(), deps(calls));
    assert.equal(res[0]!.status, "sent");
    assert.equal(calls.length, 1);
    assert.match(calls[0]!, /^file:thu-moi-tong-ket\.docx:DOCX\|Thư mời họp\.\n\n— Trợ lý/);
  });

  it("không có file khớp ⇒ lỗi kèm danh sách file đang có; hẹn giờ + file ⇒ từ chối", async () => {
    const r1 = await run(tools.createSendToContactTool(ctxOf(2)), { refs: [await refOf("Nam")], text: "x", attachment: "bao gia" });
    assert.equal(r1.ok, false);
    assert.match(r1.loi, /thu-moi-tong-ket\.docx/);
    const r2 = await run(tools.createSendToContactTool(ctxOf(2)), { refs: [await refOf("Nam")], text: "x", attachment: "thu moi", send_at: { in_minutes: 30 } });
    assert.equal(r2.ok, false);
  });

  it("file đã bị dọn khỏi kho ⇒ KHÔNG gửi ai (không gửi tin thiếu file)", async () => {
    const now = new Date();
    const draft = await store.createDraft({ accountId: ACC, ownerThreadId: OWNER, recipients: [{ threadId: NAM, threadType: 0, name: "Nam" }], body: "b", signature: "", attachment: { relPath: "media/acc-disp/x/doc-x--mat.docx", fileName: "mat.docx" }, status: "pending", ttlMinutes: 5, now });
    const calls: string[] = [];
    const res = await dispatch.sendDraftNow(draft, api, now, deps(calls));
    assert.equal(res[0]!.status, "blocked");
    assert.deepEqual(calls, []);
  });
});

describe("SW6 nội dung riêng từng người", () => {
  it("personal ⇒ mỗi người nhận đúng câu của mình; người không có ⇒ câu chung", async () => {
    const nam = await refOf("Nam");
    const ha = await refOf("Hà");
    const d = await run(tools.createSendToContactTool(ctxOf(3)), { refs: [nam, ha], text: "Chào cả nhà", personal: [{ ref: ha, text: "Chị Hà ơi, tour chị hỏi đang giảm 10%." }] });
    assert.match(d.draft.preview, /→ Nam Trần:\nChào cả nhà/);
    assert.match(d.draft.preview, /→ Hà Vũ:\nChị Hà ơi/);
    const draft = (await store.listOpenDrafts(ACC, OWNER, new Date())).find((x) => x.code === d.draft.code)!;
    const calls: string[] = [];
    await dispatch.sendDraftNow(draft, api, new Date(), deps(calls));
    assert.ok(calls.some((c) => c.startsWith("text:Chào cả nhà")));
    assert.ok(calls.some((c) => c.startsWith("text:Chị Hà ơi")));
  });
});

describe("SW3 hẹn giờ", () => {
  it("giờ hẹn: quá khứ / quá sát / quá 30 ngày ⇒ từ chối; in_minutes và date+time ⇒ ISO UTC", () => {
    const now = new Date("2026-10-17T03:00:00.000Z");
    assert.deepEqual(tools.resolveSendAt({ in_minutes: 30 }, now, "Asia/Ho_Chi_Minh"), { iso: "2026-10-17T03:30:00.000Z" });
    assert.deepEqual(tools.resolveSendAt({ date: "2026-10-18", time: "09:00" }, now, "Asia/Ho_Chi_Minh"), { iso: "2026-10-18T02:00:00.000Z" });
    assert.ok("error" in (tools.resolveSendAt({ date: "2026-10-17", time: "09:00" }, now, "Asia/Ho_Chi_Minh") as object), "9h VN hôm nay đã qua (10h VN)");
    assert.ok("error" in (tools.resolveSendAt({ in_minutes: 31 * 24 * 60 }, now, "Asia/Ho_Chi_Minh") as object));
    assert.equal(tools.resolveSendAt(undefined, now, "Asia/Ho_Chi_Minh"), null);
  });

  it("duyệt nháp hẹn giờ ⇒ một job `once` kind message trên ĐÚNG thread người nhận, nội dung có chữ ký, created_by outreach:<id>; giành suất ngày gửi", async () => {
    const sendAt = new Date(Date.now() + 2 * 3600_000).toISOString();
    const draft = await store.createDraft({ accountId: ACC, ownerThreadId: OWNER, recipients: [{ threadId: NAM, threadType: 0, name: "Nam" }, { threadId: HA, threadType: 0, name: "Hà" }], body: "Nhắc nộp báo cáo.", signature: "— Trợ lý của anh A", sendAt, status: "pending", ttlMinutes: 5, now: new Date() });
    const res = await dispatch.scheduleDraft(draft);
    assert.deepEqual(res.map((r) => r.status), ["scheduled", "scheduled"]);
    const j = await jobs.getJob(ACC, NAM, res[0]!.jobId!);
    assert.ok(j, "job nằm trên thread của NGƯỜI NHẬN");
    assert.equal(j.kind, "message");
    assert.equal(j.createdBy, `outreach:${draft.id}`);
    assert.match(j.payload, /Nhắc nộp báo cáo\.\n\n— Trợ lý của anh A$/);
    assert.equal(await jobs.getJob(ACC, OWNER, res[0]!.jobId!), undefined, "không nằm trên thread của chủ");
    // trần 3 / ngày: đã giành 2, nháp 2 người tiếp theo chỉ được 1
    const d2 = await store.createDraft({ accountId: ACC, ownerThreadId: OWNER, recipients: [{ threadId: NAM, threadType: 0, name: "Nam" }, { threadId: HA, threadType: 0, name: "Hà" }], body: "x", signature: "", sendAt, status: "pending", ttlMinutes: 5, now: new Date() });
    const r2 = await dispatch.scheduleDraft(d2);
    assert.deepEqual(r2.map((r) => r.status), ["scheduled", "blocked"]);
  });

  it("báo chủ sau khi gửi theo lịch: job không phải gửi thay ⇒ bỏ qua, không ném", async () => {
    await dispatch.notifyOwnerScheduledSent({ createdBy: "user:x", threadId: NAM, name: "n" }, api, new Date());
    await dispatch.notifyOwnerScheduledSent({ createdBy: "outreach:khong-ton-tai", threadId: NAM, name: "n" }, api, new Date());
  });
});
