import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * `sendReplyInParts` phải rút đúng `msgId` từ response THẬT của
 * `api.sendMessage` - đây là nửa dữ liệu (nửa kia, `cliMsgId`, chỉ tới qua
 * tiếng vọng self-echo, xem `self-echo-registry.test.ts`) để tool
 * `undo_message` sau này gọi được `api.undo()`.
 *
 * Response ở đây cố ý CHỈ có `msgId` (không có `cliMsgId`) - đúng hình dạng
 * THẬT đã đo trên VPS 2026-09-14 (`{"msgId":"..."}`), không phải suy đoán.
 */

let dataDir: string;
let mod: typeof import("./send-reply-in-parts.js");

before(async () => {
  dataDir = setupTestEnv({ ZALO_MAX_MESSAGE_CHARS: "500", ZALO_MAX_MESSAGE_PARTS: "3" });
  mod = await import("./send-reply-in-parts.js");
});

/** Đủ dài để chắc chắn bị cắt tới đúng trần 3 đoạn (ZALO_MAX_MESSAGE_PARTS=3 ở trên) */
const textDai = Array.from({ length: 6 }, (_, i) => `Đoạn nội dung số ${i + 1}. `.repeat(20)).join("\n\n");

after(async () => {
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function fakeApi(responses: Array<{ msgId?: string | number } | null>): API {
  let i = 0;
  return {
    sendMessage: async () => {
      const r = responses[Math.min(i, responses.length - 1)];
      i++;
      return r ? { message: { msgId: r.msgId }, attachment: [] } : { message: null, attachment: [] };
    },
  } as unknown as API;
}

const target = (api: API) => ({ api, threadKey: "acc:t1", threadId: "t1", threadType: ThreadType.User });

describe("sendReplyInParts - thu msgId thật để undo_message dùng sau", () => {
  it("gửi 1 đoạn, response có msgId -> sentMsgIds có đúng 1 phần tử", async () => {
    const api = fakeApi([{ msgId: 111 }]);
    const ra = await mod.sendReplyInParts(target(api), "chào bạn");
    assert.equal(ra.sentParts, 1);
    assert.deepEqual(ra.sentMsgIds, ["111"]);
  });

  it("response message null (vd lỗi âm thầm) -> sentMsgIds rỗng, không ném", async () => {
    const api = fakeApi([null]);
    const ra = await mod.sendReplyInParts(target(api), "chào bạn");
    assert.equal(ra.sentParts, 1);
    assert.deepEqual(ra.sentMsgIds, []);
  });

  it("response message thiếu hẳn msgId -> không đoán bừa, sentMsgIds rỗng", async () => {
    const api = fakeApi([{}]);
    const ra = await mod.sendReplyInParts(target(api), "chào bạn");
    assert.equal(ra.sentParts, 1);
    assert.deepEqual(ra.sentMsgIds, []);
  });

  it("câu dài bị cắt nhiều đoạn -> sentMsgIds có đủ msgId từng đoạn, ĐÚNG THỨ TỰ", async () => {
    const api = fakeApi([{ msgId: 1 }, { msgId: 2 }, { msgId: 3 }]);
    const ra = await mod.sendReplyInParts(target(api), textDai);
    assert.equal(ra.sentParts, 3, "text đủ dài để chạm đúng trần ZALO_MAX_MESSAGE_PARTS=3");
    assert.deepEqual(ra.sentMsgIds, ["1", "2", "3"]);
  });

  it("scheduler dùng hàm riêng để không cắt báo cáo dài, chat thường vẫn bị trần mặc định", async () => {
    // Môi trường test khóa chat thường ở 3 đoạn. Báo cáo scheduler này cần 4
    // đoạn tự nhiên; nếu vẫn dùng đường chat, splitLongMessage sẽ gắn ghi chú
    // và bỏ phần cuối. API scheduler riêng không cho caller bất kỳ tự đặt trần.
    const textBonDoan = Array.from({ length: 4 }, (_, i) => `Mục báo cáo ${i + 1}. `.repeat(20)).join("\n\n");
    const api = fakeApi([{ msgId: 1 }, { msgId: 2 }, { msgId: 3 }, { msgId: 4 }]);

    const ra = await mod.sendScheduledReplyInParts(target(api), textBonDoan);

    assert.equal(ra.sentParts, 4, "scheduler phải dùng đủ 4 đoạn, không bị trần chat thường ép xuống 3");
    assert.ok(!ra.deliveredText.includes("Phần sau còn dài"), "không được cắt bỏ phần cuối báo cáo");
    assert.deepEqual(ra.sentMsgIds, ["1", "2", "3", "4"]);
  });

  it("đoạn giữa gửi hỏng -> sentMsgIds chỉ chứa msgId của các đoạn ĐÃ gửi trước đó", async () => {
    const api: API = {
      sendMessage: (() => {
        let call = 0;
        return async () => {
          call++;
          if (call === 1) return { message: { msgId: 1 }, attachment: [] };
          throw Object.assign(new Error("server từ chối"), { code: 118 });
        };
      })(),
    } as unknown as API;
    const ra = await mod.sendReplyInParts(target(api), textDai);
    assert.ok(ra.error, "phải báo lỗi vì đoạn giữa gửi hỏng");
    assert.deepEqual(ra.sentMsgIds, ["1"]);
  });
});
