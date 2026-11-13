// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { taaDir } from "../../../contracts/checksum.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { OwnerAgentBlock } from "../../config/owner-agent-block.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../streaming-model-test-helper.js";

/**
 * [2026-10-12 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1…B11 — Cell Chat (cell-chat@1): a turn typed in TwinChat is the owner's
 * Zalo 1-1 turn on a chosen number. Pure pieces (tool class, fake zca handle, role resolution, axis) + one end-to-end turn with a scripted model.
 */
type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

const OWNER_HASH = "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a00";
const STAFF_LINKED = "aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11";
const OWNER_UID = "1234567890123456789";

let dataDir: string;
let block: OwnerAgentBlock;
let cc: typeof import("./cell-chat-turn.js");
let role: typeof import("./cell-chat-role.js");
let api: typeof import("./cell-chat-api.js");
let cls: typeof import("./tool-class.js");
let web: typeof import("../web-turn.js");
let registry: typeof import("../tools/tool-registry.js");
let history: typeof import("../../conversation/history-store.js");
let routes: typeof import("../../wp-surface/routes/cell-chat.js");

const account: AccountConfig = {
  id: "100001", label: "Shop Hoa", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: OWNER_UID, autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};

const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

before(async () => {
  dataDir = setupTestEnv();
  cc = await import("./cell-chat-turn.js");
  role = await import("./cell-chat-role.js");
  api = await import("./cell-chat-api.js");
  cls = await import("./tool-class.js");
  web = await import("../web-turn.js");
  registry = await import("../tools/tool-registry.js");
  history = await import("../../conversation/history-store.js");
  routes = await import("../../wp-surface/routes/cell-chat.js");
  const oab = await import("../../config/owner-agent-block.js");
  block = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent.staff").account.owner_agent)).block!;
  account.ownerAgent = block;
});

after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const envelope = (over: Json = {}) =>
  web.webTurnEnvelopeSchema.parse({
    ...structuredClone(fx("turn.twinchat").request.body),
    tenant: { key_id: 7 },
    account_id: account.id,
    mirror: "zalo_owner",
    contract: "twin-agent-turn@1.5.0",
    // PHASE-0.106: the 0.105 cases run on the MAIN session (the owner's Zalo 1-1 thread); session threads have their own cases below
    session: { session_id: "brain_sess_0_12_cc00" },
    ...over,
  });

describe("tool class (cell-chat@1 §2.2)", () => {
  it("knowledge / action / builtin / harness / background", () => {
    const c = cls.cellToolClass;
    assert.equal(c("notebook_search"), "knowledge");
    assert.equal(c("knowledge.search"), "knowledge");
    assert.equal(c("woo.orders_read"), "knowledge");
    assert.equal(c("woo.order_create"), "action");
    assert.equal(c("notebook_remember"), "action");
    assert.equal(c("create_image"), "builtin");
    assert.equal(c("create_music"), "builtin");
    assert.equal(c("web_search"), "builtin");
    assert.equal(c("request_harness"), "harness");
    assert.equal(c("request_deep_analysis"), "background");
    assert.equal(c("schedule_task"), "background");
  });
  it("tool chỉ-Zalo bị loại khỏi lượt, tool ảnh/nhạc/tệp/lịch/ghi sổ thì không", () => {
    for (const k of ["list_threads", "read_thread", "undo_message", "create_poll"]) assert.ok(cls.CELL_CHAT_TOOLS_OFF.includes(k), k);
    for (const k of ["create_image", "create_music", "create_voice", "create_video", "send_file", "schedule_task", "notebook_remember", "journal_note"]) assert.ok(!cls.CELL_CHAT_TOOLS_OFF.includes(k), k);
  });
});

describe("fake zca handle (S105-B4)", () => {
  it("tin chữ ⇒ tool_notice; tệp đính kèm ⇒ sink.media với đường dẫn (ảnh/nhạc theo đuôi), kèm caption ở tệp đầu", async () => {
    const notices: string[] = [];
    const media: any[] = [];
    const z = api.makeCellChatApi({ notice: (t) => void notices.push(t), media: (m) => void media.push(m) }, { size: async () => 3 });
    await z.sendMessage({ msg: "Đang vẽ ảnh, đợi 1-3 phút nhé..." } as never, "t", 0 as never);
    await z.sendMessage({ msg: "Ảnh đây ạ", attachments: ["/tmp/anh-1.png", "/tmp/nhac.mp3"] } as never, "t", 0 as never);
    assert.deepEqual(notices, ["Đang vẽ ảnh, đợi 1-3 phút nhé..."]);
    assert.deepEqual(media.map((m) => [m.kind, m.mime, m.caption, m.path]), [["image", "image/png", "Ảnh đây ạ", "/tmp/anh-1.png"], ["audio", "audio/mpeg", "", "/tmp/nhac.mp3"]]);
  });
  it("tệp quá lớn ⇒ too_large, không có data_b64; phương thức zca khác ⇒ từ chối rõ", async () => {
    const media: any[] = [];
    const z = api.makeCellChatApi({ notice: () => undefined, media: (m) => void media.push(m) }, { size: async () => api.MEDIA_FILE_MAX_BYTES + 1 });
    await z.sendMessage({ attachments: ["/tmp/video.mp4"] } as never, "t", 0 as never);
    assert.equal(media[0].too_large, true);
    assert.equal(media[0].path, undefined);
    assert.equal(media[0].kind, "video");
    await assert.rejects(() => (z as any).sendPoll(), /chỉ có trên Zalo thật/);
  });
});

describe("resolveMirror (S105-B1/B2/B11)", () => {
  it("hash chủ ⇒ chủ, người gửi = UID chủ, thread = thread Zalo 1-1 của chủ (liền mạch)", () => {
    const r = role.resolveMirror(account, OWNER_HASH);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.role.role, "owner");
    assert.equal(r.senderId, OWNER_UID);
    assert.equal(r.threadId, OWNER_UID);
    assert.equal(r.thread, "zalo_1_1");
    assert.equal(r.linked, true);
    assert.equal(r.role.capture.remember, true, "capture của bundle, không của web");
  });
  it("hash lạ / không phải hex / khối chủ tắt ⇒ not_owner (KHÔNG hạ khách); số chưa khai UID chủ ⇒ owner_uid_missing", () => {
    assert.deepEqual(pick(role.resolveMirror(account, "ab".repeat(32))), { ok: false, code: "not_owner" });
    assert.deepEqual(pick(role.resolveMirror(account, "xyz")), { ok: false, code: "not_owner" });
    assert.deepEqual(pick(role.resolveMirror({ ...account, ownerAgent: { ...block, enabled: false } }, OWNER_HASH)), { ok: false, code: "not_owner" });
    assert.deepEqual(pick(role.resolveMirror({ ...account, ownerUserId: "" }, OWNER_HASH)), { ok: false, code: "owner_uid_missing" });
  });
  it("staff đã gắn Zalo UID ⇒ staff, thread = 1-1 của họ; chưa gắn ⇒ staff, thread riêng cellchat:", () => {
    const linked = role.resolveMirror(account, STAFF_LINKED);
    assert.ok(linked.ok && linked.role.role === "staff" && linked.linked && linked.threadId === "2222222222222222222" && linked.thread === "zalo_1_1");
    const unlinkedBlock: OwnerAgentBlock = { ...block, staff: block.staff!.map((s) => ({ ...s, uid: "" })) };
    const un = role.resolveMirror({ ...account, ownerAgent: unlinkedBlock }, STAFF_LINKED);
    assert.ok(un.ok);
    if (!un.ok) return;
    assert.deepEqual([un.role.role, un.linked, un.thread, un.threadId], ["staff", false, "cellchat", `cellchat:${account.id}:${STAFF_LINKED.slice(0, 8)}`]);
    assert.deepEqual(un.role.modes, ["notebook", "astro_self"]);
  });
});
const pick = (r: any) => ({ ok: r.ok, ...(r.ok ? {} : { code: r.code }) });

describe("axis + tool filter (S105-B2/B5)", () => {
  it("trục lượt như lượt Zalo của chủ: surface zalo_personal, via cell_chat, mode/caps/capture từ bundle", () => {
    const r = role.resolveMirror(account, OWNER_HASH);
    assert.ok(r.ok);
    if (!r.ok) return;
    const ax = cc.mirrorAxisOf(envelope(), account, r);
    assert.equal(ax.surface, "zalo_personal");
    assert.equal(ax.via, "cell_chat");
    assert.deepEqual(ax.blocks, ["base", "owner_agent"]);
    assert.deepEqual(ax.modes, ["notebook", "astro_self", "sales", "orders", "customers", "stock"]);
    assert.deepEqual(ax.capture, { files: true, remember: true });
    const msg = cc.mirrorMessageOf(envelope({ parts: [{ type: "text", text: "xin chào" }] }), account, r);
    assert.deepEqual([msg.senderId, msg.threadId, msg.isGroup, msg.text], [OWNER_UID, OWNER_UID, false, "xin chào"]);
  });
  it("lượt Cell Chat vẫn có tool Zalo (ảnh/nhạc/tệp/lịch) và mất tool chỉ-Zalo; web thường vẫn mất mọi tool Zalo", () => {
    const r = role.resolveMirror(account, OWNER_HASH);
    assert.ok(r.ok);
    if (!r.ok) return;
    const ax = cc.mirrorAxisOf(envelope(), account, r);
    const keysOf = (axis: typeof ax, noZalo: boolean) => registry.listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis, noZalo, sender: { isOwner: true, isGroup: false } }).map((t) => t.key);
    const mirror = keysOf(ax, false);
    assert.ok(mirror.includes("send_file") || mirror.includes("schedule_task"), "còn tool tệp/lịch của Zalo");
    for (const k of cls.CELL_CHAT_TOOLS_OFF) assert.ok(!mirror.includes(k), `${k} phải vắng`);
    const plainWeb = keysOf({ ...ax, via: undefined, toolsOff: undefined }, true);
    assert.ok(!plainWeb.includes("send_file") && !plainWeb.includes("schedule_task"));
  });
});

describe("runCellChatTurn (S105-B1…B7)", () => {
  it("hash chủ ⇒ lượt chạy: khung theo hợp đồng, tools_offered + skill_none, final_done.mirror, lịch sử ghi vào thread 1-1 với origin cell_chat", async () => {
    const offered: string[][] = [];
    const model = new MockLanguageModelV4({ doStream: async (o) => (offered.push((o.tools ?? []).map((t) => t.name)), thanhKetQuaStream(answer("Dạ em đây ạ."))) });
    const frames: Json[] = [];
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_owner_turn_000001", parts: [{ type: "text", text: "chào em" }] }), account, (f) => frames.push(f), { resolveModel: () => model });
    assert.ok(out.ok, JSON.stringify(frames.find((f) => f.type === "error")));
    const types = frames.map((f) => f.type);
    assert.equal(types[0], "final_started");
    assert.equal(types.at(-1), "end");
    const started = frames.find((f) => f.type === "twin_event" && f.event === "turn_started")!;
    assert.deepEqual([started.data.mirror, started.data.thread, started.data.linked, started.data.simulate], ["zalo_owner", "zalo_1_1", true, false]);
    assert.deepEqual(started.data.capture, { files: true, remember: true });
    const ev = (name: string) => frames.find((f) => f.type === "twin_event" && f.event === name);
    assert.ok(ev("tools_offered"), "báo bộ tool được mời");
    assert.ok(!ev("tools_offered")!.data.names.includes("list_threads"));
    assert.ok(ev("skill_none"), "không có skill ⇒ skill_none");
    const done = frames.find((f) => f.type === "final_done")!;
    assert.equal(done.mirror, true);
    assert.equal(done.thread, "zalo_1_1");
    assert.match(done.answer_md, /Dạ em đây/);
    assert.ok(!JSON.stringify(frames).includes(OWNER_HASH), "không lộ user_hash");
    assert.ok(!JSON.stringify(frames).includes(OWNER_UID), "không lộ UID Zalo");
    const rows = await history.getRecentMessages(account.id, OWNER_UID, 10);
    assert.deepEqual(rows.map((r) => [r.role, r.origin]), [["user", "cell_chat"], ["assistant", "cell_chat"]]);
    const items = routes.historyItems(rows);
    assert.deepEqual(items.map((i) => i.via), ["cell_chat", "cell_chat"]);
    assert.ok(!JSON.stringify(items).includes(OWNER_UID), "lịch sử trả về không mang sender id");
  });

  it("gọi tool ⇒ mcp_call có lớp, ms, tham số đã che, tóm tắt kết quả (S105-B6)", async () => {
    let n = 0;
    const model = new MockLanguageModelV4({
      doStream: async () =>
        thanhKetQuaStream(
          n++ === 0
            ? ({ content: [{ type: "tool-call", toolCallId: "c1", toolName: "get_datetime", input: JSON.stringify({ note: "gọi 0912345678 hôm nay" }) }], finishReason: "tool-calls", usage: USAGE, warnings: [] } as never)
            : answer("Bây giờ là giờ Việt Nam."),
        ),
    });
    const frames: Json[] = [];
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_tool_turn_000001" }), account, (f) => frames.push(f), { resolveModel: () => model });
    assert.ok(out.ok);
    const call = frames.find((f) => f.type === "twin_event" && f.event === "mcp_call");
    assert.ok(call, "có mcp_call");
    assert.equal(call!.data.tool, "get_datetime");
    assert.equal(call!.data.class, "builtin");
    assert.equal(call!.data.ok, true);
    assert.equal(call!.data.simulated, false);
    assert.ok(typeof call!.data.ms === "number");
    assert.ok(!JSON.stringify(call).includes("0912345678"), "SĐT trong tham số đã che");
  });

  it("v2: tool tạo tệp ⇒ khung media có media_id (không base64), tệp nằm trong kho, lịch sử có dòng marker", async () => {
    let n = 0;
    const model = new MockLanguageModelV4({
      doStream: async () =>
        thanhKetQuaStream(
          n++ === 0
            ? ({ content: [{ type: "tool-call", toolCallId: "f1", toolName: "create_text_file", input: JSON.stringify({ fileName: "danh-sach.txt", noiDung: "một\nhai\nba", caption: "File đây ạ" }) }], finishReason: "tool-calls", usage: USAGE, warnings: [] } as never)
            : answer("Em gửi file rồi ạ."),
        ),
    });
    const frames: Json[] = [];
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_file_turn_000001", parts: [{ type: "text", text: "tạo file txt danh sách" }] }), account, (f) => frames.push(f), { resolveModel: () => model });
    assert.ok(out.ok, JSON.stringify(frames.find((f) => f.type === "error")));
    const media = frames.find((f) => f.type === "media");
    assert.ok(media, "có khung media");
    assert.match(media!.media_id, /^cm_[a-f0-9]{24}$/);
    assert.equal(media!.name, "danh-sach.txt");
    assert.equal(media!.kind, "file");
    assert.equal(media!.caption, "File đây ạ");
    assert.equal(media!.data_b64, undefined, "v2 không nhúng nội dung");
    assert.ok(typeof media!.expires_at === "string");
    const store = await import("./cell-chat-media-store.js");
    const found = store.getCellChatMedia(0, media!.media_id);
    assert.equal(found.status, "ok");
    if (found.status === "ok") assert.equal(fs.readFileSync(found.file, "utf8"), "một\nhai\nba");
    const rows = await history.getRecentMessages(account.id, OWNER_UID, 50);
    assert.ok(rows.some((r) => r.content.includes(`[[cell-file:${media!.media_id}|danh-sach.txt|`)), "history có marker");
    const items = routes.historyItems(rows, () => false).filter((i) => i.files?.length);
    assert.equal(items.at(-1)!.files![0]!.media_id, media!.media_id);
  });

  it("hash lạ ⇒ khung error not_owner + end, model không được gọi, không ghi lịch sử", async () => {
    let called = 0;
    const model = new MockLanguageModelV4({ doStream: async () => (called++, thanhKetQuaStream(answer("không bao giờ tới"))) });
    const frames: Json[] = [];
    const before = (await history.getRecentMessages(account.id, OWNER_UID, 50)).length;
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_stranger_000001", principal: { kind: "wp_user", ref: "", wp_user_id: 9, user_hash: "ab".repeat(32) } }), account, (f) => frames.push(f), { resolveModel: () => model });
    assert.equal(out.ok, false);
    assert.equal(frames.find((f) => f.type === "error")!.code, "not_owner");
    assert.equal(frames.at(-1)!.type, "end");
    assert.equal(called, 0);
    assert.equal((await history.getRecentMessages(account.id, OWNER_UID, 50)).length, before);
  });

  it("staff chưa gắn Zalo ⇒ chạy trên thread riêng, vai staff, không đụng thread 1-1 của chủ", async () => {
    const unlinked: OwnerAgentBlock = { ...block, staff: block.staff!.map((s) => ({ ...s, uid: "" })) };
    const acc2 = { ...account, ownerAgent: unlinked };
    const model = new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream(answer("Dạ ok.")) });
    const frames: Json[] = [];
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_staff_turn_000001", principal: { kind: "wp_user", ref: "", wp_user_id: 5, user_hash: STAFF_LINKED } }), acc2, (f) => frames.push(f), { resolveModel: () => model });
    assert.ok(out.ok);
    assert.equal(out.axis.role, "staff");
    assert.equal(frames.find((f) => f.type === "final_done")!.thread, "cellchat");
    assert.equal((await history.getRecentMessages(account.id, `cellchat:${account.id}:${STAFF_LINKED.slice(0, 8)}`, 10)).length, 2);
  });

  it("số là kênh web (account_id web-…) ⇒ mirror_unsupported; schema nhận mirror chỉ khi đúng giá trị", async () => {
    const frames: Json[] = [];
    const webHome = { ...account, id: "web-7" };
    const out = await cc.runCellChatTurn(envelope({ account_id: "web-7" }), webHome, (f) => frames.push(f));
    assert.equal(out.ok, false);
    assert.equal(frames.find((f) => f.type === "error")!.code, "mirror_unsupported");
    assert.equal(web.webTurnEnvelopeSchema.safeParse({ ...fx("turn.twinchat").request.body, mirror: "evil" }).success, false);
  });
});

describe("withThreadLock", () => {
  it("hai lượt cùng thread chạy lần lượt, khác thread chạy song song", async () => {
    const order: string[] = [];
    const slow = (tag: string, ms: number) => cc.withThreadLock("a", async () => (order.push(`${tag}:start`), await new Promise((r) => setTimeout(r, ms)), order.push(`${tag}:end`)));
    await Promise.all([slow("1", 30), slow("2", 1)]);
    assert.deepEqual(order, ["1:start", "1:end", "2:start", "2:end"]);
  });
});

// [2026-10-13 01:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 v2 S105-M1 — files by LINK: store, range, markers, history files, the download route
describe("v2 media store (cell-chat@1 §7)", () => {
  let store: typeof import("./cell-chat-media-store.js");
  let root: string;
  before(async () => {
    store = await import("./cell-chat-media-store.js");
    root = fs.mkdtempSync(path.join(process.env.TEMP ?? "/tmp", "ccmedia-"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tmpFile = (name: string, data: string) => {
    const p = path.join(root, "src-" + name);
    fs.writeFileSync(p, data);
    return p;
  };

  it("lưu → tra lại → hết hạn bị xoá; id lạ ⇒ missing", async () => {
    const t0 = 1_000_000;
    const saved = await store.saveCellChatMedia({ tenantId: 7, accountId: "100001", ownerHash: "h".repeat(64), name: "../../Báo cáo|1].xlsx", mime: "application/vnd.ms-excel", sourcePath: tmpFile("a.xlsx", "ABCDEFGHIJ") }, { root, now: t0 });
    assert.match(saved.mediaId, /^cm_[a-f0-9]{24}$/);
    assert.equal(saved.bytes, 10);
    const ok = store.getCellChatMedia(7, saved.mediaId, { root, now: t0 + 1000 });
    assert.equal(ok.status, "ok");
    if (ok.status === "ok") assert.equal(ok.meta.name, "Báo cáo1.xlsx", "tên không có đường dẫn / ký tự đặc biệt");
    assert.equal(store.getCellChatMedia(7, "cm_" + "0".repeat(24), { root }).status, "missing");
    assert.equal(store.getCellChatMedia(7, "../etc/passwd", { root }).status, "missing");
    assert.equal(store.getCellChatMedia(8, saved.mediaId, { root, now: t0 + 1000 }).status, "missing", "tenant khác không thấy");
    assert.equal(store.getCellChatMedia(7, saved.mediaId, { root, now: t0 + store.MEDIA_TTL_MS + 1 }).status, "expired");
    assert.equal(store.getCellChatMedia(7, saved.mediaId, { root, now: t0 + 1000 }).status, "missing", "đã xoá khi hết hạn");
  });

  it("quét dọn: xoá tệp hết hạn", async () => {
    const t0 = 5_000_000;
    const a = await store.saveCellChatMedia({ tenantId: 9, accountId: "x", ownerHash: "", name: "a.txt", mime: "text/plain", sourcePath: tmpFile("b.txt", "x") }, { root, now: t0 });
    const r = await store.sweepCellChatMedia(9, { root, now: t0 + store.MEDIA_TTL_MS + 5 });
    assert.ok(r.removed >= 1);
    assert.equal(store.getCellChatMedia(9, a.mediaId, { root, now: t0 }).status, "missing");
  });

  it("parseByteRange: đủ ca (đầu-cuối, mở cuối, N byte cuối, vượt cỡ, vô lý)", () => {
    const p = store.parseByteRange;
    assert.equal(p(undefined, 100), null);
    assert.deepEqual(p("bytes=0-9", 100), { start: 0, end: 9 });
    assert.deepEqual(p("bytes=90-", 100), { start: 90, end: 99 });
    assert.deepEqual(p("bytes=-10", 100), { start: 90, end: 99 });
    assert.deepEqual(p("bytes=50-500", 100), { start: 50, end: 99 });
    assert.equal(p("bytes=200-300", 100), "invalid");
    assert.equal(p("bytes=9-3", 100), "invalid");
    assert.equal(p("items=1-2", 100), null);
  });

  it("dispositionOf: ảnh/nhạc/video/pdf inline, còn lại (kể cả svg, html) tải về", () => {
    assert.match(store.dispositionOf("image/png", "a.png"), /^inline/);
    assert.match(store.dispositionOf("audio/mpeg", "a.mp3"), /^inline/);
    assert.match(store.dispositionOf("application/pdf", "a.pdf"), /^inline/);
    for (const m of ["image/svg+xml", "text/html", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]) assert.match(store.dispositionOf(m, "a"), /^attachment/);
    assert.match(store.dispositionOf("text/plain", "Báo cáo.txt"), /filename\*=UTF-8''B%C3%A1o%20c%C3%A1o\.txt/);
  });

  it("marker lịch sử: tạo ra ⇒ tách lại đúng; dòng lạ không bị nuốt", () => {
    const f = { mediaId: "cm_" + "a1".repeat(12), name: "so lieu.xlsx", mime: "application/vnd.ms-excel", bytes: 2048 };
    const line = store.fileMarker(f);
    const out = store.splitFileMarkers("Em gửi file rồi ạ\n" + line + "\n[[cell-file:hong]]");
    assert.deepEqual(out.files, [f]);
    assert.equal(out.text, "Em gửi file rồi ạ\n[[cell-file:hong]]");
  });
});

describe("v2 history files + the download route (S105-M1)", () => {
  it("historyItems: hàng marker ⇒ item có files[], expired theo kho; không lộ sender", async () => {
    const store = await import("./cell-chat-media-store.js");
    const id = "cm_" + "b2".repeat(12);
    const rows: any[] = [
      { role: "user", content: "làm bảng giúp anh", senderId: OWNER_UID, origin: "cell_chat", createdAt: "t1" },
      { role: "assistant", content: store.fileMarker({ mediaId: id, name: "bang.xlsx", mime: "application/vnd.ms-excel", bytes: 99 }), origin: "cell_chat", createdAt: "t2" },
      { role: "assistant", content: "Bảng đây ạ", origin: "cell_chat", createdAt: "t3" },
    ];
    const items = routes.historyItems(rows, (m) => m === id);
    assert.equal(items.length, 3);
    assert.deepEqual(items[1], { role: "assistant", text: "", via: "cell_chat", at: "t2", files: [{ media_id: id, name: "bang.xlsx", mime: "application/vnd.ms-excel", bytes: 99, kind: "file", expired: true }] });
    assert.ok(!JSON.stringify(items).includes(OWNER_UID));
  });

  it("route /cell-chat/media: chủ tải được (200 + Range 206 + Content-Disposition); hash lạ ⇒ 403; hết hạn ⇒ 404; id sai ⇒ 400", async () => {
    const { bootWpTest, createTenantAccount, hdr, outboxRows } = await import("../../wp-surface/wp-test-harness.js");
    void outboxRows;
    const ctx = await bootWpTest({ HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
    try {
      await createTenantAccount(ctx.app, 7, "Shop Hoa", "100001");
      const put = await ctx.app.request("/wp/config", { method: "PUT", headers: hdr(7), body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: 1, key_id: 7, accounts: [fx("bundle.owner_agent").account] }) });
      assert.equal(put.status, 200);
      (await import("../../brain-core/packs/sync.js")).stopPackSync();
      const store = await import("./cell-chat-media-store.js");
      const src = path.join(dataDirOfTest(), "ccsrc.bin");
      fs.writeFileSync(src, "0123456789");
      const saved = await store.saveCellChatMedia({ tenantId: 7, accountId: "100001", ownerHash: OWNER_HASH, name: "ghi chu.txt", mime: "text/plain", sourcePath: src });
      const url = (hash: string, id = saved.mediaId) => `/wp/cell-chat/media/${id}?account_id=100001&user_hash=${hash}`;
      const ok = await ctx.app.request(url(OWNER_HASH), { headers: hdr(7) });
      assert.equal(ok.status, 200);
      assert.equal(await ok.text(), "0123456789");
      assert.equal(ok.headers.get("accept-ranges"), "bytes");
      assert.match(ok.headers.get("content-disposition") ?? "", /^attachment; filename\*=UTF-8''ghi%20chu\.txt/);
      assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
      const part = await ctx.app.request(url(OWNER_HASH), { headers: { ...hdr(7), Range: "bytes=2-5" } });
      assert.equal(part.status, 206);
      assert.equal(await part.text(), "2345");
      assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
      assert.equal((await ctx.app.request(url("ab".repeat(32)), { headers: hdr(7) })).status, 403);
      assert.equal((await ctx.app.request(url(OWNER_HASH, "cm_" + "0".repeat(24)), { headers: hdr(7) })).status, 404);
      assert.equal((await ctx.app.request(url(OWNER_HASH, "evil"), { headers: hdr(7) })).status, 400);
      assert.equal((await ctx.app.request("/wp/cell-chat/capabilities", { headers: hdr(7) })).status, 200);
    } finally {
      await ctx.close();
    }
  });
});
const dataDirOfTest = (): string => dataDir;

// [2026-10-13 03:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B3 — "does the cell remember the last 20 messages and fold older ones into a summary after 30?"
describe("memory: window of 20 rows + summary after 30 (shared thread)", () => {
  it("lượt k nạp đúng min(2(k-1), 20) tin gần nhất; chưa tóm tắt khi backlog < 30; sau lượt 25 (50 tin) thì tóm tắt và lượt 26 thấy bản tóm tắt", async () => {
    const acc = { ...account, id: "100777" } as AccountConfig; // a number whose owner never wrote on Zalo: the thread row is created by Cell Chat itself
    const summ = await import("../../conversation/thread-summarizer.js");
    const store = await import("../../conversation/thread-store.js");
    const seen: { history: number; hasSummary: boolean }[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const msgs = (o.prompt as { role: string }[]).filter((m) => m.role === "user" || m.role === "assistant");
        seen.push({ history: msgs.length - 1, hasSummary: JSON.stringify(o.prompt).includes("TOM-TAT-X") });
        return thanhKetQuaStream(answer("ok"));
      },
    });
    const generator = async () => "TOM-TAT-X";
    for (let k = 1; k <= 26; k++) {
      const out = await cc.runCellChatTurn(envelope({ trace_id: `tcc_mem_turn_${String(k).padStart(6, "0")}`, account_id: acc.id, parts: [{ type: "text", text: `tin số ${k}` }] }), acc, () => undefined, {
        resolveModel: () => model,
        awaitSummary: true,
        summarize: (a: string, t: string) => summ.maybeSummarizeThread(a, t, generator),
      });
      assert.ok(out.ok, `lượt ${k} phải chạy`);
      if (k === 24) assert.equal((await store.getThreadSummary(acc.id, OWNER_UID)).summary, "", "48 tin: backlog 28 < 30 ⇒ chưa tóm tắt");
      if (k === 25) assert.equal((await store.getThreadSummary(acc.id, OWNER_UID)).summary, "TOM-TAT-X", "50 tin: backlog 30 ⇒ tóm tắt và lưu vào dòng thread");
    }
    assert.deepEqual(seen.slice(0, 4).map((s) => s.history), [0, 2, 4, 6]);
    for (let k = 11; k <= 26; k++) assert.equal(seen[k - 1]!.history, 20, `lượt ${k}: cửa sổ đúng 20 tin`);
    assert.equal(seen[24]!.hasSummary, false, "lượt 25 chưa có tóm tắt trong prompt");
    assert.equal(seen[25]!.hasSummary, true, "lượt 26 thấy bản tóm tắt trong prompt");
    const { coversTo } = await store.getThreadSummary(acc.id, OWNER_UID);
    assert.ok(coversTo > 0, "tóm tắt nhớ nó phủ tới tin nào");
  });
});

// [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B1/B2/B4/B5/B6 — TwinChat sessions on the cell (owner Q106-1a), cell-output@1, quick-create.
describe("PHASE-0.106 sessions: one TwinChat session = one cell thread", () => {
  it("phiên chính / không phiên / cc_u cũ ⇒ thread chính; phiên khác ⇒ thread riêng ổn định, ≤ 64 ký tự, khác nhau theo phiên", () => {
    for (const sid of [undefined, "", "brain_sess_0_12_cc00", "cc_u12"]) {
      const r = role.resolveMirror(account, OWNER_HASH, sid);
      assert.ok(r.ok && r.threadId === OWNER_UID && r.thread === "zalo_1_1" && r.mainThreadId === OWNER_UID, String(sid));
    }
    const a = role.resolveMirror(account, OWNER_HASH, "brain_sess_1760000000000_12_ab12");
    const a2 = role.resolveMirror(account, OWNER_HASH, "brain_sess_1760000000000_12_ab12");
    const b = role.resolveMirror(account, OWNER_HASH, "brain_sess_1760000000999_12_cd34");
    assert.ok(a.ok && a2.ok && b.ok);
    if (!a.ok || !a2.ok || !b.ok) return;
    assert.equal(a.thread, "cellchat_session");
    assert.equal(a.mainThreadId, OWNER_UID);
    assert.equal(a.senderId, OWNER_UID, "vẫn nói như chủ (trí nhớ dài hạn theo người)");
    assert.match(a.threadId, /^cc:100001:1234567890123456789:[a-f0-9]{8}$/);
    assert.equal(a.threadId, a2.threadId, "cùng phiên ⇒ cùng thread");
    assert.notEqual(a.threadId, b.threadId, "khác phiên ⇒ khác thread");
    const long = role.sessionThreadId("x".repeat(40), OWNER_UID, "brain_sess_1");
    assert.ok(long.length <= 64 && long.startsWith("cc:"), "id dài ⇒ băm cả cụm, vẫn ≤ 64");
    const unlinkedBlock: OwnerAgentBlock = { ...block, staff: block.staff!.map((s) => ({ ...s, uid: "" })) };
    const st = role.resolveMirror({ ...account, ownerAgent: unlinkedBlock }, STAFF_LINKED, "brain_sess_1760000000000_5_ee11");
    assert.ok(st.ok && st.thread === "cellchat_session" && st.mainThreadId === `cellchat:${account.id}:${STAFF_LINKED.slice(0, 8)}` && st.threadId.startsWith("cc:100001:wp"));
  });

  it("lượt trong phiên mới: lịch sử sạch, không đụng thread Zalo 1-1, thấy tóm tắt thread chính làm bối cảnh nền", async () => {
    const acc = { ...account, id: "100888", tenantId: 0 } as AccountConfig;
    const store = await import("../../conversation/thread-store.js");
    const quiet = new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream(answer("ok")) });
    for (const k of [1, 2]) await cc.runCellChatTurn(envelope({ trace_id: `tcc_s106_main_00000${k}`, account_id: acc.id, parts: [{ type: "text", text: `chuyện chính ${k}` }] }), acc, () => undefined, { resolveModel: () => quiet, summarize: async () => undefined });
    await store.setThreadSummary(acc.id, OWNER_UID, "NEN-CHINH: chủ đang mở quán cà phê", 1);
    const mainBefore = (await history.getRecentMessages(acc.id, OWNER_UID, 50)).length;

    const prompts: string[] = [];
    const model = new MockLanguageModelV4({ doStream: async (o) => (prompts.push(JSON.stringify(o.prompt)), thanhKetQuaStream(answer("Dạ phiên mới."))) });
    const frames: Json[] = [];
    const sid = "brain_sess_1760000000000_12_ab12";
    const out = await cc.runCellChatTurn(envelope({ trace_id: "tcc_s106_sess_000001", account_id: acc.id, session: { session_id: sid }, parts: [{ type: "text", text: "mở phiên mới" }] }), acc, (f) => frames.push(f), { resolveModel: () => model, summarize: async () => undefined });
    assert.ok(out.ok, JSON.stringify(frames.find((f) => f.type === "error")));
    assert.ok(!prompts[0]!.includes("chuyện chính 1"), "phiên mới không nạp tin của thread chính");
    assert.ok(prompts[0]!.includes("NEN-CHINH"), "có bối cảnh nền từ tóm tắt thread chính");
    const done = frames.find((f) => f.type === "final_done")!;
    assert.deepEqual([done.thread, done.session_id], ["cellchat_session", sid]);
    const started = frames.find((f) => f.type === "twin_event" && f.event === "turn_started")!;
    assert.equal(started.data.session_id, sid);
    assert.ok(started.data.base_summary_chars > 0);
    assert.equal((await history.getRecentMessages(acc.id, OWNER_UID, 50)).length, mainBefore, "thread Zalo 1-1 không thêm hàng nào");
    const sessRows = await history.getRecentMessages(acc.id, role.sessionThreadId(acc.id, OWNER_UID, sid), 10);
    assert.deepEqual(sessRows.map((r) => r.role), ["user", "assistant"]);
    assert.equal(routes.historyItems(sessRows)[0]!.text, "mở phiên mới");
  });

  it("turn-complete 1.2: session_id + thread_kind + files (cell-output@1); không phiên ⇒ byte cũ 1.0", async () => {
    const tc = await import("../turn-complete.js");
    const out = await import("./cell-output.js");
    const r = role.resolveMirror(account, OWNER_HASH);
    assert.ok(r.ok);
    if (!r.ok) return;
    const axis = cc.mirrorAxisOf(envelope(), account, r);
    const file = out.toCellOutput({ mediaId: "cm_" + "a".repeat(24), name: "danh-sach-khach.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: 1234, expiresAt: Date.UTC(2026, 9, 20) }, { traceId: "t1", sessionId: "brain_sess_1", via: "cell_chat" });
    assert.deepEqual([file.contract, file.kind, file.output_id, file.expires_at], ["cell-output@1.1.0", "spreadsheet", "co_" + "a".repeat(24), "2026-10-20T00:00:00.000Z"]);
    const ev = tc.buildTurnCompleteEvent({ axis, answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 1 }, spans: {}, trace: [], via: "cell_chat", session: { sessionId: "brain_sess_1", threadKind: "cellchat_session", files: [file] } });
    assert.equal(ev.contract, "twin-agent-turn-complete@1.2.0");
    assert.deepEqual([ev.session_id, ev.thread_kind, ev.files?.length, ev.via], ["brain_sess_1", "cellchat_session", 1, "cell_chat"]);
    const old = tc.buildTurnCompleteEvent({ axis, answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 1 }, spans: {}, trace: [] });
    assert.equal(old.contract, "twin-agent-turn-complete@1.0.0");
    assert.equal("session_id" in old, false);
    assert.equal("files" in old, false);
    const cases: [string, string, string][] = [["image/png", "a.png", "image"], ["audio/mpeg", "a.mp3", "audio"], ["application/pdf", "a.pdf", "pdf"], ["application/octet-stream", "slide.pptx", "presentation"], ["text/plain", "ghi-chu.md", "text"], ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x.docx", "document"]];
    for (const [mime, name, kind] of cases) assert.equal(out.cellOutputKind(mime, name), kind, name);
  });

  it("nút tạo nhanh: builtins theo số; prefer_tool ⇒ một dòng persona, chỉ khi lượt có tool đó", async () => {
    const qc = await import("./quick-create.js");
    const all = { music: true, video: true, voice: true };
    assert.deepEqual(qc.quickCreateBuiltins({ disabledTools: [] }, all), [...qc.QUICK_CREATE_KEYS]);
    assert.deepEqual(qc.quickCreateBuiltins({ disabledTools: ["create_image"] }, { music: false, video: false, voice: false }), ["create_excel_file", "create_word_document", "create_powerpoint_file"]);
    assert.ok(!(qc.QUICK_CREATE_KEYS as readonly string[]).includes("create_pdf_file"), "PDF đã bỏ có chủ đích (D-L22): không có nút PDF");

    const prompts: string[] = [];
    const model = new MockLanguageModelV4({ doStream: async (o) => (prompts.push(JSON.stringify(o.prompt)), thanhKetQuaStream(answer("ok"))) });
    const run = (opts: Json, id: string) => cc.runCellChatTurn(envelope({ trace_id: id, mirror_opts: opts, parts: [{ type: "text", text: "Tạo file Excel danh sách khách mẫu" }] }), account, () => undefined, { resolveModel: () => model, summarize: async () => undefined });
    assert.ok((await run({ prefer_tool: "create_excel_file", prefer_label: "Excel" }, "tcc_s106_pref_000001")).ok);
    assert.ok(prompts[0]!.includes("bấm nút tạo nhanh «Excel»") && prompts[0]!.includes("create_excel_file"));
    // [2026-10-24 10:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-18 SW-5: the message names Excel and the mock makes no file ⇒ run 1 also has a file wrap-up call; read run 2's own prompts
    const truocLuot2 = prompts.length;
    assert.ok((await run({ prefer_tool: "list_threads" }, "tcc_s106_pref_000002")).ok, "tool không có trong lượt ⇒ không có dòng gợi ý, lượt vẫn chạy");
    assert.ok(prompts.length > truocLuot2 && !prompts[truocLuot2]!.includes("bấm nút tạo nhanh"));
    assert.throws(() => envelope({ mirror_opts: { prefer_tool: "Bad Tool!" } }));
  });
});
