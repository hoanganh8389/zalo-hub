import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ThreadType } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { env } from "../config/env.js";
import { shouldRespond } from "./allowlist-filter.js";

// allowlist-filter chỉ ĐỌC env (không ghi DB/đĩa) nên import tĩnh env.ts được

function makeAccount(overrides: Partial<AccountConfig> = {}): AccountConfig {
  return {
    id: "acc-test",
    label: "Test",
    enabled: true,
    agentId: "agent-test",
    allowlist: { mode: "all", userIds: [] },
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
    ...overrides,
  };
}

function makeMessage(overrides: Partial<ParsedMessage> = {}): ParsedMessage {
  return {
    accountId: "acc-test",
    threadId: "thread-1",
    threadType: ThreadType.User,
    isGroup: false,
    senderId: "user-1",
    senderName: "Người dùng",
    text: "chào bot",
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
    ...overrides,
  };
}

describe("shouldRespond", () => {
  it("bỏ qua tin do chính bot gửi", async () => {
    const decision = shouldRespond(makeAccount(), makeMessage({ isSelf: true }));
    assert.equal(decision.respond, false);
  });

  it("bỏ qua tin không có text/ảnh/voice/document/sticker (sticker giả, doodle...)", async () => {
    const decision = shouldRespond(makeAccount(), makeMessage({ text: "   " }));
    assert.equal(decision.respond, false);
  });

  it("nhận tin chỉ có ảnh, không có chữ", async () => {
    const msg = makeMessage({ text: "", images: [{ url: "https://example.com/a.jpg" }] });
    assert.equal(shouldRespond(makeAccount(), msg).respond, true);
  });

  it("nhận tin nhắn THOẠI dù text còn rỗng - phiên âm chạy SAU ở message-turn-processor.ts, không phải \"không có nội dung\" (đúng bug đã gặp thật: mọi tin thoại bị lọc bỏ ở đây trước khi kịp phiên âm)", async () => {
    const msg = makeMessage({ text: "", images: [], voiceUrl: "https://z.vn/voice.m4a" });
    assert.equal(shouldRespond(makeAccount(), msg).respond, true);
  });

  it("nhận tin FILE ĐÍNH KÈM dù text còn rỗng - trích chữ chạy SAU, áp đúng bài học đã trả giá với voice", async () => {
    const msg = makeMessage({ text: "", images: [], documentUrl: "https://z.vn/file/abc" });
    assert.equal(shouldRespond(makeAccount(), msg).respond, true);
  });

  it("nhận tin STICKER dù text còn rỗng - tra chi tiết chạy SAU (resolveBatchStickers), áp đúng bài học đã trả giá với voice/document", async () => {
    const msg = makeMessage({ text: "", images: [], stickerRef: { id: 123, cateId: 1, type: 1 } });
    assert.equal(shouldRespond(makeAccount(), msg).respond, true);
  });

  it("bỏ qua group khi account tắt trả lời group", async () => {
    const account = makeAccount({ respondToGroups: false });
    const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: true });
    assert.equal(shouldRespond(account, msg).respond, false);
  });

  it("group không @mention + passive listen: không trả lời nhưng ghi history", async () => {
    const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: false });
    const decision = shouldRespond(makeAccount(), msg);
    assert.equal(decision.respond, false);
    assert.equal(decision.record, true);
  });

  it("group không @mention + tắt passive listen: bỏ qua hẳn", async () => {
    const account = makeAccount({ groupPassiveListen: false });
    const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: false });
    const decision = shouldRespond(account, msg);
    assert.equal(decision.respond, false);
    assert.equal(decision.record, false);
  });

  it("thread tắt bot: không trả lời nhưng vẫn ghi history", async () => {
    const decision = shouldRespond(makeAccount(), makeMessage(), false);
    assert.equal(decision.respond, false);
    assert.equal(decision.record, true);
  });

  it("ngoài allowlist thì không ghi gì kể cả khi thread tắt bot", async () => {
    const account = makeAccount({ allowlist: { mode: "list", userIds: ["user-9"] } });
    const decision = shouldRespond(account, makeMessage({ senderId: "user-1" }), false);
    assert.equal(decision.record, false);
  });

  it("tin của chính bot không bao giờ được ghi passive", async () => {
    const decision = shouldRespond(makeAccount(), makeMessage({ isSelf: true }));
    assert.equal(decision.record, false);
  });

  it("tin được trả lời thì cũng được ghi history", async () => {
    const decision = shouldRespond(makeAccount(), makeMessage());
    assert.equal(decision.respond, true);
    assert.equal(decision.record, true);
  });

  it("trả lời trong group khi có @mention bot", async () => {
    const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: true });
    assert.equal(shouldRespond(makeAccount(), msg).respond, true);
  });

  it("cờ per-account groupRequireMention=false KHÔNG nới được: cell bắt buộc @mention (mặc định)", async () => {
    const account = makeAccount({ groupRequireMention: false });
    const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: false });
    assert.equal(shouldRespond(account, msg).respond, false);
  });

  it("chỉ người vận hành cell (GROUP_REQUIRE_MENTION=false) mới nới được", async () => {
    const prev = env.GROUP_REQUIRE_MENTION;
    env.GROUP_REQUIRE_MENTION = "false";
    try {
      const account = makeAccount({ groupRequireMention: false });
      const msg = makeMessage({ isGroup: true, threadType: ThreadType.Group, mentionsMe: false });
      assert.equal(shouldRespond(account, msg).respond, true);
    } finally {
      env.GROUP_REQUIRE_MENTION = prev;
    }
  });

  it("chặn sender ngoài allowlist khi mode=list", async () => {
    const account = makeAccount({ allowlist: { mode: "list", userIds: ["user-9"] } });
    const decision = shouldRespond(account, makeMessage({ senderId: "user-1" }));
    assert.equal(decision.respond, false);
    assert.match(decision.reason, /allowlist/);
  });

  it("cho qua sender nằm trong allowlist khi mode=list", async () => {
    const account = makeAccount({ allowlist: { mode: "list", userIds: ["user-1"] } });
    assert.equal(shouldRespond(account, makeMessage({ senderId: "user-1" })).respond, true);
  });

  it("mode=all thì không lọc theo userIds", async () => {
    const account = makeAccount({ allowlist: { mode: "all", userIds: ["user-9"] } });
    assert.equal(shouldRespond(account, makeMessage({ senderId: "user-1" })).respond, true);
  });
});
