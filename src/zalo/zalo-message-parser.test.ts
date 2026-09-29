import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ThreadType } from "zca-js";
import { describeForHistory, extensionFromFileName, parseIncomingMessage } from "./zalo-message-parser.js";

// parser không chạm src/config/env.ts nên import tĩnh được bình thường

const SELF_ID = "self-999";

describe("parseIncomingMessage", () => {
  it("đọc tin nhắn text thường", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      isSelf: false,
      data: { content: "chào bot", uidFrom: "user-1", dName: "Hải", msgId: "m1", cliMsgId: "c1" },
    });

    assert.equal(msg.text, "chào bot");
    assert.equal(msg.images.length, 0);
    assert.equal(msg.threadId, "thread-1");
    assert.equal(msg.senderId, "user-1");
    assert.equal(msg.senderName, "Hải");
    assert.equal(msg.isGroup, false);
  });

  it("đọc ảnh kèm caption - caption thành text, ảnh vào images", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: {
        msgType: "chat.photo",
        content: { title: "ảnh này là gì", thumb: "https://z.vn/thumb.jpg", hd: "https://z.vn/hd.jpg" },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.text, "ảnh này là gì");
    assert.equal(msg.images.length, 1);
    // Payload chỉ có thumb + hd: mức "normal" không có bản vừa nên lùi về hd
    assert.equal(msg.images[0]!.url, "https://z.vn/hd.jpg");
  });

  it("có đủ biến thể thì mặc định lấy bản normal, KHÔNG lấy hd (hd đắt gấp mấy lần token)", () => {
    const content = {
      title: "vé số",
      thumb: "https://z.vn/thumb.jpg",
      normalUrl: "https://z.vn/normal.jpg",
      hd: "https://z.vn/hd.jpg",
    };
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: { msgType: "chat.photo", content, uidFrom: "user-1" },
    });
    assert.equal(msg.images[0]!.url, "https://z.vn/normal.jpg");

    // Đổi mức chất lượng thì đổi ảnh lấy về - dùng khi cần đọc chi tiết rất nhỏ
    const hdMsg = parseIncomingMessage(
      "acc-test",
      SELF_ID,
      { threadId: "thread-1", type: ThreadType.User, data: { msgType: "chat.photo", content, uidFrom: "user-1" } },
      "hd",
    );
    assert.equal(hdMsg.images[0]!.url, "https://z.vn/hd.jpg");
  });

  it("không nhận media không phải ảnh làm image", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      data: {
        msgType: "chat.video.msg",
        content: { title: "clip", href: "https://z.vn/clip.mp4" },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.images.length, 0);
    assert.equal(msg.text, "clip");
  });

  it("đọc tin nhắn THOẠI - href vào voiceUrl, KHÔNG vào images", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: {
        msgType: "chat.voice",
        content: { title: "", href: "https://z.vn/voice.m4a" },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.voiceUrl, "https://z.vn/voice.m4a");
    assert.equal(msg.images.length, 0);
    assert.equal(describeForHistory(msg), "[tin nhắn thoại]");
  });

  it("tin thoại có href không phải http -> voiceUrl bỏ trống (không tin dữ liệu lạ)", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: { msgType: "chat.voice", content: { href: "not-a-url" }, uidFrom: "user-1" },
    });

    assert.equal(msg.voiceUrl, undefined);
  });

  it("tin thường (không voice/photo) không có voiceUrl", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: { content: "chào bot", uidFrom: "user-1" },
    });

    assert.equal(msg.voiceUrl, undefined);
  });

  it("đọc file đính kèm (msgType share.file) - đuôi ưu tiên từ propertyExt.ext", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: {
        msgType: "share.file",
        content: { title: "BaoCao", href: "https://z.vn/file/abc123" },
        propertyExt: { ext: "pdf", size: 1234 },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.documentUrl, "https://z.vn/file/abc123");
    assert.equal(msg.documentFileName, "BaoCao.pdf");
    assert.equal(msg.images.length, 0);
    assert.equal(describeForHistory(msg), "BaoCao [gửi kèm file BaoCao.pdf]");
  });

  it("file có đủ đuôi trong title thì không thêm đuôi trùng", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: {
        msgType: "share.file",
        content: { title: "HopDong.docx", href: "https://z.vn/file/xyz" },
        propertyExt: { ext: "docx" },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.documentFileName, "HopDong.docx");
  });

  it("thiếu propertyExt.ext thì fallback đọc đuôi từ title", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: {
        msgType: "share.file",
        content: { title: "SoLieu.xlsx", href: "https://z.vn/file/xyz" },
        uidFrom: "user-1",
      },
    });

    assert.equal(msg.documentUrl, "https://z.vn/file/xyz");
    assert.equal(msg.documentFileName, "SoLieu.xlsx");
  });

  it("file có href không phải http -> documentUrl bỏ trống (không tin dữ liệu lạ)", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: { msgType: "share.file", content: { href: "not-a-url", title: "x.pdf" }, uidFrom: "user-1" },
    });

    assert.equal(msg.documentUrl, undefined);
  });

  it("tin thường (không share.file) không có documentUrl", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      type: ThreadType.User,
      data: { content: "chào bot", uidFrom: "user-1" },
    });

    assert.equal(msg.documentUrl, undefined);
    assert.equal(msg.documentFileName, undefined);
  });

  it("nhận diện @mention bot", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "group-1",
      type: ThreadType.Group,
      data: { content: "@bot giúp tôi", uidFrom: "user-1", mentions: [{ uid: SELF_ID }] },
    });

    assert.equal(msg.mentionsMe, true);
    assert.equal(msg.isGroup, true);
  });

  it("mention người khác không tính là mention bot", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "group-1",
      type: ThreadType.Group,
      data: { content: "@Nam ơi", uidFrom: "user-1", mentions: [{ uid: "user-2" }] },
    });

    assert.equal(msg.mentionsMe, false);
  });

  it("payload rỗng không làm crash, trả về giá trị mặc định", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {});

    assert.equal(msg.text, "");
    assert.equal(msg.threadId, "");
    assert.equal(msg.senderId, "");
    assert.equal(msg.senderName, "Người dùng");
    assert.equal(msg.threadType, ThreadType.User);
    assert.equal(msg.isGroup, false);
    assert.equal(msg.mentionsMe, false);
    assert.equal(msg.images.length, 0);
  });

  it("giữ data gốc trong rawData để tool dùng lại", () => {
    const data = { content: "hi", uidFrom: "user-1", msgId: "m42" };
    const msg = parseIncomingMessage("acc-test", SELF_ID, { threadId: "t", data });

    assert.equal(msg.rawData, data);
    assert.equal(msg.msgId, "m42");
  });
});

describe("extensionFromFileName", () => {
  it("tách đúng đuôi, chữ thường, không dấu chấm", () => {
    assert.equal(extensionFromFileName("BaoCao.PDF"), "pdf");
    assert.equal(extensionFromFileName("so lieu.xlsx"), "xlsx");
  });

  it("không có đuôi -> chuỗi rỗng", () => {
    assert.equal(extensionFromFileName("tai-lieu"), "");
    assert.equal(extensionFromFileName(""), "");
  });
});
