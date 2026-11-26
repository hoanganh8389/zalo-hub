// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — tin Facebook vào: parser theo struct bridge (events.go), chống trùng khi bridge
// phát lại, chỉ tenant khai nhận Facebook mới được phát, tin nhóm bị bỏ (D017-7), outbox có `platform`.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { buildFbInboundForward, laMotMot } from "./fb-message-parser.js";
import { docJson } from "./fb-json-bigint.js";
import { bootWpTest, hdr, outboxRows, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

const ACC = { id: "1711111111301", label: "FB bán hàng", fbUid: "100089000000001" };

describe("fb-message-parser (thuần)", () => {
  it("tin thường 1-1 của khách ⇒ inbound_forward có platform, e2ee=false, origin customer, AI bỏ qua", () => {
    const e = docJson<{ event: { type: string; data: unknown } }>('{"event":{"type":"message","data":{"id":"mid.$abc","threadId":100089000000777,"threadType":1,"senderId":100089000000777,"text":"Shop ơi còn size M?","timestampMs":1764000000123}}}').event;
    const ev = buildFbInboundForward(ACC, e, "zh-test-1", "t1")!;
    assert.equal(ev.platform, "facebook_personal");
    assert.equal(ev.e2ee, false);
    assert.equal(ev.thread_id, "100089000000777");
    assert.equal(ev.from_user_id, "100089000000777");
    assert.equal(ev.message_text, "Shop ơi còn size M?");
    assert.equal(ev.message_time, 1764000000);
    assert.equal(ev.origin, "customer");
    assert.equal(ev.is_self, 0);
    assert.equal(ev.bot_skipped_reason, "facebook_personal_manual");
  });

  it("tin E2EE 1-1 (JID @msgr) + ảnh mã hoá ⇒ nhãn chữ, không URL", () => {
    const ev = buildFbInboundForward(ACC, { type: "e2eeMessage", data: { id: "3EB0X", chatJid: "100089000000777@msgr", senderId: "100089000000777", text: "", timestampMs: 1764000000000, attachments: [{ type: "image" }] } }, "zh", "t")!;
    assert.equal(ev.e2ee, true);
    assert.equal(ev.thread_id, "100089000000777");
    assert.equal(ev.message_type, "text");
    assert.match(ev.message_text, /Ảnh/);
    assert.equal(ev.image_url, "");
  });

  it("chính nick gõ trên điện thoại ⇒ is_self, origin native_zalo, thread = người kia", () => {
    const ev = buildFbInboundForward(ACC, { type: "message", data: { id: "m2", threadId: "100089000000777", threadType: 0, senderId: ACC.fbUid, text: "Dạ còn ạ" } }, "zh", "t")!;
    assert.equal(ev.is_self, 1);
    assert.equal(ev.origin, "native_zalo");
    assert.equal(ev.from_user_id, "100089000000777");
  });

  it("tin nhóm (threadType 2, JID không phải @msgr, thread lạ khi chưa biết loại) ⇒ null", () => {
    assert.equal(buildFbInboundForward(ACC, { type: "message", data: { id: "g1", threadId: "222", threadType: 2, senderId: "333", text: "x" } }, "zh", "t"), null);
    assert.equal(buildFbInboundForward(ACC, { type: "e2eeMessage", data: { id: "g2", chatJid: "123@g.us", senderId: "333" } }, "zh", "t"), null);
    assert.equal(laMotMot("message", { threadId: "222", threadType: 0, senderId: "333" }, ACC.fbUid), false);
  });

  it("ảnh tin thường ⇒ image + url; thoại ⇒ file; sự kiện không phải tin ⇒ null", () => {
    const img = buildFbInboundForward(ACC, { type: "message", data: { id: "i1", threadId: "7", threadType: 1, senderId: "7", attachments: [{ type: "image", url: "https://scontent/x.jpg" }] } }, "zh", "t")!;
    assert.deepEqual([img.message_type, img.image_url], ["image", "https://scontent/x.jpg"]);
    const voice = buildFbInboundForward(ACC, { type: "message", data: { id: "v1", threadId: "7", threadType: 1, senderId: "7", attachments: [{ type: "voice", url: "https://cdn/a.mp4" }] } }, "zh", "t")!;
    assert.deepEqual([voice.message_type, voice.file_url, voice.file_name], ["file", "https://cdn/a.mp4", "tin-nhan-thoai"]);
    assert.equal(buildFbInboundForward(ACC, { type: "typing", data: {} }, "zh", "t"), null);
  });
});

describe("handleFbInbound (DB thật)", () => {
  let ctx: WpTestContext;
  let app: Hono<WpEnv>;
  const KEY = 412;
  before(async () => {
    ctx = await bootWpTest();
    app = ctx.app;
    const { env } = await import("../config/env.js");
    env.FB_PERSONAL_ENABLED = true;
    await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 1, key_id: KEY, accounts: [], accepts_platforms: ["facebook_personal"] }) });
    const r = await app.request("/wp/accounts", { method: "POST", headers: hdr(KEY), body: JSON.stringify({ label: ACC.label, account_id: ACC.id, platform: "facebook_personal" }) });
    assert.equal(r.status, 200);
    const { updateAccount } = await import("../config/account-store.js");
    await updateAccount(ACC.id, { fbUid: ACC.fbUid });
  });
  after(async () => { await ctx.close(); });

  const msg = (id: string) => ({ type: "message", data: { id, threadId: "100089000000777", threadType: 1, senderId: "100089000000777", text: "hi" } });

  it("lần đầu ⇒ outbox inbound_forward có platform; phát lại cùng id ⇒ duplicate, không thêm outbox", async () => {
    const { handleFbInbound } = await import("./fb-inbound.js");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.1")), "forwarded");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.1")), "duplicate");
    const rows = (await outboxRows()).filter((r) => r.event === "inbound_forward" && r.account_id === ACC.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.payload.platform, "facebook_personal");
    assert.equal(rows[0]!.payload.message_id, "mid.1");
  });

  it("D017-5: site rút lại accepts_platforms ⇒ không phát", async () => {
    await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 2, key_id: KEY, accounts: [], accepts_platforms: [] }) });
    const { handleFbInbound } = await import("./fb-inbound.js");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.2")), "not_accepted");
  });

  // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-11 — hai đích độc lập: WP theo accepts_platforms, Open CRM theo targets
  it("site WP chưa nhận FB nhưng tenant bật cake ⇒ chỉ phát bizcity_touch facebook_personal", async () => {
    await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 3, key_id: KEY, accounts: [], accepts_platforms: [], targets: ["cake"] }) });
    const { handleFbInbound } = await import("./fb-inbound.js");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.4")), "forwarded");
    const rows = (await outboxRows()).filter((r) => r.account_id === ACC.id && JSON.stringify(r.payload).includes("mid.4"));
    assert.deepEqual(rows.map((r) => r.event), ["bizcity_touch"]);
    const t = rows[0]!.payload as unknown as { channel: string; docKey: string; channelAccount: { externalAccountId: string } };
    assert.equal(t.channel, "facebook_personal");
    assert.equal(t.channelAccount.externalAccountId, ACC.fbUid);
    assert.match(t.docKey, /^facebook_personal|/);
  });

  it("cả hai đích ⇒ inbound_forward cho WP + bizcity_touch cho Cake; phát lại ⇒ duplicate, không thêm", async () => {
    await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 4, key_id: KEY, accounts: [], accepts_platforms: ["facebook_personal"], targets: ["wp", "cake"] }) });
    const { handleFbInbound } = await import("./fb-inbound.js");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.5")), "forwarded");
    assert.equal(await handleFbInbound(ACC.id, msg("mid.5")), "duplicate");
    const rows = (await outboxRows()).filter((r) => r.account_id === ACC.id && JSON.stringify(r.payload).includes("mid.5"));
    assert.deepEqual(rows.map((r) => r.event).sort(), ["bizcity_touch", "inbound_forward"]);
  });

  it("số Zalo / nick lạ ⇒ no_account", async () => {
    const { handleFbInbound } = await import("./fb-inbound.js");
    assert.equal(await handleFbInbound("khong-co", msg("mid.3")), "no_account");
  });
});
