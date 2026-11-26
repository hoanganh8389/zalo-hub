import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, outboxRows, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7/8/9/13 — POST /wp/channel/v1/commands (lệnh bizcity_channel_command@1 0.2 của Open CRM):
 * nhận ⇒ 202 ngay; gửi tin qua lõi /wp/outbound (một khoá một lần) ⇒ delivery.updated mang hints.commandKey; thả tim; thu hồi (cliMsgId từ tin vọng) ⇒ touch revoked;
 * đồng bộ danh bạ (tên + ảnh, không SĐT) ⇒ profile.updated / thread.updated backfill, lần 2 trong ngày ⇒ 429; tìm theo SĐT ⇒ profile.updated có hints.phone;
 * thân sai / số lạ / sai kênh ⇒ chặn.
 */
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
const calls: { op: string; args: unknown[] }[] = [];
const KEY = 222;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, KEY, "Shop Hoa Mai", "acc-cake");
  const { updateAccount } = await import("../../config/account-store.js");
  await updateAccount(id, { zaloUid: "7350219485123001001" });
  const rec = (op: string, ret: unknown) => async (...args: unknown[]) => { calls.push({ op, args }); return ret; };
  ctx.fake.setApi(id, {
    sendMessage: rec("sendMessage", { message: { msgId: "m-1" } }),
    getAllGroups: rec("getAllGroups", { gridVerMap: { g_1: "1" } }),
    getAllFriends: rec("getAllFriends", [{ userId: "800001", displayName: "Thảo Vy", avatar: "https://a/800001.jpg", phoneNumber: "0909000111" }]),
    getGroupInfo: rec("getGroupInfo", { gridInfoMap: { g_1: { name: "Hội yêu váy hoa", fullAvt: "https://g/1.jpg", totalMember: 248 } } }),
    addReaction: rec("addReaction", { msgIds: [] }),
    undo: rec("undo", {}),
    findUser: rec("findUser", { uid: "800002", display_name: "Anh Khoa" }),
  });
});
after(async () => { await ctx.close(); });

const command = (o: Record<string, unknown>) => ({
  contract: "bizcity_channel_command@1", idempotencyKey: `cake:1:send:${Math.random().toString().slice(2, 8)}`, channel: "zalo_personal",
  channelAccount: { cellRef: "100001", externalAccountId: "7350219485123001001" }, target: { externalThreadId: "u_8812", anchor: null },
  content: { type: "text", text: "Dạ còn ạ", attachments: [] }, options: { messageTag: null, quoteExternalMessageId: null }, requestedBy: { kind: "user", id: "7" }, ...o,
});
const post = (body: unknown, account = id) => app.request("/wp/channel/v1/commands", { method: "POST", headers: hdr(KEY, { "x-bizcity-account-id": account }), body: JSON.stringify(body) });
const touches = async () => (await outboxRows()).filter((r) => r.event === "bizcity_touch").map((r) => r.payload as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
async function until<T>(f: () => Promise<T | undefined>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v !== undefined) return v; if (Date.now() > end) assert.fail("hết giờ chờ"); await new Promise((r) => setTimeout(r, 10)); }
}

describe("POST /wp/channel/v1/commands", () => {
  it("thân sai ⇒ 400; số lạ ⇒ 404; sai kênh ⇒ 400; thao tác chưa làm ⇒ 400; account.test ⇒ 202", async () => {
    assert.equal((await post({ contract: "khac" })).status, 400);
    assert.equal((await post(command({ operation: "account.test" }), "999999")).status, 404); // id đúng khuôn nhưng không thuộc tenant
    assert.equal((await post(command({ operation: "account.test", channel: "facebook_personal" }))).status, 400); // sai kênh (channel_mismatch)
    assert.equal((await post(command({ operation: "history.sync" }))).status, 400);
    assert.equal((await post(command({ operation: "account.test", target: { externalThreadId: null, anchor: null } }))).status, 202);
  });

  it("message.send ⇒ 202; gửi qua lõi outbound đúng người nhận; delivery.updated sent mang commandKey + mã tin thật; cùng khoá ⇒ không gửi Zalo lần hai", async () => {
    const c = command({ operation: "message.send", idempotencyKey: "cake:88123:send:1" });
    assert.equal((await post(c)).status, 202);
    const d = await until(async () => (await touches()).find((t) => t.type === "delivery.updated" && t.hints?.commandKey === "cake:88123:send:1"));
    assert.deepEqual(d.delivery, { status: "sent", externalMessageId: "m-1" });
    assert.equal(d.docKey, "zalo_personal|7350219485123001001|u_8812|m-1");
    assert.equal(calls.filter((x) => x.op === "sendMessage").length, 1);
    assert.equal((calls.find((x) => x.op === "sendMessage")!.args[1]), "u_8812");
    assert.equal((await post(c)).status, 202);
    await until(async () => ((await touches()).filter((t) => t.hints?.commandKey === "cake:88123:send:1").length >= 2 ? true : undefined));
    assert.equal(calls.filter((x) => x.op === "sendMessage").length, 1, "lần hai phát lại kết quả cũ, không gửi Zalo");
  });

  it("reaction.add ❤️ ⇒ addReaction; message.revoke ⇒ undo với cliMsgId từ tin vọng ⇒ touch revoked version > 2", async () => {
    assert.equal((await post(command({ operation: "reaction.add", target: { externalThreadId: "u_8812", anchor: null, externalMessageId: "m-1" }, options: { messageTag: null, quoteExternalMessageId: null, reaction: "❤️" } }))).status, 202);
    await until(async () => calls.find((x) => x.op === "addReaction"));
    const { recordSelfEcho } = await import("../../zalo/self-echo-registry.js");
    recordSelfEcho(id, "m-1", "cli-1");
    assert.equal((await post(command({ operation: "message.revoke", idempotencyKey: "cake:88123:revoke:1", target: { externalThreadId: "u_8812", anchor: null, externalMessageId: "m-1" } }))).status, 202);
    const u = await until(async () => calls.find((x) => x.op === "undo"));
    assert.deepEqual(u.args[0], { msgId: "m-1", cliMsgId: "cli-1" });
    const rv = await until(async () => (await touches()).find((t) => t.content?.type === "revoked"));
    assert.equal(rv.docKey, "zalo_personal|7350219485123001001|u_8812|m-1");
    assert.ok(rv.version > 2);
  });

  it("directory.sync ⇒ hồ sơ bạn bè (tên + ảnh, KHÔNG SĐT) + nhóm (tên / ảnh / số thành viên) dạng backfill; lần hai trong ngày ⇒ 429", async () => {
    assert.equal((await post(command({ operation: "directory.sync", target: { externalThreadId: null, anchor: null } }))).status, 202);
    const p = await until(async () => (await touches()).find((t) => t.type === "profile.updated" && t.sender?.externalId === "800001"));
    assert.deepEqual(p.sender, { scope: "global", externalId: "800001", displayName: "Thảo Vy", avatarRef: "https://a/800001.jpg" });
    assert.equal(p.history.backfill, true);
    assert.equal(JSON.stringify(p).includes("0909000111"), false, "không mang SĐT trong danh sách bạn bè");
    const g = await until(async () => (await touches()).find((t) => t.type === "thread.updated"));
    assert.deepEqual(g.thread, { externalThreadId: "g_1", kind: "group_thread", anchor: null, info: { name: "Hội yêu váy hoa", avatarRef: "https://g/1.jpg", memberCount: 248 } });
    assert.equal((await post(command({ operation: "directory.sync", target: { externalThreadId: null, anchor: null } }))).status, 429);
  });

  it("contact.find ⇒ tìm trên Zalo ⇒ profile.updated có hints.phone; thiếu phone ⇒ 400", async () => {
    assert.equal((await post(command({ operation: "contact.find", target: { externalThreadId: null, anchor: null }, options: { messageTag: null, quoteExternalMessageId: null } }))).status, 400);
    assert.equal((await post(command({ operation: "contact.find", target: { externalThreadId: null, anchor: null }, options: { messageTag: null, quoteExternalMessageId: null, phone: "0909123456" } }))).status, 202);
    const f = await until(async () => (await touches()).find((t) => t.type === "profile.updated" && t.sender?.externalId === "800002"));
    assert.deepEqual([f.sender.displayName, f.hints.phone], ["Anh Khoa", "0909123456"]);
  });
});
