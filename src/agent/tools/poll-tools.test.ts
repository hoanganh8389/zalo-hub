import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import { createCreatePollTool, createLockPollTool } from "./poll-tools.js";

const account = (): AccountConfig => ({ id: "acc-1", ownerUserId: "" }) as AccountConfig;
const msg = (): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "nhom-1",
    threadType: ThreadType.Group,
    isGroup: true,
    senderId: "bat-ky-ai",
    senderName: "Ai đó",
    text: "",
    images: [],
    msgId: "m0",
    cliMsgId: "c0",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  }) as ParsedMessage;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (tool: unknown, input: unknown): Promise<unknown> => (tool as any).execute(input, {});
const ctxOf = (api: Partial<API>): any => ({ port: { surface: "zalo_personal", zalo: api as API }, account: account(), message: msg() });

describe("create_poll", () => {
  it("KHÔNG owner-gate: người không phải chủ vẫn tạo được (rủi ro thấp)", async () => {
    const ctx = ctxOf({
      createPoll: async () =>
        ({ poll_id: 42, question: "Ăn gì trưa nay?", options: [], creator: "", joined: false, closed: false, allow_multi_choices: false, allow_add_new_option: false, is_anonymous: false, poll_type: 0, created_time: 0, updated_time: 0, expired_time: 0, is_hide_vote_preview: false, num_vote: 0 } as never),
    });
    const ra = ketQuaThanhCong(
      await chay(createCreatePollTool(ctx), { groupId: "g1", question: "Ăn gì trưa nay?", options: ["Cơm", "Phở"] }),
    );
    assert.match(ra, /poll_id=42/);
  });

  it("bỏ trống groupId -> tự dùng threadId của nhóm đang chat", async () => {
    let gidNhanDuoc = "";
    const ctx = ctxOf({
      createPoll: async (_options, groupId) => {
        gidNhanDuoc = groupId;
        return { poll_id: 1, question: "Q?", options: [], creator: "", joined: false, closed: false, allow_multi_choices: false, allow_add_new_option: false, is_anonymous: false, poll_type: 0, created_time: 0, updated_time: 0, expired_time: 0, is_hide_vote_preview: false, num_vote: 0 } as never;
      },
    });
    await chay(createCreatePollTool(ctx), { question: "Q?", options: ["A", "B"] });
    assert.equal(gidNhanDuoc, "nhom-1", "phải rơi về threadId của tin đang xử lý, không phải chuỗi rỗng/undefined");
  });

  it("zca-js throw: bắt lại thành ketQuaLoi", async () => {
    const ctx = ctxOf({
      createPoll: async () => {
        throw new Error("nhóm đã tắt tính năng bình chọn");
      },
    });
    const ra = await chay(createCreatePollTool(ctx), { groupId: "g1", question: "Q?", options: ["A", "B"] });
    assert.match(loiCuaTool(ra), /nhóm đã tắt tính năng bình chọn/);
  });
});

describe("lock_poll", () => {
  it("thành công", async () => {
    const ctx = ctxOf({ lockPoll: async () => "" });
    const ra = ketQuaThanhCong(await chay(createLockPollTool(ctx), { pollId: 42 }));
    assert.match(ra, /42/);
  });

  it("throw: báo hỏng", async () => {
    const ctx = ctxOf({
      lockPoll: async () => {
        throw new Error("poll không tồn tại");
      },
    });
    const ra = await chay(createLockPollTool(ctx), { pollId: 999 });
    assert.match(loiCuaTool(ra), /poll không tồn tại/);
  });
});
