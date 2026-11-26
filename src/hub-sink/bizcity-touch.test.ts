import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * [2026-11-26 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-4 — `buildBizcityTouch` (bizcity_touch@1 cho Open Cake).
 * Ví dụ "khách nhắn chữ" và "chủ gõ trên điện thoại" TRÙNG TỪNG CHỮ với fixture `touch.zalo-message.json` / `touch.zalo-message-sent.json`
 * của open-cake (`packages/contracts/fixtures`), nơi chúng được kiểm bằng zod `TouchSchema` — hai repo cùng một ví dụ, lệch là test bên nào đó đỏ.
 */
let dataDir: string;
let t: typeof import("./bizcity-touch.js");

before(async () => {
  dataDir = setupTestEnv();
  t = await import("./bizcity-touch.js");
});
after(() => cleanupTestEnv(dataDir));

const account = { id: "1711111111111", label: "Shop Hoa Mai", zaloUid: "7350219485123001001" };
const msg = {
  accountId: "1711111111111", threadId: "u_8812", threadType: 0, isGroup: false, senderId: "u_8812", senderName: "Lan Hương", text: "Shop còn váy hoa size M không?",
  images: [], msgId: "m_9001", cliMsgId: "c-1", isSelf: false, rawData: { ts: 1764144000000 },
} as Record<string, unknown>;
const EV = "01JDAB0000000000000000Z001";

describe("buildBizcityTouch", () => {
  it("khách nhắn chữ ⇒ message.received, đúng từng trường của hợp đồng", () => {
    const b = t.buildBizcityTouch(account, msg as never, "customer", { eventId: EV });
    assert.deepEqual(b, {
      contract: "bizcity_touch@1", eventId: EV, type: "message.received", occurredAt: "2025-11-26T08:00:00.000Z", source: "cell:zh-local-1",
      docKey: "zalo_personal|7350219485123001001|u_8812|m_9001", version: 1, channel: "zalo_personal",
      channelAccount: { externalAccountId: "7350219485123001001", kind: "personal" },
      thread: { externalThreadId: "u_8812", kind: "dm", anchor: null },
      sender: { scope: "global", externalId: "u_8812", displayName: "Lan Hương", avatarRef: null },
      direction: "inbound", content: { type: "text", text: "Shop còn váy hoa size M không?", attachments: [] },
      hints: { phone: null, email: null, privateReplyOf: null }, encryption: { e2ee: false, decryptedOnCell: false }, delivery: null, history: { backfill: false, cursor: null },
    });
  });

  it("chủ gõ trên điện thoại / nhân viên CRM ⇒ message.sent, người gửi là chính nick", () => {
    for (const origin of ["native_zalo", "crm"] as const) {
      const b = t.buildBizcityTouch(account, { ...msg, isSelf: true, senderId: "x", text: "Dạ còn ạ" } as never, origin, { eventId: EV });
      assert.deepEqual(b, {
        contract: "bizcity_touch@1", eventId: EV, type: "message.sent", occurredAt: "2025-11-26T08:00:00.000Z", source: "cell:zh-local-1",
        docKey: "zalo_personal|7350219485123001001|u_8812|m_9001", version: 1, channel: "zalo_personal",
        channelAccount: { externalAccountId: "7350219485123001001", kind: "personal" },
        thread: { externalThreadId: "u_8812", kind: "dm", anchor: null },
        sender: { scope: "global", externalId: "7350219485123001001", displayName: "Shop Hoa Mai", avatarRef: null },
        direction: "outbound", content: { type: "text", text: "Dạ còn ạ", attachments: [] },
        hints: { phone: null, email: null, privateReplyOf: null }, encryption: { e2ee: false, decryptedOnCell: false }, delivery: null, history: { backfill: false, cursor: null },
      });
    }
  });

  it("không rò định danh nội bộ: không account_id / tenant / contactId trong thân", () => {
    const s = JSON.stringify(t.buildBizcityTouch(account, msg as never, "customer"));
    for (const k of ["account_id", "tenantId", "siteId", "contactId", "cookie", "token"]) assert.equal(s.includes(k), false, k);
    assert.equal(s.includes(account.id), false); // id cell chỉ là dự phòng khi chưa có uid
  });

  it("nhóm ⇒ group_thread; ảnh / thoại / tệp ⇒ attachments + nhãn thay chữ; nhãn dán ⇒ sticker", () => {
    const grp = t.buildBizcityTouch(account, { ...msg, isGroup: true, threadId: "g_55" } as never, "customer", { eventId: EV });
    assert.equal(grp.thread.kind, "group_thread");
    const img = t.buildBizcityTouch(account, { ...msg, text: "", images: [{ url: "https://cdn.zalo/a.jpg" }] } as never, "customer", { eventId: EV });
    assert.deepEqual([img.content.type, img.content.attachments], ["image", [{ type: "image", ref: "https://cdn.zalo/a.jpg" }]]);
    const voice = t.buildBizcityTouch(account, { ...msg, text: "", voiceUrl: "https://cdn.zalo/v.aac" } as never, "customer", { eventId: EV });
    assert.deepEqual([voice.content.type, voice.content.text, voice.content.attachments[0]], ["file", "[Tin nhắn thoại]", { type: "audio", ref: "https://cdn.zalo/v.aac" }]);
    const doc = t.buildBizcityTouch(account, { ...msg, text: "hoá đơn", documentUrl: "https://cdn.zalo/h.pdf", documentFileName: "hd.pdf" } as never, "customer", { eventId: EV });
    assert.deepEqual(doc.content.attachments, [{ type: "file", ref: "https://cdn.zalo/h.pdf", name: "hd.pdf" }]);
    const st = t.buildBizcityTouch(account, { ...msg, text: "", stickerRef: { id: 1 } } as never, "customer", { eventId: EV });
    assert.deepEqual([st.content.type, st.content.text], ["sticker", "[Nhãn dán]"]);
  });

  it("thiếu msgId ⇒ docKey thay thế (băm ổn định) + hints.surrogate; chưa có uid ⇒ dùng id cell; dấu | trong mã bị đổi", () => {
    const a = t.buildBizcityTouch(account, { ...msg, msgId: "" } as never, "customer", { eventId: EV });
    const b = t.buildBizcityTouch(account, { ...msg, msgId: "" } as never, "customer", { eventId: "01JDAB0000000000000000Z002" });
    assert.match(a.docKey, /^zalo_personal\|7350219485123001001\|u_8812\|s_[0-9a-f]{16}$/);
    assert.equal(a.docKey, b.docKey);
    assert.equal(a.hints.surrogate, true);
    const noUid = t.buildBizcityTouch({ ...account, zaloUid: "" }, msg as never, "customer", { eventId: EV });
    assert.equal(noUid.channelAccount.externalAccountId, "1711111111111");
    assert.equal(t.buildBizcityTouch(account, { ...msg, msgId: "a|b" } as never, "customer", { eventId: EV }).docKey.split("|").length, 4);
  });

  it("route + thân gửi: /zalo-hub/touch, không có trường event (đúng bizcity_touch@1); /inbound không đổi", async () => {
    const hc = await import("./hub-client.js");
    assert.equal(hc.eventUrl("bizcity_touch", "http://hub.test/wp-json/bizcity/v1/"), "http://hub.test/wp-json/bizcity/v1/zalo-hub/touch");
    assert.equal(hc.eventUrl("inbound_forward", "http://hub.test/wp-json/bizcity/v1"), "http://hub.test/wp-json/bizcity/v1/zalo-personal-bridge/inbound");
    const body = t.buildBizcityTouch(account, msg as never, "customer", { eventId: EV });
    const wire = hc.wireBody({ event: "bizcity_touch", ...body }) as Record<string, unknown>;
    assert.equal("event" in wire, false);
    assert.deepEqual(wire, body);
  });

  it("Facebook cá nhân (fixture fb017 1.3) ⇒ facebook_personal, fbUid, mid; E2EE ⇒ encryption giải ở Cell; tin mình gửi ⇒ message.sent", async () => {
    // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-11
    const { readFileSync } = await import("node:fs");
    const fx = JSON.parse(readFileSync("contracts/fixtures/fb017/inbound_forward.facebook.json", "utf8")) as { account: { id: string; label: string; fbUid: string }; event: never };
    const b = t.buildFbTouch(fx.account, fx.event, { eventId: EV });
    assert.deepEqual(b, {
      contract: "bizcity_touch@1", eventId: EV, type: "message.received", occurredAt: "2025-11-24T16:00:00.000Z", source: "cell:zh-local-1",
      docKey: "facebook_personal|100089000000001|100089000000777|mid.$cAAAfb017", version: 1, channel: "facebook_personal",
      channelAccount: { externalAccountId: "100089000000001", kind: "personal" },
      thread: { externalThreadId: "100089000000777", kind: "dm", anchor: null },
      sender: { scope: "global", externalId: "100089000000777", displayName: null, avatarRef: null },
      direction: "inbound", content: { type: "text", text: "Shop ơi còn size M không?", attachments: [] },
      hints: { phone: null, email: null, privateReplyOf: null }, encryption: { e2ee: false, decryptedOnCell: false }, delivery: null, history: { backfill: false, cursor: null },
    });
    const e2 = t.buildFbTouch(fx.account, { ...(fx.event as object), e2ee: true } as never, { eventId: EV });
    assert.deepEqual(e2.encryption, { e2ee: true, decryptedOnCell: true });
    const mine = t.buildFbTouch(fx.account, { ...(fx.event as object), origin: "native_zalo", is_self: 1 } as never, { eventId: EV });
    assert.deepEqual([mine.type, mine.direction, mine.sender.externalId], ["message.sent", "outbound", "100089000000001"]);
    const img = t.buildFbTouch(fx.account, { ...(fx.event as object), message_type: "image", image_url: "https://scontent/x.jpg", message_text: "" } as never, { eventId: EV });
    assert.deepEqual([img.content.type, img.content.attachments], ["image", [{ type: "image", ref: "https://scontent/x.jpg" }]]);
  });

  it("0.2: tin nhóm mang tên nhóm; trích dẫn + @nhắc từ dữ liệu thô zca; không có ⇒ không thêm trường", () => {
    // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-13
    const g = t.buildBizcityTouch(account, { ...msg, isGroup: true, threadId: "g_55", rawData: { ts: 1764144000000, quote: { globalMsgId: "m_8000", ownerId: "7350219485123001001", msg: "Váy mới về" }, mentions: [{ pos: 0, len: 13, uid: "7350219485123001001" }, { pos: 1, len: 0, uid: "x" }] } } as never, "customer", { eventId: EV, groupName: "Hội yêu váy hoa" });
    assert.deepEqual(g.thread.info, { name: "Hội yêu váy hoa", avatarRef: null, memberCount: null });
    assert.deepEqual(g.content.quote, { externalMessageId: "m_8000", senderExternalId: "7350219485123001001", text: "Váy mới về" });
    assert.deepEqual(g.content.mentions, [{ externalId: "7350219485123001001", pos: 0, len: 13 }]);
    const plain = t.buildBizcityTouch(account, msg as never, "customer", { eventId: EV });
    assert.equal("quote" in plain.content || "mentions" in plain.content || "info" in plain.thread, false);
  });

  it("kết quả lệnh: delivery.updated (sent / failed), thu hồi (version giây unix), hồ sơ backfill, nhóm backfill", () => {
    const o = { ownUid: "7350219485123001001", label: "Shop" };
    const d = t.buildDeliveryTouch("zalo_personal", o, "u_8812", "dm", "cake:1:send:1", { status: "sent", msgId: "m-1" }, 1764144000000);
    assert.deepEqual([d.type, d.version, d.docKey, d.hints, d.delivery], ["delivery.updated", 2, "zalo_personal|7350219485123001001|u_8812|m-1", { commandKey: "cake:1:send:1" }, { status: "sent", externalMessageId: "m-1" }]);
    const f = t.buildDeliveryTouch("zalo_personal", o, "u_8812", "dm", "cake:1:send:1", { status: "failed", errorCode: "no_session" }, 1764144000000);
    assert.equal(f.docKey, "zalo_personal|7350219485123001001|u_8812|cake:1:send:1");
    const r = t.buildRevokeTouch("zalo_personal", o, "u_8812", "dm", "m-1", 1764144000000);
    assert.deepEqual([r.type, r.version, r.content.type], ["message.sent", 1764144000, "revoked"]);
    const p = t.buildProfileTouch("zalo_personal", o, { uid: "800001", name: "Thảo Vy", avatar: "https://a/1.jpg" }, 1764144000000);
    assert.deepEqual([p.type, p.docKey, p.history.backfill, p.hints], ["profile.updated", "zalo_personal|7350219485123001001|800001|profile", true, {}]);
    const g = t.buildThreadInfoTouch("zalo_personal", o, { gid: "g_1", name: "Hội", avatar: null, members: 248 }, 1764144000000);
    assert.deepEqual([g.type, g.sender, g.thread.info], ["thread.updated", null, { name: "Hội", avatarRef: null, memberCount: 248 }]);
  });

  it("eventId: ULID 26 ký tự Crockford, khác nhau mỗi lần dựng (outbox giữ nguyên khi gửi lại)", () => {
    const ids = new Set(Array.from({ length: 50 }, () => t.newEventId()));
    assert.equal(ids.size, 50);
    for (const id of ids) assert.match(id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
    assert.equal(t.newEventId(0, Buffer.alloc(10)), "0".repeat(26));
  });
});
