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

  // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — đổi CÓ CHỦ Ý: video không còn "mù" - href vào videoUrl (vẫn không vào images/documentUrl)
  it("tin video: không nhận làm image, href vào videoUrl", () => {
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
    assert.equal(msg.videoUrl, "https://z.vn/clip.mp4");
    assert.equal(msg.documentUrl, undefined);
    assert.equal(msg.voiceUrl, undefined);
    assert.equal(msg.videoDurationSec, undefined);
  });

  it("tin video: params (chuỗi JSON, duration ms) ⇒ thời lượng giây, dung lượng, ảnh bìa; params rác không vỡ", () => {
    const msg = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      data: {
        msgType: "chat.video.msg",
        content: { title: "", href: "https://z.vn/v.mp4", thumb: "https://z.vn/v.jpg", params: JSON.stringify({ duration: 65500, video_width: 720, fileSize: "1048576" }) },
        uidFrom: "user-1",
      },
    });
    assert.equal(msg.videoUrl, "https://z.vn/v.mp4");
    assert.equal(msg.videoThumbUrl, "https://z.vn/v.jpg");
    assert.equal(msg.videoDurationSec, 65.5);
    assert.equal(msg.videoBytes, 1048576);

    const junk = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "thread-1",
      data: { msgType: "chat.video.msg", content: { href: "https://z.vn/v.mp4", params: "{not json" }, uidFrom: "user-1" },
    });
    assert.equal(junk.videoUrl, "https://z.vn/v.mp4");
    assert.equal(junk.videoDurationSec, undefined);
    assert.equal(junk.videoBytes, undefined);

    // href không phải http ⇒ không có videoUrl; loại tin khác không bao giờ có videoUrl
    const bad = parseIncomingMessage("acc-test", SELF_ID, { threadId: "t", data: { msgType: "chat.video.msg", content: { href: "file:///x.mp4" } } });
    assert.equal(bad.videoUrl, undefined);
    const voice = parseIncomingMessage("acc-test", SELF_ID, { threadId: "t", data: { msgType: "chat.voice", content: { href: "https://z.vn/a.m4a" } } });
    assert.equal(voice.videoUrl, undefined);
    assert.equal("videoUrl" in voice, false);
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

  // [2026-10-18 02:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — ca thật 14:06: file .docx bị báo "định dạng chưa hỗ trợ" vì propertyExt.ext là rác {"shouldParseLinkOrContact":0}
  it("propertyExt.ext KHÔNG phải đuôi (JSON / chữ lạ / quá dài) ⇒ bỏ qua, dùng đuôi có sẵn trong tên", () => {
    for (const ext of ['{"shouldParseLinkOrContact":0}', "docx. x", "a".repeat(20), "", 0, null]) {
      const msg = parseIncomingMessage("acc-test", SELF_ID, {
        threadId: "thread-1",
        type: ThreadType.User,
        data: { msgType: "share.file", content: { title: "Dinh_vi_Tro_ly_so_AI_Zalo.docx", href: "https://z.vn/file/abc" }, propertyExt: { ext, size: 1 }, uidFrom: "user-1" },
      });
      assert.equal(msg.documentFileName, "Dinh_vi_Tro_ly_so_AI_Zalo.docx", `ext=${JSON.stringify(ext)}`);
    }
    const noExt = parseIncomingMessage("acc-test", SELF_ID, {
      threadId: "t", type: ThreadType.User,
      data: { msgType: "share.file", content: { title: "BaoCao", href: "https://z.vn/file/abc" }, propertyExt: { ext: '{"shouldParseLinkOrContact":0}' }, uidFrom: "user-1" },
    });
    assert.equal(noExt.documentFileName, "BaoCao", "no valid extension anywhere ⇒ the name is left as is (never glued with junk)");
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
