import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";

/**
 * `send_sticker` gửi qua `enqueueSend` (rate-limiter.ts), module đó chạm DB
 * qua `getTuning` - phải `setupTestEnv()` rồi import động, đúng bẫy đã ghi ở
 * CLAUDE.md.
 */

let dataDir: string;
let tool: typeof import("./send-sticker-tool.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ SEND_DELAY_MIN_MS: "0", SEND_DELAY_MAX_MS: "0" });
  tool = await import("./send-sticker-tool.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const message = (): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "t1",
    threadType: ThreadType.User,
    isGroup: false,
    senderId: "u1",
    senderName: "Hải",
    text: "gửi sticker haha",
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  }) as ParsedMessage;

const account = { id: "acc-1" } as AccountConfig;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (t: unknown, input: unknown): Promise<unknown> => (t as any).execute(input, {});

describe("send_sticker", () => {
  it("tìm thấy sticker -> gửi ĐÚNG id/cateId/type từ kết quả tìm, trả chuỗi thành công", async () => {
    const goiSend: unknown[] = [];
    const api = {
      searchSticker: async (tuKhoa: string) => {
        assert.equal(tuKhoa, "haha");
        return [{ sticker_id: 999, cate_id: 5, type: 2 }];
      },
      sendSticker: async (sticker: unknown) => {
        goiSend.push(sticker);
        return { msgId: 1 };
      },
    } as unknown as API;

    const ghiNhan: string[] = [];
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account, message: message(), ghiNhanDaGui: (s: string) => ghiNhan.push(s) } as any;
    const ra = ketQuaThanhCong(await chay(tool.createSendStickerTool(ctx), { tuKhoa: "haha" }));

    assert.match(ra, /haha/);
    assert.deepEqual(goiSend, [{ id: 999, cateId: 5, type: 2 }]);
    assert.deepEqual(ghiNhan, ["[đã gửi nhãn dán: haha]"]);
  });

  it("không tìm thấy sticker nào -> ketQuaLoi, KHÔNG gọi sendSticker", async () => {
    let goiSend = 0;
    const api = {
      searchSticker: async () => [],
      sendSticker: async () => (goiSend++, { msgId: 1 }),
    } as unknown as API;

    const ctx = { port: { surface: "zalo_personal", zalo: api }, account, message: message() } as any;
    const ra = await chay(tool.createSendStickerTool(ctx), { tuKhoa: "từ khóa lạ hoắc" });

    assert.match(loiCuaTool(ra), /Không tìm thấy/);
    assert.equal(goiSend, 0);
  });

  it("api.searchSticker ném lỗi -> ketQuaLoi có lý do thật", async () => {
    const api = {
      searchSticker: async () => {
        throw new Error("Zalo từ chối");
      },
    } as unknown as API;

    const ctx = { port: { surface: "zalo_personal", zalo: api }, account, message: message() } as any;
    const ra = await chay(tool.createSendStickerTool(ctx), { tuKhoa: "buồn" });

    assert.match(loiCuaTool(ra), /Tìm sticker thất bại/);
    assert.match(loiCuaTool(ra), /Zalo từ chối/);
  });

  it("api.sendSticker ném lỗi -> ketQuaLoi có lý do thật, không ghiNhanDaGui", async () => {
    const api = {
      searchSticker: async () => [{ sticker_id: 1, cate_id: 1, type: 1 }],
      sendSticker: async () => {
        throw new Error("rate limit");
      },
    } as unknown as API;

    const ghiNhan: string[] = [];
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account, message: message(), ghiNhanDaGui: (s: string) => ghiNhan.push(s) } as any;
    const ra = await chay(tool.createSendStickerTool(ctx), { tuKhoa: "vui" });

    assert.match(loiCuaTool(ra), /Gửi sticker thất bại/);
    assert.match(loiCuaTool(ra), /rate limit/);
    assert.deepEqual(ghiNhan, []);
  });
});
