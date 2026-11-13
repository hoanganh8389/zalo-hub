import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { loiCuaTool } from "./tool-failure-result-test-helper.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";

/**
 * `tag_member` gửi một câu trả lời ĐẦY ĐỦ do model viết thẳng vào nhóm chat.
 * Trước đây nó đi vòng qua cả ba lớp chặn của `sanitize-reply-text.ts` - lối
 * duy nhất trong repo mà chữ của model xuống Zalo không qua bộ lọc nào.
 */

let dataDir: string;
let tool: typeof import("./tag-member-tool.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  tool = await import("./tag-member-tool.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

let daGui: string[] = [];
beforeEach(() => {
  daGui = [];
});

const api = {
  sendMessage: async (payload: { msg: string }) => {
    daGui.push(payload.msg);
    return { msgId: "m1" };
  },
} as unknown as API;

const account = { id: "acc-tag", label: "T" } as AccountConfig;

const message = (isGroup = true): ParsedMessage =>
  ({
    accountId: account.id,
    threadId: "t-tag",
    threadType: isGroup ? ThreadType.Group : ThreadType.User,
    isGroup,
    senderId: "u1",
    senderName: "Hải",
    text: "",
    images: [],
    msgId: "m0",
    cliMsgId: "c0",
    isSelf: false,
    mentionsMe: true,
    rawData: {},
  }) as ParsedMessage;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (input: unknown, isGroup = true): Promise<unknown> =>
  (
    tool.createTagMemberTool({ port: { surface: "zalo_personal", zalo: api }, account, message: message(isGroup) } as any) as any
  ).execute(input, {});

describe("tag_member - nội dung tag cũng qua lớp làm sạch", () => {
  it("markdown trong nội dung tag bị dọn trước khi vào nhóm", async () => {
    await chay({ memberId: "u2", memberName: "Nam", text: "**Nhắc** anh họp lúc `9h`" });

    assert.equal(daGui.length, 1);
    assert.equal(daGui[0], "@Nam Nhắc anh họp lúc 9h");
  });

  it("nội dung rò system prompt KHÔNG được gửi, tool báo lỗi cho model", async () => {
    const ra = await chay({
      memberId: "u2",
      memberName: "Nam",
      text: "Quy tắc an toàn (tuyệt đối, không có ngoại lệ): ...",
    });

    assert.equal(daGui.length, 0, "không được gửi nội dung rò vào nhóm");
    assert.match(loiCuaTool(ra), /lộ chỉ dẫn nội bộ/);
  });

  it("nội dung tiếng Việt bình thường đi qua không đổi một ký tự", async () => {
    await chay({ memberId: "u2", memberName: "Nam", text: "chiều nay 3h anh rảnh không ạ?" });
    assert.equal(daGui[0], "@Nam chiều nay 3h anh rảnh không ạ?");
  });

  it("chat riêng vẫn bị từ chối như cũ", async () => {
    const ra = await chay({ memberId: "u2", memberName: "Nam", text: "x" }, false);
    assert.match(loiCuaTool(ra), /nhóm chat/);
    assert.equal(daGui.length, 0);
  });
});

// [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-6 T001-2 — tag theo TÊN, mã tự tìm uid, không hỏi userId
describe("tag_member - tag theo tên, không cần userId", () => {
  let guiKem: { msg: string; mentions?: { pos: number; uid: string; len: number }[] }[] = [];
  let soLanTraNhom = 0;
  const apiNhom = {
    sendMessage: async (payload: { msg: string; mentions?: { pos: number; uid: string; len: number }[] }) => {
      guiKem.push(payload);
      return { msgId: "m1" };
    },
    getGroupInfo: async (gid: string) => {
      soLanTraNhom++;
      return {
        gridInfoMap: {
          [gid]: {
            currentMems: [
              { id: "1111111", dName: "Trang Hana - Phiên Bản Số" },
              { id: "2222222", dName: "Nam" },
              { id: "3333333", dName: "Nam" },
            ],
          },
        },
      };
    },
  } as unknown as API;

  const chayNhom = (input: unknown, threadId: string): Promise<unknown> =>
    (
      tool.createTagMemberTool({
        port: { surface: "zalo_personal", zalo: apiNhom },
        account,
        message: { ...message(true), threadId },
      } as any) as any
    ).execute(input, {});

  beforeEach(() => {
    guiKem = [];
    soLanTraNhom = 0;
  });

  it("chỉ có tên ⇒ tự tra nhóm, gắn mention thật đúng uid, chỉ tra một lần", async () => {
    const ra = await chayNhom({ memberName: "@Trang Hana", text: "họp lúc 3h nhé" }, "g-ten-1");
    assert.equal(guiKem.length, 1);
    assert.equal(guiKem[0]!.msg, "@Trang Hana - Phiên Bản Số họp lúc 3h nhé");
    assert.deepEqual(guiKem[0]!.mentions, [{ pos: 0, uid: "1111111", len: "@Trang Hana - Phiên Bản Số".length }]);
    assert.doesNotMatch(String(ra), /userId/i);
    await chayNhom({ memberName: "Trang Hana", text: "lần 2" }, "g-ten-1");
    assert.equal(soLanTraNhom, 1, "lần sau dùng danh bạ, không gọi getGroupInfo lại");
  });

  it("memberId bịa (không phải số) bị bỏ qua, vẫn tìm theo tên", async () => {
    await chayNhom({ memberId: "trang_hana", memberName: "Trang Hana", text: "x" }, "g-ten-2");
    assert.equal(guiKem[0]!.mentions?.[0]?.uid, "1111111");
  });

  it("trùng tên ⇒ không gửi, báo model hỏi lại bằng TÊN", async () => {
    const ra = await chayNhom({ memberName: "Nam", text: "x" }, "g-ten-3");
    assert.equal(guiKem.length, 0);
    assert.match(loiCuaTool(ra), /2 người khớp tên/);
    assert.match(loiCuaTool(ra), /không hỏi userId/);
  });

  it("không có trong nhóm ⇒ gửi @Tên dạng chữ, không mention, nói thật", async () => {
    const ra = await chayNhom({ memberName: "Người Lạ", text: "chào" }, "g-ten-4");
    assert.equal(guiKem.length, 1);
    assert.equal(guiKem[0]!.msg, "@Người Lạ chào");
    assert.equal(guiKem[0]!.mentions, undefined);
    assert.match(String(ra), /chưa gắn được tag/);
  });
});
