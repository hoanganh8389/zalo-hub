import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, outboxRows, settle, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * `POST /wp/outbound` (1a-1, T-9): tin nhân viên - gửi NGUYÊN VĂN, idempotency
 * theo tenant+account+key, tự pause thread (1a-7) + phát `thread_state`.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
type SendCall = { msg: Record<string, unknown>; to: string; kind: number };
let sends: SendCall[];
let sendImpl: (call: SendCall) => Promise<unknown>;
let keyN = 0;
const key = () => `key-${++keyN}`;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, 111, "Outbound", "acc-out");
  sends = [];
  sendImpl = async () => ({ message: { msgId: "msg-1" } });
  ctx.fake.setApi(id, {
    sendMessage: async (msg: Record<string, unknown>, to: string, kind: number) => {
      const call = { msg, to, kind };
      sends.push(call);
      return sendImpl(call);
    },
    sendFriendRequest: async () => ({}),
    addUserToGroup: async (uid: string) => ({ errorMembers: uid === "666" ? ["666"] : [] }),
  });
  const threads = await import("../../conversation/thread-store.js");
  await threads.recordThreadActivity({ accountId: id, threadId: "9001", threadType: 0, displayName: "Khách", lastSenderName: "Khách" });
});

after(async () => {
  await ctx.close();
});

const send = (body: Record<string, unknown>, keyId = 111) => app.request("/wp/outbound", { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });
const base = () => ({ account_id: id, recipient: "9001", text: "xin chào", idempotency_key: key() });

describe("POST /wp/outbound · kiểm tra", () => {
  it("lỗi 400 parity zca", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ ...base(), account_id: "" }, "invalid_account_id"],
      [{ ...base(), account_id: undefined }, "invalid_account_id"],
      [{ ...base(), recipient: " " }, "recipient_required"],
      [{ ...base(), idempotency_key: "" }, "idempotency_key_required"],
      [{ ...base(), idempotency_key: undefined }, "idempotency_key_required"],
      [{ ...base(), text: "" }, "text_or_attachment_required"],
      [{ ...base(), text: undefined, attachments: [{ url: "ftp://x/y" }] }, "text_or_attachment_required"],
      [{ ...base(), mentions: [{ pos: 0, len: 999, uid: "1" }] }, "invalid_mentions"],
      [{ ...base(), mentions: [{ pos: 0, len: 2, uid: "1" }], attachments: [{ url: "https://x/y.png" }] }, "mentions_with_attachments_unsupported"],
    ];
    for (const [body, code] of cases) {
      const res = await send(body);
      assert.equal(res.status, 400, code);
      assert.equal((await json(res)).error, code);
    }
    const idemp = await json(await send({ ...base(), idempotency_key: "" }));
    assert.equal(idemp.code, "idempotency_key_required");
    assert.equal(idemp.success, false);
    assert.equal(sends.length, 0);
  });

  it("body không phải JSON ⇒ 400 invalid_account_id (không 500)", async () => {
    const res = await app.request("/wp/outbound", { method: "POST", headers: hdr(111), body: "{hong" });
    assert.equal(res.status, 400);
  });

  it("account của tenant khác ⇒ 404; không phiên ⇒ 409 no_session", async () => {
    assert.equal((await send(base(), 222)).status, 404);
    const idle = await createTenantAccount(app, 111, "idle", "acc-idle");
    const res = await send({ ...base(), account_id: idle });
    assert.equal(res.status, 409);
    assert.deepEqual(await json(res), { ok: false, error: "no_session", code: "no_session" });
  });

  it("account_id dạng số JSON cũng nhận", async () => {
    const num = await createTenantAccount(app, 111, "số", "100777");
    ctx.fake.setApi(num, { sendMessage: async () => ({ message: { msgId: "n1" } }) });
    const res = await send({ ...base(), account_id: 100777 });
    assert.equal(res.status, 200);
  });
});

describe("POST /wp/outbound · gửi", () => {
  it("thành công ⇒ message_id, ghi origin=crm, đếm metric", async () => {
    sends = [];
    const res = await send({ ...base(), text: "chào anh" });
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.equal(body.ok, true);
    assert.equal(body.success, true);
    assert.equal(body.queued, false);
    assert.equal(body.message_id, "msg-1");
    assert.deepEqual(body.message_ids, ["msg-1"]);
    assert.equal(body.idempotency_replayed, false);
    assert.equal(body.quote_applied, false);
    assert.equal(sends.length, 1);
    assert.deepEqual(sends[0]!.msg, { msg: "chào anh" });
    assert.equal(sends[0]!.to, "9001");
    assert.equal(sends[0]!.kind, 0);
    const origin = await import("../../hub-sink/outbound-origin-registry.js");
    assert.equal(origin.takeOutboundOrigin(id, "msg-1"), "crm");
    const { metricsSnapshot } = await import("../../shared/metrics.js");
    assert.ok((metricsSnapshot().counters['zalohub_outbound_total{tenant="111",result="ok"}'] ?? 0) >= 1);
  });

  it("T-9: text > 1800 ký tự gửi NGUYÊN VĂN trong MỘT lần sendMessage", async () => {
    sends = [];
    const text = "Dòng rất dài. ".repeat(200); // 2800 ký tự
    assert.ok(text.length > 1800);
    const res = await send({ ...base(), text });
    assert.equal(res.status, 200);
    assert.equal(sends.length, 1);
    assert.equal(sends[0]!.msg.msg, text);
  });

  it("thread_kind=group ⇒ ThreadType.Group; mentions + quote được chuyển nguyên", async () => {
    sends = [];
    const quote = { uidFrom: "1", msgId: "m", cliMsgId: "c", msgType: "webchat", ts: "1", content: "hi", ttl: "5" };
    const res = await send({ ...base(), thread_kind: "GROUP", text: "@Hải ok", mentions: [{ pos: 0, len: 4, uid: "12345" }], quote });
    assert.equal(res.status, 200);
    assert.equal((await json(res)).quote_applied, true);
    assert.equal(sends[0]!.kind, 1);
    assert.deepEqual(sends[0]!.msg.mentions, [{ pos: 0, len: 4, uid: "12345" }]);
    assert.deepEqual(sends[0]!.msg.quote, { ...quote, ttl: 5, propertyExt: undefined });
    // quote thiếu trường bắt buộc ⇒ bỏ qua, không lỗi
    const r2 = await json(await send({ ...base(), quote: { msgId: "m" } }));
    assert.equal(r2.quote_applied, false);
  });

  it("msgId rơi về attachment[0].msgId; không có id ⇒ message_id null", async () => {
    sendImpl = async () => ({ attachment: [{ msgId: 77 }] });
    assert.equal((await json(await send(base()))).message_id, "77");
    sendImpl = async () => ({});
    const b = await json(await send(base()));
    assert.equal(b.message_id, null);
    assert.deepEqual(b.message_ids, []);
    sendImpl = async () => ({ message: { msgId: "msg-1" } });
  });

  it("provider ném ⇒ 502 kèm message cắt 200 ký tự + metric lỗi", async () => {
    sendImpl = async () => {
      throw new Error("Z".repeat(300));
    };
    const res = await send(base());
    assert.equal(res.status, 502);
    const body = await json(res);
    assert.equal(body.ok, false);
    assert.equal(String(body.error).length, 200);
    const { metricsSnapshot } = await import("../../shared/metrics.js");
    assert.ok((metricsSnapshot().counters['zalohub_zalo_errors_total{tenant="111",op="outbound"}'] ?? 0) >= 1);
    sendImpl = async () => ({ message: { msgId: "msg-1" } });
  });
});

describe("POST /wp/outbound · idempotency", () => {
  it("cùng key hai lần ⇒ lần hai idempotency_replayed:true, sendMessage một lần", async () => {
    sends = [];
    const body = base();
    const r1 = await json(await send(body));
    const r2res = await send(body);
    assert.equal(r2res.status, 200);
    const r2 = await json(r2res);
    assert.equal(r2.idempotency_replayed, true);
    assert.equal(r2.message_id, r1.message_id);
    assert.equal(sends.length, 1);
  });

  it("cùng key khác body ⇒ 409 idempotency_conflict", async () => {
    const body = base();
    await send(body);
    const res = await send({ ...body, text: "khác" });
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "idempotency_conflict");
  });

  it("gửi hỏng rồi thử lại cùng key ⇒ gửi lại thật", async () => {
    sends = [];
    const body = base();
    sendImpl = async () => {
      throw new Error("mất mạng");
    };
    assert.equal((await send(body)).status, 502);
    sendImpl = async () => ({ message: { msgId: "lan-2" } });
    const r = await json(await send(body));
    assert.equal(r.ok, true);
    assert.equal(r.message_id, "lan-2");
    assert.equal(r.idempotency_replayed, false);
    assert.equal(sends.length, 2);
  });

  it("đang xử lý mà tới cùng key ⇒ 409 idempotency_in_progress", async () => {
    sends = [];
    let release!: () => void;
    sendImpl = () => new Promise((resolve) => (release = () => resolve({ message: { msgId: "cham" } })));
    const body = base();
    const p1 = send(body);
    await settle();
    const r2 = await send(body);
    assert.equal(r2.status, 409);
    assert.equal((await json(r2)).code, "idempotency_in_progress");
    release();
    assert.equal((await p1).status, 200);
    assert.equal(sends.length, 1);
    sendImpl = async () => ({ message: { msgId: "msg-1" } });
  });

  it("key cắt ở 191 ký tự và khoá theo tenant", async () => {
    const long = "k".repeat(300);
    await send({ ...base(), idempotency_key: long });
    const r = await json(await send({ ...base(), idempotency_key: `${long}duoi-khac` }));
    assert.equal(r.idempotency_replayed, true);
  });
});

describe("POST /wp/outbound · tự pause thread (1a-7)", () => {
  it("pauseOnManualReply mặc định bật ⇒ paused_until tương lai + thread_state vào outbox/Hub", async () => {
    ctx.posts.length = 0;
    const res = await json(await send(base()));
    assert.ok(res.paused_until, "paused_until phải có");
    const until = Date.parse(String(res.paused_until));
    assert.ok(until > Date.now() + 25 * 60_000 && until <= Date.now() + 31 * 60_000, "mặc định 30 phút");
    const threads = await import("../../conversation/thread-store.js");
    assert.equal(await threads.isThreadPaused(id, "9001"), true);

    await settle();
    const rows = (await outboxRows()).filter((r) => r.event === "thread_state" && r.account_id === id);
    assert.ok(rows.length >= 1);
    const ev = rows[rows.length - 1]!.payload;
    assert.equal(rows[rows.length - 1]!.tenant_id, 111);
    assert.equal(ev.conversation_id, "9001");
    assert.equal(ev.reason, "manual_reply");
    assert.equal(ev.bot_enabled, true);
    assert.equal(ev.paused_until, res.paused_until);
    assert.equal(ev.bridge_instance_id, "zh-test-1");
    // hub-sink giả đã nhận
    const posted = ctx.posts.find((p) => p.event.event === "thread_state" && p.event.paused_until === res.paused_until);
    assert.ok(posted);
    // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5 — worker outbox truyền thêm id tài khoản của dòng (Hub tra số cho bizcity_touch)
    assert.deepEqual(posted!.tenant, { keyId: 111, clientInstanceId: "b2i_111", accountId: "acc-out" });
  });

  it("MANUAL_REPLY_PAUSE_MINUTES theo account (config bundle) quyết định độ dài pause", async () => {
    const { setAccountTuning } = await import("../../config/runtime-tuning-settings.js");
    await setAccountTuning(id, 111, "MANUAL_REPLY_PAUSE_MINUTES", 5);
    const res = await json(await send(base()));
    const until = Date.parse(String(res.paused_until));
    assert.ok(until > Date.now() + 4 * 60_000 && until <= Date.now() + 5 * 60_000 + 1000);
    await setAccountTuning(id, 111, "MANUAL_REPLY_PAUSE_MINUTES", 0);
    assert.equal((await json(await send(base()))).paused_until, null);
    await setAccountTuning(id, 111, "MANUAL_REPLY_PAUSE_MINUTES", null);
  });

  // [2026-10-27 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-U6 — the person's own files from the web Find panel never pause the bot
  it("purpose owner_files ⇒ gửi thật nhưng KHÔNG pause thread", async () => {
    const threads = await import("../../conversation/thread-store.js");
    await threads.setThreadPausedUntil(id, "9001", null);
    const res = await json(await send({ ...base(), purpose: "owner_files", idempotency_key: "s145-send-owner-files-1" }));
    assert.equal(res.ok, true);
    assert.equal(res.paused_until, null);
    assert.equal(await threads.isThreadPaused(id, "9001"), false);
  });

  it("thread chưa có trong `threads` ⇒ không pause, không phát event", async () => {
    const before = (await outboxRows()).filter((r) => r.event === "thread_state").length;
    const res = await json(await send({ ...base(), recipient: "chua-co-thread" }));
    assert.equal(res.ok, true);
    assert.equal(res.paused_until, null);
    await settle();
    assert.equal((await outboxRows()).filter((r) => r.event === "thread_state").length, before);
  });

  it("pauseOnManualReply tắt ⇒ paused_until null", async () => {
    const { updateAccount } = await import("../../config/account-store.js");
    const threads = await import("../../conversation/thread-store.js");
    await threads.setThreadPausedUntil(id, "9001", null);
    await updateAccount(id, { pauseOnManualReply: false });
    const res = await json(await send(base()));
    assert.equal(res.paused_until, null);
    assert.equal(await threads.isThreadPaused(id, "9001"), false);
    await updateAccount(id, { pauseOnManualReply: true });
  });
});

describe("POST /wp/friend-request và /wp/group-invite", () => {
  it("friend-request: 404 tenant khác, 400 thiếu user_id, 409 no_session, 200 ok", async () => {
    const call = (body: Record<string, unknown>, keyId = 111) => app.request("/wp/friend-request", { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });
    assert.equal((await call({ account_id: id, user_id: "1" }, 222)).status, 404);
    const thieu = await call({ account_id: id });
    assert.equal(thieu.status, 400);
    assert.equal((await json(thieu)).error, "user_id_required");
    const idle = await createTenantAccount(app, 111, "idle2", "acc-idle-2");
    assert.equal((await call({ account_id: idle, user_id: "1" })).status, 409);
    const ok = await call({ account_id: id, user_id: "1", msg: "kết bạn nhé" });
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { ok: true });
  });

  it("group-invite: kiểm tham số, provider từ chối ⇒ 502 provider_rejected", async () => {
    const call = (body: Record<string, unknown>) => app.request("/wp/group-invite", { method: "POST", headers: hdr(111), body: JSON.stringify(body) });
    assert.equal((await json(await call({ account_id: id, user_id: "1" }))).error, "group_id_required");
    assert.equal((await json(await call({ account_id: id, group_id: "1" }))).error, "user_id_required");
    const ok = await call({ account_id: id, group_id: "1", user_id: "2" });
    assert.equal(ok.status, 200);
    const rejected = await call({ account_id: id, group_id: "1", user_id: "666" });
    assert.equal(rejected.status, 502);
    assert.equal((await json(rejected)).code, "provider_rejected");
  });
});
