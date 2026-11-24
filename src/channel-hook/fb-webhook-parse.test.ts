import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

// [2026-10-14 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8 — payload Meta ⇒ tin khách; mọi thứ khác đếm + bỏ, route vẫn 200
let P: typeof import("./fb-webhook-parse.js");
let T: typeof import("../agent/channel-turn.js");
const PAGE = "109638961896174";
const PSID = "24681357";
const ev = (messaging: unknown[], extra: Record<string, unknown> = {}) => ({ object: "page", entry: [{ id: PAGE, time: 1, messaging, ...extra }] });
const msg = (m: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ sender: { id: PSID }, recipient: { id: PAGE }, timestamp: 1_791_000_000_000, message: { mid: "m_AbCd1234", ...m }, ...over });

before(async () => {
  setupTestEnv();
  P = await import("./fb-webhook-parse.js");
  T = await import("../agent/channel-turn.js");
});

describe("bizcityParseFbWebhook", () => {
  it("tin chữ của khách ⇒ một tin, đủ trường", () => {
    const r = P.bizcityParseFbWebhook(ev([msg({ text: "  Shop còn hộp 500g không?  " })]));
    assert.equal(r.messages.length, 1);
    assert.deepEqual(r.messages[0], { pageId: PAGE, psid: PSID, mid: "m_AbCd1234", at: 1_791_000_000_000, text: "Shop còn hộp 500g không?", imageUrls: [] });
    assert.deepEqual(r.ignored, {});
  });
  it("ảnh khách gửi ⇒ nhận (Q109-4); sticker / audio / video / file một mình ⇒ bỏ 'unsupported'", () => {
    const img = P.bizcityParseFbWebhook(ev([msg({ attachments: [{ type: "image", payload: { url: "https://scontent.xx.fbcdn.net/a.jpg" } }] })]));
    assert.equal(img.messages.length, 1);
    assert.deepEqual(img.messages[0].imageUrls, ["https://scontent.xx.fbcdn.net/a.jpg"]);
    assert.equal(img.messages[0].text, "");
    const sticker = P.bizcityParseFbWebhook(ev([msg({ attachments: [{ type: "image", payload: { url: "https://x.y/s.png", sticker_id: 369239263222822 } }] })]));
    assert.equal(sticker.messages.length, 0);
    assert.equal(sticker.ignored.unsupported, 1);
    for (const type of ["audio", "video", "file", "location"]) {
      const r = P.bizcityParseFbWebhook(ev([msg({ attachments: [{ type, payload: { url: "https://x.y/z" } }] })]));
      assert.equal(r.messages.length, 0, type);
    }
  });
  it("chữ + ảnh ⇒ một tin có cả hai; URL không https và quá 4 ảnh bị bỏ", () => {
    const r = P.bizcityParseFbWebhook(
      ev([
        msg({
          text: "ảnh này là gì",
          attachments: [{ type: "image", payload: { url: "http://insecure/a.jpg" } }, ...[1, 2, 3, 4, 5].map((n) => ({ type: "image", payload: { url: `https://cdn.x/${n}.jpg` } }))],
        }),
      ]),
    );
    assert.equal(r.messages[0].text, "ảnh này là gì");
    assert.equal(r.messages[0].imageUrls.length, 4);
    assert.ok(r.messages[0].imageUrls.every((u) => u.startsWith("https://")));
  });
  it("echo, chính page, receipt, postback, không người gửi ⇒ bỏ có lý do", () => {
    const r = P.bizcityParseFbWebhook(
      ev([
        msg({ text: "echo", is_echo: true }),
        msg({ text: "tự nhắn" }, { sender: { id: PAGE } }),
        { sender: { id: PSID }, delivery: { mids: ["m_1"] } },
        { sender: { id: PSID }, read: { watermark: 1 } },
        { sender: { id: PSID }, postback: { payload: "GET_STARTED" } },
        msg({ text: "mồ côi" }, { sender: {} }),
        msg({}),
      ]),
    );
    assert.equal(r.messages.length, 0);
    assert.deepEqual(r.ignored, { echo: 1, self: 1, receipt: 2, postback: 1, no_sender: 1, empty: 1 });
  });
  it("trường feed (bình luận) ⇒ bỏ 'feed_not_enabled' (nợ N109-1), không ném", () => {
    const r = P.bizcityParseFbWebhook({ object: "page", entry: [{ id: PAGE, changes: [{ field: "feed", value: { item: "comment" } }] }] });
    assert.equal(r.messages.length, 0);
    assert.equal(r.ignored.feed_not_enabled, 1);
  });
  it("rác không throw: không phải object page, null, mảng, entry thiếu id", () => {
    for (const bad of [null, undefined, 5, "x", [], {}, { object: "user", entry: [] }, { object: "page" }, { object: "page", entry: [{}] }]) {
      const r = P.bizcityParseFbWebhook(bad);
      assert.equal(r.messages.length, 0);
    }
  });
  it("thiếu mid ⇒ mid giả ổn định (fbsim:…); thiếu timestamp ⇒ dùng giờ nhận", () => {
    const r = P.bizcityParseFbWebhook(ev([{ sender: { id: PSID }, message: { text: "hi" } }]), 1_700_000_000_000);
    assert.equal(r.messages[0].at, 1_700_000_000_000);
    assert.equal(r.messages[0].mid, `fbsim:${PAGE}:${PSID}:1700000000`);
  });
  it("hai tin trong một entry ⇒ giữ thứ tự", () => {
    const r = P.bizcityParseFbWebhook(ev([msg({ mid: "m_1", text: "một" }), msg({ mid: "m_2", text: "hai" })]));
    assert.deepEqual(r.messages.map((m) => m.text), ["một", "hai"]);
  });
});

describe("bizcityFbToInbound", () => {
  it("khớp channelInboundSchema của cell: trace/idem ổn định, cửa sổ 24 h, tenant từ tham số, không có role/person", () => {
    const m = P.bizcityParseFbWebhook(ev([msg({ text: "Shop còn hộp 500g không?" })])).messages[0];
    const a = P.bizcityFbToInbound(m, 7, "Nguyễn A");
    const b = P.bizcityFbToInbound(m, 7);
    assert.equal(a.trace_id, b.trace_id);
    assert.match(a.trace_id, /^CHTRACE[0-9A-F]{16}$/);
    assert.equal(a.idem, `cm:messenger:${PAGE}:m_AbCd1234`);
    assert.equal(a.tenant.key_id, 7);
    assert.equal(a.thread_key, PSID);
    assert.equal(a.platform_meta.window_24h_until, new Date(m.at + 24 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    const parsed = T.channelInboundSchema.safeParse(a);
    assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.issues));
    assert.equal(T.findForbiddenKey(a), null);
  });
  it("tin ảnh một mình vẫn qua schema (parts có image)", () => {
    const m = P.bizcityParseFbWebhook(ev([msg({ attachments: [{ type: "image", payload: { url: "https://cdn.x/a.jpg" } }] })])).messages[0];
    const a = P.bizcityFbToInbound(m, 7);
    assert.deepEqual(a.message.parts, [{ type: "image", url: "https://cdn.x/a.jpg" }]);
    assert.equal(T.channelInboundSchema.safeParse(a).success, true);
  });
});
