import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { loiCuaTool } from "./tool-failure-result-test-helper.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";

/**
 * Chỉ đo phần MỚI THÊM (chặn lưu chuỗi trông như OTP) - `save-memory-tool.ts`
 * chạm DB qua `saveMemoryFact` nên phải theo đúng bẫy `setupTestEnv()` TRƯỚC
 * import động, không thì mở nhầm `data/zalo-agent.db` thật.
 */

let dataDir: string;
let saveMemoryTool: typeof import("./save-memory-tool.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  saveMemoryTool = await import("./save-memory-tool.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const account: AccountConfig = { id: "acc-1", ownerUserId: "" } as AccountConfig;
const message: ParsedMessage = {
  accountId: "acc-1",
  threadId: "dm-1",
  threadType: ThreadType.User,
  isGroup: false,
  senderId: "u-hai",
  senderName: "Hải",
  text: "",
  images: [],
  msgId: "m0",
  cliMsgId: "c0",
  isSelf: false,
  mentionsMe: false,
  rawData: {},
} as ParsedMessage;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (input: unknown): Promise<unknown> =>
  (saveMemoryTool.createSaveMemoryTool({ account, message } as any) as any).execute(input, {});

describe("save_memory - chặn OTP", () => {
  it("action=them, content trông như OTP: từ chối, KHÔNG lưu vào trí nhớ", async () => {
    const ra = await chay({ action: "them", content: "Mã OTP của em là 483920", about: "sender" });
    assert.match(loiCuaTool(ra), /OTP/i);
  });

  it("action=sua, content mới trông như OTP: cũng từ chối", async () => {
    // Ghi một fact bình thường trước để có gì đó mà "sửa"
    await chay({ action: "them", content: "Anh Hải thích cà phê đen", about: "sender" });
    const ra = await chay({
      action: "sua",
      doan_chu: "cà phê đen",
      content: "mã xác nhận 998877",
      about: "sender",
    });
    assert.match(loiCuaTool(ra), /OTP/i);
  });

  it("content bình thường không liên quan OTP: vẫn lưu được như cũ", async () => {
    const ra = await chay({ action: "them", content: "Chị Lan thích trà sữa trân châu", about: "sender" });
    assert.equal(typeof ra, "string");
    assert.match(ra as string, /Đã ghi nhớ/);
  });
});
