import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { TextStyle, type API, type Mention, type Style } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Tag lại tự động (`auto-tag-back-guard.ts`) chỉ nhúng `@Tên` vào ĐOẠN ĐẦU
 * TIÊN của câu trả lời - và phải DỊCH mọi `style` của đoạn đó theo đúng độ
 * dài phần vừa chèn, không thì span tô lệch hẳn khỏi chữ nó tô (đúng bài học
 * "gộp/chèn text mà quên dịch style" đã gặp ở nhiều chỗ khác trong repo).
 */

let dataDir: string;
let sender: typeof import("./send-reply-in-parts.js");

before(async () => {
  dataDir = setupTestEnv({ ZALO_MAX_MESSAGE_CHARS: "500", ZALO_MAX_MESSAGE_PARTS: "3" });
  sender = await import("./send-reply-in-parts.js");
});

after(async () => {
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

type LanGui = { msg: string; styles?: Style[]; mentions?: Mention[] };
let daGui: LanGui[] = [];
beforeEach(() => {
  daGui = [];
});

function taoMuc() {
  const api = {
    sendMessage: async (payload: LanGui) => {
      daGui.push({ msg: payload.msg, styles: payload.styles, mentions: payload.mentions });
      return { message: { msgId: daGui.length }, attachment: [] };
    },
  } as unknown as API;
  return { api, threadKey: "acc:thread", threadId: "thread", threadType: 0 } as never;
}

const TARGET = { uid: "u-1", name: "Amon Kemet" };

/** Đủ dài để chắc chắn bị cắt tới 2 đoạn với ZALO_MAX_MESSAGE_CHARS=500 ở trên */
const textDai = Array.from({ length: 10 }, (_, i) => `Đoạn nội dung số ${i + 1}. `.repeat(10)).join("\n\n");

describe("sendReplyInParts - tag lại tự động (mentionTarget)", () => {
  it("không truyền mentionTarget -> không có field mentions, hành vi cũ giữ nguyên", async () => {
    const muc = taoMuc();
    await sender.sendReplyInParts(muc, "chào bạn");
    assert.equal(daGui[0]!.mentions, undefined);
    assert.equal(daGui[0]!.msg, "chào bạn");
  });

  it("có mentionTarget -> đoạn đầu được chèn '@Tên ' và kèm đúng mentions", async () => {
    const muc = taoMuc();
    await sender.sendReplyInParts(muc, "cảm ơn bạn nhé", [], TARGET);

    assert.equal(daGui[0]!.msg, "@Amon Kemet cảm ơn bạn nhé");
    assert.deepEqual(daGui[0]!.mentions, [{ pos: 0, uid: "u-1", len: "@Amon Kemet".length }]);
  });

  it("style của đoạn đầu phải DỊCH đúng theo độ dài phần '@Tên ' vừa chèn", async () => {
    const muc = taoMuc();
    // "cảm ơn" ở vị trí 0, dài 6 - sau khi chèn "@Amon Kemet " (12 ký tự) phải dịch thành start=12
    const styles: Style[] = [{ start: 0, len: 6, st: TextStyle.Bold }];
    await sender.sendReplyInParts(muc, "cảm ơn bạn nhé", styles, TARGET);

    const tienTo = "@Amon Kemet ".length;
    assert.deepEqual(daGui[0]!.styles, [{ start: tienTo, len: 6, st: TextStyle.Bold }]);
    assert.equal(daGui[0]!.msg.slice(tienTo, tienTo + 6), "cảm ơn", "style phải trỏ đúng lại đúng chữ sau khi dịch");
  });

  it("model TỰ VIẾT sẵn '@Tên' ở đầu (bắt chước history) -> xén sạch rồi chèn lại ĐÚNG 1 lần, không dồn thành 2", async () => {
    const muc = taoMuc();
    await sender.sendReplyInParts(muc, "@Amon Kemet cảm ơn bạn nhé", [], TARGET);

    assert.equal(daGui[0]!.msg, "@Amon Kemet cảm ơn bạn nhé");
    assert.deepEqual(daGui[0]!.mentions, [{ pos: 0, uid: "u-1", len: "@Amon Kemet".length }]);
  });

  it("model tự viết LẶP '@Tên @Tên @Tên' ở đầu (đúng ca đã đo thật trên VPS) -> vẫn chỉ còn 1 tag", async () => {
    const muc = taoMuc();
    await sender.sendReplyInParts(muc, "@Amon Kemet @Amon Kemet @Amon Kemet Dạ anh ơi,", [], TARGET);

    assert.equal(daGui[0]!.msg, "@Amon Kemet Dạ anh ơi,");
    assert.deepEqual(daGui[0]!.mentions, [{ pos: 0, uid: "u-1", len: "@Amon Kemet".length }]);
  });

  it("xén tag lặp KHÔNG làm lệch style của phần chữ sau đó", async () => {
    const muc = taoMuc();
    // "cảm ơn" nằm NGAY SAU 2 tag model tự viết ("@Amon Kemet @Amon Kemet " dài 24 ký tự)
    const tienToModel = "@Amon Kemet @Amon Kemet ";
    const styles: Style[] = [{ start: tienToModel.length, len: 6, st: TextStyle.Bold }];
    await sender.sendReplyInParts(muc, `${tienToModel}cảm ơn bạn nhé`, styles, TARGET);

    const tienTo = "@Amon Kemet ".length;
    assert.deepEqual(daGui[0]!.styles, [{ start: tienTo, len: 6, st: TextStyle.Bold }]);
    assert.equal(daGui[0]!.msg.slice(tienTo, tienTo + 6), "cảm ơn", "style phải trỏ đúng lại đúng chữ sau khi xén + chèn lại");
  });

  it("câu dài bị cắt nhiều đoạn -> CHỈ đoạn đầu có mentions, các đoạn sau không", async () => {
    const muc = taoMuc();
    const ket = await sender.sendReplyInParts(muc, textDai, [], TARGET);

    assert.ok(ket.sentParts >= 2, "text đủ dài để bị cắt nhiều đoạn");
    assert.ok(daGui[0]!.mentions && daGui[0]!.mentions.length === 1, "đoạn đầu phải có mention");
    assert.ok(daGui[0]!.msg.startsWith("@Amon Kemet "), "đoạn đầu phải bắt đầu bằng tag");
    for (let i = 1; i < daGui.length; i++) {
      assert.equal(daGui[i]!.mentions, undefined, `đoạn thứ ${i + 1} không được có mention`);
      assert.ok(!daGui[i]!.msg.startsWith("@Amon Kemet"), `đoạn thứ ${i + 1} không được có tag`);
    }
  });
});
