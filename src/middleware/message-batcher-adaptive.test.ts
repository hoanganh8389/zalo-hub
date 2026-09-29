import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

/** PHASE-0.81 S81-X4 / DL-19 (R-BC-5) - debounce thích ứng: trượt theo tin mới nhưng có trần tính từ tin đầu cụm. */
let dataDir: string;
let batcher: typeof import("./message-batcher.js");

before(async () => {
  dataDir = setupTestEnv();
  batcher = await import("./message-batcher.js");
});
after(async () => {
  batcher.clearPendingBatches();
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const tin = (i: number): ParsedMessage => ({
  accountId: "acc-dl19", threadId: "t-dl19", threadType: ThreadType.User, isGroup: false, senderId: "u", senderName: "Lan",
  text: `tin ${i}`, images: [], msgId: `m${i}`, cliMsgId: `c${i}`, isSelf: false, mentionsMe: false, rawData: {},
});

describe("thoiGianCho (DL-19)", () => {
  it("trượt debounce nhưng không quá firstAt + maxWait; 0 = không trần", () => {
    assert.equal(batcher.thoiGianCho(0, 0, 1200, 4000), 1200);
    assert.equal(batcher.thoiGianCho(3500, 0, 1200, 4000), 500, "còn 500 ms tới trần");
    assert.equal(batcher.thoiGianCho(4200, 0, 1200, 4000), 0, "quá trần ⇒ chốt ngay");
    assert.equal(batcher.thoiGianCho(9000, 0, 1200, 0), 1200, "0 = hành vi cũ");
  });

  it("khách nhắn liên tục mỗi 40 ms: debounce 60 ms, trần 150 ms ⇒ một lượt chốt ≈ 150 ms sau tin đầu, không đợi khách ngừng", async () => {
    const lots: { at: number; n: number }[] = [];
    const t0 = Date.now();
    const handler = async (b: ParsedMessage[]) => {
      lots.push({ at: Date.now() - t0, n: b.length });
    };
    for (let i = 0; i < 8; i++) {
      batcher.enqueueMessage("acc-dl19:t-dl19", tin(i), handler, 60, 150);
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(lots.length >= 2, `phải chốt trước khi khách ngừng (lots=${JSON.stringify(lots)})`);
    assert.ok(lots[0]!.at < 260, `lượt đầu chốt lúc ${lots[0]!.at} ms`);
    assert.equal(lots.reduce((s, l) => s + l.n, 0), 8, "không mất tin nào");
  });
});
