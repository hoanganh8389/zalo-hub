// [2026-10-17 11:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B1…B13 — test gửi thay chủ: tra người, chữ ký, không gửi lạnh, trần theo số, nháp → duyệt, hỏi lại chủ.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { ReplyResult } from "../zalo/send-reply-in-parts.js";

const ACC = "acc-out";
const OWNER = "900000000000000001";
const NAM = "900000000000000002"; // đã từng nhắn
const TUAN = "900000000000000003"; // có thread nhưng chỉ có tin bot gửi
const LAN = "900000000000000004"; // chỉ có trong danh bạ
const GROUP = "900000000000000005";

let dataDir: string;
let store: typeof import("./outreach-store.js");
let dir: typeof import("./directory-store.js");
let search: typeof import("./recipient-search.js");
let sig: typeof import("./outreach-signature.js");
let deliver: typeof import("./deliver-to-thread.js");
let sync: typeof import("./directory-sync.js");
let first: typeof import("./first-contact.js");
let tools: typeof import("../agent/tools/outreach-tools.js");
let threads: typeof import("../conversation/thread-store.js");
let history: typeof import("../conversation/history-store.js");
let database: typeof import("../conversation/database.js");
let queue: typeof import("../scheduler/proactive-send-queue.js");
let guard: typeof import("../scheduler/proactive-send-guard.js");

before(async () => {
  dataDir = setupTestEnv({ SCHEDULER_SEND_GAP_MS: "0", OUTREACH_MAX_PER_DAY: "2", SCHEDULER_MAX_PROACTIVE_PER_DAY: "10" });
  store = await import("./outreach-store.js");
  dir = await import("./directory-store.js");
  search = await import("./recipient-search.js");
  sig = await import("./outreach-signature.js");
  deliver = await import("./deliver-to-thread.js");
  sync = await import("./directory-sync.js");
  first = await import("./first-contact.js");
  tools = await import("../agent/tools/outreach-tools.js");
  threads = await import("../conversation/thread-store.js");
  history = await import("../conversation/history-store.js");
  database = await import("../conversation/database.js");
  queue = await import("../scheduler/proactive-send-queue.js");
  guard = await import("../scheduler/proactive-send-guard.js");

  for (const [id, type, name] of [
    [OWNER, 0, "Hoàng Anh"],
    [NAM, 0, "Nam Trần"],
    [TUAN, 0, "Tuấn Lê"],
    [GROUP, 1, "Nhóm Kinh Doanh"],
  ] as const) {
    await threads.recordThreadActivity({ accountId: ACC, threadId: id, threadType: type, displayName: name, lastSenderName: name });
  }
  await history.appendMessage(ACC, NAM, { role: "user", content: "chào em", senderName: "Nam Trần", senderId: NAM });
  await history.appendMessage(ACC, GROUP, { role: "user", content: "họp nhé", senderName: "Hà", senderId: "u-ha" });
  await history.appendMessage(ACC, TUAN, { role: "assistant", content: "tin bot gửi trước" });
  await dir.replaceDirectory(ACC, "friend", [{ kind: "friend", uid: LAN, displayName: "Lan Phạm", memberCount: 0 }], new Date());
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  queue.resetProactiveSendQueue();
  await guard.resetProactiveSendCounters();
  search.resetRecipientRefs();
});

const fakeApi = {} as unknown as API;
const noFile = async (): Promise<void> => undefined;
const okSend = (calls: string[]) => ({
  isRunning: () => true,
  sendFile: async (_t: unknown, name: string, _d: Buffer, caption: string) => {
    calls.push(`file:${name}|${caption}`);
  },
  send: async (_t: unknown, text: string): Promise<ReplyResult> => {
    calls.push(text);
    return { deliveredText: text, sentParts: 1, sentMsgIds: [], parts: [{ text }] };
  },
});

describe("tra người nhận", () => {
  it("không dấu, điểm khớp: trùng hẳn > đủ từ > chứa chuỗi", () => {
    assert.equal(search.foldVi("Nguyễn Thị Đào"), "nguyen thi dao");
    assert.equal(search.matchScore("nam tran", "Nam Trần"), 3);
    assert.equal(search.matchScore("nam", "Nam Trần"), 2);
    assert.equal(search.matchScore("kinh", "Nhóm Kinh Doanh"), 2);
    // [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:12: "Trang Hana" ↔ "Tranghana Nutritionist" (tên Zalo viết liền); câu ngắn không khớp bừa
    assert.equal(search.matchScore("Trang Hana", "Tranghana Nutritionist"), 1);
    assert.equal(search.matchScore("an la", "Lan Anh"), 0);
    assert.equal(search.matchScore("xyz", "Nam Trần"), 0);
  });

  it("đã từng nhắn ⇒ reachable; chỉ tin bot / chỉ danh bạ ⇒ không; bỏ chat của chủ", async () => {
    const all = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "a" });
    const by = (n: string) => all.find((c) => c.name === n);
    assert.equal(by("Hoàng Anh"), undefined, "không gợi ý chính chủ");
    const nam = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "Nam" });
    assert.equal(nam[0]?.reachable, true);
    assert.equal((await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "Tuấn" }))[0]?.reachable, false);
    const lan = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "lan" });
    assert.equal(lan[0]?.name, "Lan Phạm");
    assert.equal(lan[0]?.reachable, false);
    assert.equal((await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "kinh doanh", kind: "person" })).length, 0);
  });

  it("ref không lộ UID, chỉ đúng số + đúng chủ giải được, hết hạn sau 10 phút", async () => {
    const [c] = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "Nam" }, 1_000);
    assert.ok(c && !c.ref.includes(NAM));
    assert.equal(search.resolveRef(c.ref, ACC, OWNER, 2_000)?.threadId, NAM);
    assert.equal(search.resolveRef(c.ref, "acc-khac", OWNER, 2_000), null);
    assert.equal(search.resolveRef(c.ref, ACC, "nguoi-khac", 2_000), null);
    assert.equal(search.resolveRef(c.ref, ACC, OWNER, 1_000 + 10 * 60_000 + 1), null);
  });
});

describe("chữ ký (D120-11/12)", () => {
  it("tên cấu hình dùng nguyên văn; không có thì tên Zalo chủ (không tự thêm anh/chị); không có gì ⇒ '— Trợ lý'; tắt ⇒ rỗng", () => {
    assert.equal(sig.buildSignature({ configuredName: "anh Hoàng Anh" }), "— Trợ lý của anh Hoàng Anh");
    assert.equal(sig.buildSignature({ ownerDisplayName: "Hoàng Anh" }), "— Trợ lý của Hoàng Anh");
    assert.equal(sig.buildSignature({}), "— Trợ lý");
    assert.equal(sig.buildSignature({ configuredName: "x", enabled: "0" }), "");
  });
  it("gắn cuối, không gắn hai lần", () => {
    const s = "— Trợ lý của anh A";
    assert.equal(sig.withSignature("Họp dời 4h.", s), "Họp dời 4h.\n\n— Trợ lý của anh A");
    assert.equal(sig.withSignature(sig.withSignature("x", s), s), "x\n\n— Trợ lý của anh A");
    assert.equal(sig.withSignature("x", ""), "x");
  });
});

describe("deliverToThread - lớp chặn cuối", () => {
  it("người chưa từng nhắn ⇒ cold_recipient, không gọi gửi; thread lạ ⇒ unknown_thread; số không chạy ⇒ chặn", async () => {
    const calls: string[] = [];
    const base = { accountId: ACC, api: fakeApi, threadType: 0 as const, text: "hi", traceRef: "t", now: new Date() };
    assert.equal(((await deliver.deliverToThread({ ...base, threadId: TUAN }, okSend(calls))) as { block: string }).block, "cold_recipient");
    assert.equal(((await deliver.deliverToThread({ ...base, threadId: LAN }, okSend(calls))) as { block: string }).block, "unknown_thread");
    assert.equal(((await deliver.deliverToThread({ ...base, threadId: NAM }, { ...okSend(calls), isRunning: () => false })) as { block: string }).block, "account_not_running");
    assert.deepEqual(calls, []);
  });

  it("gửi được ⇒ ghi history thread ĐÍCH; trần theo SỐ (2) chặn lần thứ 3 kể cả khác thread", async () => {
    const calls: string[] = [];
    const now = new Date();
    const base = { accountId: ACC, api: fakeApi, text: "tin", traceRef: "t", now };
    assert.equal((await deliver.deliverToThread({ ...base, threadId: NAM, threadType: 0 }, okSend(calls))).ok, true);
    assert.equal((await deliver.deliverToThread({ ...base, threadId: GROUP, threadType: 1 }, okSend(calls))).ok, true);
    const third = await deliver.deliverToThread({ ...base, threadId: NAM, threadType: 0 }, okSend(calls));
    assert.equal((third as { block: string }).block, "account_cap");
    assert.equal(calls.length, 2);
    const last = await history.getRecentMessages(ACC, NAM, 5);
    assert.ok(last.some((m) => m.role === "assistant" && m.content === "tin"), "tin gửi thay phải nằm trong history của thread NGƯỜI NHẬN");
  });

  it("tin báo nội bộ cho chủ (countAccountCap=false) không ăn trần của số", async () => {
    const calls: string[] = [];
    const now = new Date();
    const base = { accountId: ACC, api: fakeApi, text: "x", traceRef: "t", now };
    await deliver.deliverToThread({ ...base, threadId: NAM, threadType: 0 }, okSend(calls));
    await deliver.deliverToThread({ ...base, threadId: NAM, threadType: 0 }, okSend(calls));
    const r = await deliver.deliverToThread({ ...base, threadId: NAM, threadType: 0, countAccountCap: false }, okSend(calls));
    assert.equal(r.ok, true);
  });

  it("gửi hỏng không ra chữ nào ⇒ hoàn cả hai suất (gửi lại vẫn còn chỗ)", async () => {
    const now = new Date();
    const fail = { isRunning: () => true, sendFile: noFile, send: async (): Promise<ReplyResult> => ({ deliveredText: "", sentParts: 0, error: new Error("x"), sentMsgIds: [], parts: [] }) };
    const base = { accountId: ACC, api: fakeApi, text: "x", traceRef: "t", now, threadId: NAM, threadType: 0 as const };
    for (let i = 0; i < 3; i++) assert.equal(((await deliver.deliverToThread(base, fail)) as { block: string }).block, "send_failed");
    const calls: string[] = [];
    assert.equal((await deliver.deliverToThread(base, okSend(calls))).ok, true);
    assert.equal((await deliver.deliverToThread(base, okSend(calls))).ok, true);
  });

  // [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B5 — purpose:"broadcast" bỏ kiểm "đã từng nhắn" (D146-06: người
  // nhận đến từ hội thoại CRM đã có sẵn), vẫn giữ kiểm "cuộc trò chuyện đã có"; đếm hạn mức RIÊNG, không ăn trần outreach (D146-04).
  it("purpose=broadcast: bỏ kiểm 'đã từng nhắn' (TUAN gửi được); vẫn chặn thread lạ; đếm hạn mức *broadcast riêng với *outreach", async () => {
    const calls: string[] = [];
    const base = { accountId: ACC, api: fakeApi, text: "thông báo", traceRef: "t", now: new Date(), purpose: "broadcast" as const };
    const r1 = await deliver.deliverToThread({ ...base, threadId: TUAN, threadType: 0 }, okSend(calls));
    assert.equal(r1.ok, true, "TUAN chỉ có tin bot gửi (không đã từng nhắn) nhưng purpose=broadcast vẫn gửi được");
    assert.equal(((await deliver.deliverToThread({ ...base, threadId: LAN, threadType: 0 }, okSend(calls))) as { block: string }).block, "unknown_thread", "LAN không có thread nào - vẫn chặn dù purpose=broadcast");
    // trần *outreach (2, setupTestEnv OUTREACH_MAX_PER_DAY) KHÔNG bị broadcast ăn vào - outreach bình thường (NAM) vẫn còn nguyên 2 lượt
    assert.equal((await deliver.deliverToThread({ accountId: ACC, api: fakeApi, text: "a", traceRef: "t", now: new Date(), threadId: NAM, threadType: 0 }, okSend(calls))).ok, true);
    assert.equal((await deliver.deliverToThread({ accountId: ACC, api: fakeApi, text: "b", traceRef: "t", now: new Date(), threadId: GROUP, threadType: 1 }, okSend(calls))).ok, true);
    const outreachThird = await deliver.deliverToThread({ accountId: ACC, api: fakeApi, text: "c", traceRef: "t", now: new Date(), threadId: NAM, threadType: 0 }, okSend(calls));
    assert.equal((outreachThird as { block: string }).block, "account_cap", "trần outreach vẫn đúng 2, không bị broadcast ở trên cộng dồn vào");
  });

  it("purpose=broadcast: nhiều tệp trong một tin đi qua deps.sendFiles (≠ sendFile đơn)", async () => {
    const calls: { fileNames: string[]; caption: string }[] = [];
    const deps = {
      isRunning: () => true,
      send: async (): Promise<ReplyResult> => { throw new Error("không được gọi khi có files"); },
      sendFile: noFile,
      sendFiles: async (_t: unknown, files: { fileName: string }[], caption: string) => {
        calls.push({ fileNames: files.map((f) => f.fileName), caption });
      },
    };
    const r = await deliver.deliverToThread(
      { accountId: ACC, api: fakeApi, threadId: GROUP, threadType: 1, text: "bảng giá", traceRef: "t", now: new Date(), purpose: "broadcast", files: [{ fileName: "a.jpg", data: Buffer.from("x") }, { fileName: "b.jpg", data: Buffer.from("y") }] },
      deps,
    );
    assert.equal(r.ok, true);
    assert.deepEqual(calls, [{ fileNames: ["a.jpg", "b.jpg"], caption: "bảng giá" }]);
  });
});

const account = { id: ACC, ownerUserId: OWNER, tenantId: 0 } as unknown as AccountConfig;
const msg = (senderId: string, isGroup = false): ParsedMessage =>
  ({ accountId: ACC, threadId: isGroup ? GROUP : senderId, threadType: isGroup ? ThreadType.Group : ThreadType.User, isGroup, senderId, senderName: "x", text: "", images: [], msgId: "m", cliMsgId: "c", isSelf: false, mentionsMe: false }) as unknown as ParsedMessage;
const ctxOf = (senderId: string, turnId: number, isGroup = false) =>
  ({ account, agent: { disabledTools: [] }, message: msg(senderId, isGroup), batch: [], port: { surface: "zalo_personal", zalo: fakeApi }, turnId }) as never;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (t: any, input: unknown) => t.execute(t.inputSchema.parse(input), { toolCallId: "1", messages: [] });

describe("tool gửi thay", () => {
  it("khách / chủ trong nhóm ⇒ bị chặn (cùng cổng list_threads)", async () => {
    const r1 = await run(tools.createFindRecipientTool(ctxOf("khach", 1)), { query: "Nam" });
    assert.equal(r1.ok, false);
    const r2 = await run(tools.createSendToContactTool(ctxOf(OWNER, 1, true)), { refs: ["rabcdef"], text: "x" });
    assert.equal(r2.ok, false);
  });

  it("nháp → không duyệt được trong CÙNG lượt → lượt sau duyệt; mã sai/nhiều nháp ⇒ hỏi mã", async () => {
    const f = await run(tools.createFindRecipientTool(ctxOf(OWNER, 10)), { query: "anh Nam" });
    const ref = f.candidates[0].ref;
    const d = await run(tools.createSendToContactTool(ctxOf(OWNER, 10)), { refs: [ref], text: "Họp dời sang 4h nhé." });
    assert.ok(String(d.draft.preview).includes("— Trợ lý"), "chưa cấu hình tên, chưa có contact chủ ⇒ ký '— Trợ lý'");
    const same = await run(tools.createApproveOutboundTool(ctxOf(OWNER, 10)), { decision: "send" });
    assert.equal(same.ok, false);
    assert.match(String(same.loi), /chính lượt này/);
    const cancel = await run(tools.createApproveOutboundTool(ctxOf(OWNER, 11)), { decision: "cancel" });
    assert.equal(cancel.cancelled, d.draft.code);
    const none = await run(tools.createApproveOutboundTool(ctxOf(OWNER, 12)), { decision: "send" });
    assert.equal(none.ok, false);
  });

  it("người chưa từng nhắn ⇒ không có nháp gửi, có nháp CHỜ + câu báo chủ; họ nhắn tới ⇒ nháp mở lại", async () => {
    const f = await run(tools.createFindRecipientTool(ctxOf(OWNER, 20)), { query: "Tuấn" });
    assert.equal(f.candidates[0].reachable, false);
    const d = await run(tools.createSendToContactTool(ctxOf(OWNER, 20)), { refs: [f.candidates[0].ref], text: "Mai 8h qua lấy hàng." });
    assert.equal(d.draft, undefined);
    assert.match(d.not_sent_never_messaged.tell_owner, /CHƯA TỪNG/);
    first.resetFirstContactMemo();
    await first.onInboundForOutreach({ accountId: ACC, ownerUserId: OWNER, api: fakeApi, threadId: TUAN, senderId: TUAN });
    const open = await store.listOpenDrafts(ACC, OWNER, new Date());
    assert.ok(open.some((x) => x.code === d.not_sent_never_messaged.held_code), "nháp chờ đã chuyển về pending để chủ duyệt");
  });

  it("schema: tối đa 5 người nhận, nội dung không rỗng", () => {
    const t = tools.createSendToContactTool(ctxOf(OWNER, 1)) as unknown as { inputSchema: { safeParse: (x: unknown) => { success: boolean } } };
    assert.equal(t.inputSchema.safeParse({ refs: ["r1", "r2", "r3", "r4", "r5", "r6"], text: "x" }).success, false);
    assert.equal(t.inputSchema.safeParse({ refs: ["r1"], text: "" }).success, false);
  });
});

describe("nháp: giành một lần, hết hạn", () => {
  it("claimDraft chỉ thắng một lần; quá hạn ⇒ expired, không claim được", async () => {
    const now = new Date();
    const d = await store.createDraft({ accountId: ACC, ownerThreadId: OWNER, recipients: [{ threadId: NAM, threadType: 0, name: "Nam" }], body: "b", signature: "", status: "pending", ttlMinutes: 5, now });
    assert.equal(await store.claimDraft(d.id, now), true);
    assert.equal(await store.claimDraft(d.id, now), false);
    const e = await store.createDraft({ accountId: ACC, ownerThreadId: OWNER, recipients: [], body: "b", signature: "", status: "pending", ttlMinutes: 5, now });
    const later = new Date(now.getTime() + 6 * 60_000);
    assert.equal(await store.claimDraft(e.id, later), false);
    await store.expireStaleDrafts(ACC, later);
    assert.equal((await store.getDraft(e.id))?.status, "expired");
  });
});

describe("đồng bộ danh bạ (D120-14/19)", () => {
  it("thay toàn bộ theo loại; Zalo trả rỗng ⇒ giữ bản cũ; một lần mỗi 24 h; tắt ⇒ xoá", async () => {
    sync.resetDirectorySync();
    const src = (friends: { uid: string; name: string }[]) => ({
      friends: async () => friends,
      groupIds: async () => ["g1"],
      groupInfo: async () => [{ uid: "g1", name: "Nhóm A", members: 7 }],
    });
    const acc2 = "acc-dir";
    const r = await sync.syncDirectory(acc2, src([{ uid: "1", name: "Bình" }, { uid: "2", name: "Chi" }]));
    assert.deepEqual(r.ok && [r.friends, r.groups], [2, 1]);
    await sync.syncDirectory(acc2, src([]));
    assert.equal((await dir.listDirectory(acc2)).filter((x) => x.kind === "friend").length, 2, "rỗng không xoá");
    let called = 0;
    await sync.ensureDirectoryFresh(acc2, null, new Date(), { ...src([]), friends: async () => (called++, []) });
    assert.equal(called, 0, "vừa đồng bộ ⇒ không gọi lại");
    assert.equal((await dir.listDirectory(acc2))[0] && "phone" in (await dir.listDirectory(acc2))[0], false, "không có cột số điện thoại");
    await dir.clearDirectory(acc2);
    assert.equal((await dir.listDirectory(acc2)).length, 0);
  });
});

describe("số điện thoại + gần giống (ca thật 2026-10-17: 'Trang Hana 0973878338')", () => {
  it("tachSoDienThoai bỏ số, giữ tên + chữ số; chỉ có số ⇒ tên rỗng", () => {
    assert.deepEqual(search.tachSoDienThoai("Trang Hana 0973878338"), { name: "Trang Hana", hadPhone: true, phoneDigits: "0973878338" });
    assert.deepEqual(search.tachSoDienThoai("0973 878 338"), { name: "", hadPhone: true, phoneDigits: "0973878338" });
    assert.equal(search.tachSoDienThoai("+84 973-878-338 chị Lan").name, "chị Lan");
    assert.deepEqual(search.tachSoDienThoai("Nam Trần"), { name: "Nam Trần", hadPhone: false, phoneDigits: "" });
    assert.equal(search.tachSoDienThoai("Nhóm 2026").hadPhone, false, "số ngắn (năm, số thứ tự) không phải điện thoại");
  });

  it("không khớp đủ tên ⇒ liệt kê người khớp MỘT PHẦN, xếp nhiều từ trùng lên trước, kèm ref dùng được", async () => {
    const { pool } = await seedTrang();
    const strict = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "Trang Hana" }, Date.now(), pool);
    assert.equal(strict.length, 0, "không có ai khớp đủ 2 từ");
    const loose = await search.findRecipients({ accountId: ACC, ownerThreadId: OWNER, query: "Trang Hana", loose: true }, Date.now(), pool);
    assert.deepEqual(loose.map((c) => c.name).sort(), ["Hana Pham", "Trang Le"]);
    assert.ok(loose.every((c) => c.approx === "name" && !!c.ref));
    assert.equal(loose.some((c) => c.name === "Nam Trần"), false, "không lẫn người chẳng liên quan");
  });

  it("find_recipient: tên không có + số ⇒ vẫn liệt kê gần giống, ghi rõ 'gần giống', không lặp số điện thoại", async () => {
    await seedTrang();
    const t = tools.createFindRecipientTool(ctxOf(OWNER, 41));
    const r = await run(t, { query: "Trang Hana 0973878338" });
    assert.ok(r.candidates.length >= 1);
    assert.ok(r.candidates.every((c: any) => /gần giống/.test(c.match)));
    assert.match(r.note, /KHÔNG có ai tên đúng/);
    assert.match(r.note, /không tự chọn/i);
    assert.doesNotMatch(JSON.stringify(r), /0973878338/);
  });

  it("khớp số điện thoại chủ đưa với số contact tự khai; nhóm không bao giờ khớp theo số", async () => {
    await seedTrang();
    const { getDb } = await import("../db/index.js");
    await getDb().run("UPDATE contacts SET phone_e164 = ? WHERE account_id = ? AND user_id = ?", ["+84973878338", ACC, TRANG_LE]);
    const t = tools.createFindRecipientTool(ctxOf(OWNER, 42));
    const r = await run(t, { query: "Xyz Abc 0973878338" });
    assert.equal(r.candidates[0].name, "Trang Le");
    assert.match(r.candidates[0].match, /trùng số điện thoại/);
    assert.doesNotMatch(JSON.stringify(r), /973878338/);
    const g = await run(t, { query: "0973878338", kind: "group" });
    assert.deepEqual(g.candidates, []);
  });

  it("chính chủ khai số trùng số chủ đưa ⇒ KHÔNG bị gợi ý cho chính mình", async () => {
    await seedTrang();
    const { getDb } = await import("../db/index.js");
    await (await import("../conversation/contact-store.js")).recordContactActivity(ACC, OWNER, "Chủ");
    await getDb().run("UPDATE contacts SET phone_e164 = ? WHERE account_id = ? AND user_id = ?", ["+84955111222", ACC, OWNER]);
    const hit = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM contacts WHERE account_id = ? AND phone_e164 LIKE ?", [ACC, "%955111222"]);
    assert.equal(Number(hit?.n), 1, "tiền đề: contact của chủ đã mang số");
    const r = await run(tools.createFindRecipientTool(ctxOf(OWNER, 44)), { query: "0955111222" });
    assert.deepEqual(r.candidates, []);
  });

  it("chỉ số, không ai khớp (danh bạ, contact, Zalo) ⇒ danh sách rỗng + nói rõ đã hỏi Zalo, không đọc lại số", async () => {
    await seedTrang();
    const r = await run(tools.createFindRecipientTool(ctxOf(OWNER, 43)), { query: "0911222333" });
    assert.deepEqual(r.candidates, []);
    assert.match(r.note, /trùng số điện thoại chủ đưa/);
    assert.match(r.note, /Đã hỏi Zalo: không có tài khoản/);
    assert.doesNotMatch(JSON.stringify(r), /911222333/);
  });
});

describe("số điện thoại LƯU ẨN trong danh bạ + tra trên Zalo (vòng 4, doc 66)", () => {
  const PHONE_FRIEND = "900000000000000021";
  const STRANGER = "900000000000000099";
  const withFinder = (turnId: number, find: (local: string) => unknown) =>
    ({ ...(ctxOf(OWNER, turnId) as any), port: { surface: "zalo_personal", zalo: { findUser: async (p: string) => find(p) } } }) as never;

  it("normalizePhone: 0…, +84…, 84… cùng một dạng; quá ngắn ⇒ rỗng", () => {
    assert.equal(dir.normalizePhone("0973 878 338"), "84973878338");
    assert.equal(dir.normalizePhone("+84 973-878-338"), "84973878338");
    assert.equal(dir.normalizePhone("84973878338"), "84973878338");
    assert.equal(dir.normalizePhone("12345"), "");
    assert.equal(dir.normalizePhone(undefined), "");
  });

  it("đồng bộ lưu số của BẠN BÈ (không lưu cho nhóm); đầu ra danh bạ KHÔNG có trường số; tìm theo số trả uid + tên", async () => {
    sync.resetDirectorySync();
    const acc2 = "acc-phone";
    const src = { friends: async () => [{ uid: PHONE_FRIEND, name: "Bình Xuân", phone: "0973878338" }, { uid: "900000000000000022", name: "Chi" }], groupIds: async () => ["g9"], groupInfo: async () => [{ uid: "900000000000000023", name: "Nhóm Z", members: 3 }] };
    await sync.syncDirectory(acc2, src);
    const rows = await dir.listDirectory(acc2);
    assert.ok(rows.every((r) => !("phone" in r)), "DirectoryRow không có phone");
    assert.doesNotMatch(JSON.stringify(rows), /973878338|84973/);
    for (const form of ["0973878338", "+84 973 878 338", "973878338"]) {
      assert.deepEqual(await dir.findDirectoryByPhone(acc2, form), [{ uid: PHONE_FRIEND, displayName: "Bình Xuân" }], form);
    }
    assert.deepEqual(await dir.findDirectoryByPhone(acc2, "0911222333"), []);
    assert.deepEqual(await dir.findDirectoryByPhone(acc2, "12345"), []);
    assert.equal((await dir.findDirectoryByPhone(acc2, "0973878338")).length, 1);
  });

  it("find_recipient: bạn bè có số lưu ẩn ⇒ tìm ra theo số, KHÔNG hỏi Zalo, KHÔNG lộ số", async () => {
    await dir.replaceDirectory(ACC, "friend", [
      { kind: "friend", uid: "900000000000000031", displayName: "Hana Phạm", memberCount: 0, phone: "0966555444" },
      { kind: "friend", uid: LAN, displayName: "Lan Phạm", memberCount: 0 },
    ], new Date());
    (await import("./phone-lookup.js")).resetPhoneLookupCache(); // đệm của ca trước có thể che việc có hỏi Zalo hay không
    let asked = 0;
    const r = await run(tools.createFindRecipientTool(withFinder(50, () => { asked++; return null; })), { query: "Trang Hana 0966555444" });
    assert.equal(asked, 0, "đã khớp trong danh bạ nên không cần hỏi Zalo");
    assert.equal(r.candidates[0].name, "Hana Phạm");
    assert.match(r.candidates[0].match, /trùng số điện thoại/);
    assert.doesNotMatch(JSON.stringify(r), /966555444/);
  });

  it("Zalo tra ra CHÍNH CHỦ theo số ⇒ không gợi ý chủ cho chính mình", async () => {
    (await import("./phone-lookup.js")).resetPhoneLookupCache();
    const r = await run(tools.createFindRecipientTool(withFinder(58, () => ({ uid: OWNER, display_name: "Chủ" }))), { query: "0944777888" });
    assert.equal(r.candidates.some((c: any) => c.name === "Hoàng Anh"), false, "tên thread của chủ trong test là Hoàng Anh");
  });

  it("find_recipient: danh bạ không có ⇒ hỏi Zalo (findUser) đúng MỘT lần, đệm 10 phút; người tra ra là reachable=false và ghi rõ nguồn", async () => {
    const lookup = await import("./phone-lookup.js");
    lookup.resetPhoneLookupCache();
    const calls: string[] = [];
    const find = (local: string) => { calls.push(local); return { uid: STRANGER, display_name: "Trang Hana", zalo_name: "x" }; };
    const t = tools.createFindRecipientTool(withFinder(51, find));
    const r = await run(t, { query: "Trang Hana 0955000111" });
    assert.deepEqual(calls, ["0955000111"]);
    assert.equal(r.candidates[0].name, "Trang Hana", "người Zalo tra ra theo số xếp ĐẦU, trước các tên gần giống");
    assert.equal(r.candidates.filter((c: any) => /Zalo tra ra/.test(c.match)).length, 1);
    assert.equal(r.candidates[0].reachable, false, "chưa từng nhắn ⇒ chưa gửi được (D120-16)");
    assert.match(r.candidates[0].match, /Zalo tra ra theo số/);
    assert.match(r.note, /CHƯA gửi được/);
    assert.doesNotMatch(JSON.stringify(r), /955000111/);
    await run(t, { query: "Trang Hana 0955000111" });
    assert.equal(calls.length, 1, "lần hai trong 10 phút dùng đệm, không gọi Zalo nữa");
  });

  it("trần tra Zalo/ngày: hết lượt ⇒ không gọi Zalo + nói rõ; =0 ⇒ tắt; lỗi Zalo ⇒ coi như không thấy, không ném", async () => {
    const lookup = await import("./phone-lookup.js");
    const { setTuning } = await import("../config/runtime-tuning-settings.js");
    lookup.resetPhoneLookupCache();
    await guard.resetProactiveSendCounters();
    let n = 0;
    const find = () => { n++; return null; };
    await setTuning("OUTREACH_PHONE_LOOKUPS_PER_DAY", 1);
    await run(tools.createFindRecipientTool(withFinder(52, find)), { query: "0944111001" });
    const capped = await run(tools.createFindRecipientTool(withFinder(53, find)), { query: "0944111002" });
    assert.equal(n, 1, "lượt thứ hai bị chặn bởi trần, không gọi Zalo");
    assert.match(capped.note, /hết lượt tra số/);
    await setTuning("OUTREACH_PHONE_LOOKUPS_PER_DAY", 0);
    const off = await run(tools.createFindRecipientTool(withFinder(54, find)), { query: "0944111003" });
    assert.equal(n, 1);
    assert.match(off.note, /đang tắt/);
    await setTuning("OUTREACH_PHONE_LOOKUPS_PER_DAY", 10);
    lookup.resetPhoneLookupCache();
    const err = await run(tools.createFindRecipientTool(withFinder(55, () => { throw new Error("zalo 1234"); })), { query: "0944111004" });
    assert.deepEqual(err.candidates, []);
  });

  it("tên đúng khớp trước ⇒ không tốn lượt hỏi Zalo; nhóm (kind=group) không bao giờ hỏi Zalo theo số", async () => {
    let n = 0;
    await run(tools.createFindRecipientTool(withFinder(56, () => { n++; return null; })), { query: "Nam Trần 0944111005" });
    await run(tools.createFindRecipientTool(withFinder(57, () => { n++; return null; })), { query: "0944111006", kind: "group" });
    assert.equal(n, 0);
  });

  it("toLocalPhone: +84/84/0/9 chữ số về dạng 0xxxxxxxxx", async () => {
    const { toLocalPhone } = await import("./phone-lookup.js");
    assert.equal(toLocalPhone("84973878338"), "0973878338");
    assert.equal(toLocalPhone("+84 973 878 338"), "0973878338");
    assert.equal(toLocalPhone("0973878338"), "0973878338");
    assert.equal(toLocalPhone("973878338"), "0973878338");
  });
});

const TRANG_LE = "900000000000000011";
const HANA_PHAM = "900000000000000012";
async function seedTrang() {
  for (const [id, name] of [[TRANG_LE, "Trang Le"], [HANA_PHAM, "Hana Pham"]] as const) {
    await threads.recordThreadActivity({ accountId: ACC, threadId: id, threadType: 0, displayName: name, lastSenderName: name });
    await history.appendMessage(ACC, id, { role: "user", content: "hi", senderName: name, senderId: id });
    const { recordContactActivity } = await import("../conversation/contact-store.js");
    await recordContactActivity(ACC, id, name);
  }
  const pool = { threads: await threads.listThreads({ accountId: ACC, limit: 1000 }), directory: await dir.listDirectory(ACC) };
  return { pool };
}
