import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import { resolveBatchStickers, type StickerableMessage } from "./sticker-resolver.js";

/**
 * Module thuần (không DB, không env) - test thẳng, không cần setupTestEnv.
 */

function fakeApi(detail: unknown): API {
  return { getStickersDetail: async () => [detail] } as unknown as API;
}

function fakeMsg(id = 123): StickerableMessage {
  return { stickerRef: { id, cateId: 1, type: 1 }, text: "", images: [] };
}

describe("resolveBatchStickers", () => {
  it("có nhãn chữ đọc được -> gộp vào text, ảnh tĩnh vào images", async () => {
    const msg = fakeMsg();
    const api = fakeApi({ text: "Haha", stickerUrl: "https://sticker.zalo.me/haha.png" });
    await resolveBatchStickers(api, [msg]);
    assert.equal(msg.text, "[Nhãn dán: Haha]");
    assert.deepEqual(msg.images, [{ url: "https://sticker.zalo.me/haha.png" }]);
  });

  it("nhãn là mã nội bộ dạng [^10751.27703^] -> KHÔNG in ra, chỉ ghi '[Nhãn dán]'", async () => {
    // Đúng ca đo thật của 2anh-zalo-bot (13/9/2026): trường text đôi khi chỉ
    // là mã này chứ không phải chữ người đọc được.
    const msg = fakeMsg();
    const api = fakeApi({ text: "[^10751.27703^]", stickerUrl: "https://sticker.zalo.me/x.png" });
    await resolveBatchStickers(api, [msg]);
    assert.equal(msg.text, "[Nhãn dán]");
  });

  it("không có nhãn chữ (text rỗng/thiếu) -> vẫn báo rõ '[Nhãn dán]', không để trống", async () => {
    const msg = fakeMsg();
    const api = fakeApi({ stickerUrl: "https://sticker.zalo.me/x.png" });
    await resolveBatchStickers(api, [msg]);
    assert.equal(msg.text, "[Nhãn dán]");
  });

  it("thiếu stickerUrl -> KHÔNG đẩy gì vào images, nhưng vẫn có nhãn chữ", async () => {
    const msg = fakeMsg();
    const api = fakeApi({ text: "Ok" });
    await resolveBatchStickers(api, [msg]);
    assert.equal(msg.text, "[Nhãn dán: Ok]");
    assert.deepEqual(msg.images, []);
  });

  it("api.getStickersDetail ném lỗi -> báo chữ rõ ràng, không văng lỗi lên caller", async () => {
    const msg = fakeMsg();
    const api = { getStickersDetail: async () => { throw new Error("mạng lỗi"); } } as unknown as API;
    await assert.doesNotReject(resolveBatchStickers(api, [msg]));
    assert.equal(msg.text, "[Nhãn dán - không tra được chi tiết]");
  });

  it("tin KHÔNG có stickerRef -> bỏ qua hoàn toàn, không gọi API", async () => {
    let goi = 0;
    const api = { getStickersDetail: async () => (goi++, []) } as unknown as API;
    const msg: StickerableMessage = { text: "chào", images: [] };
    await resolveBatchStickers(api, [msg]);
    assert.equal(goi, 0);
    assert.equal(msg.text, "chào");
  });

  it("nhiều tin trong batch: lỗi ở 1 tin không làm hỏng tin còn lại", async () => {
    const ok = fakeMsg(1);
    const loi = fakeMsg(2);
    let lanGoi = 0;
    const api = {
      getStickersDetail: async () => {
        lanGoi++;
        if (lanGoi === 2) throw new Error("hỏng");
        return [{ text: "Vui", stickerUrl: "https://sticker.zalo.me/vui.png" }];
      },
    } as unknown as API;
    await resolveBatchStickers(api, [ok, loi]);
    assert.equal(ok.text, "[Nhãn dán: Vui]");
    assert.equal(loi.text, "[Nhãn dán - không tra được chi tiết]");
  });
});
