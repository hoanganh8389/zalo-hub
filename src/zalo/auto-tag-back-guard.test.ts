import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * Chốt chặn vòng lặp tag-lại giữa 2 bot - xem docstring `auto-tag-back-guard.ts`.
 * `getTuning` chạm SQLite nên phải `setupTestEnv()` trước rồi mới import động.
 */

let dataDir: string;
let guard: typeof import("./auto-tag-back-guard.js");

before(async () => {
  dataDir = setupTestEnv({ AUTO_TAG_BACK_COOLDOWN_SECONDS: "30" });
  guard = await import("./auto-tag-back-guard.js");
});

beforeEach(() => {
  guard._resetAutoTagBackGuard();
});

const msg = (over: Partial<ParsedMessage>): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "t-1",
    threadType: ThreadType.Group,
    isGroup: true,
    senderId: "u-1",
    senderName: "Amon",
    text: "",
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
    ...over,
  }) as ParsedMessage;

describe("nguoiCanTagLai", () => {
  it("không ai tag bot -> undefined", () => {
    assert.equal(guard.nguoiCanTagLai([msg({ mentionsMe: false })]), undefined);
  });

  it("tag bot nhưng ở DM (không phải nhóm) -> undefined, Zalo không có mention DM thật", () => {
    assert.equal(guard.nguoiCanTagLai([msg({ isGroup: false, mentionsMe: true })]), undefined);
  });

  it("1 tin tag bot trong nhóm -> trả đúng người gửi", () => {
    const ra = guard.nguoiCanTagLai([msg({ mentionsMe: true, senderId: "u-9", senderName: "Teddy" })]);
    assert.deepEqual(ra, { uid: "u-9", name: "Teddy" });
  });

  it("nhiều tin, nhiều người tag -> lấy người tag ở tin GẦN NHẤT (tin chen tới sau)", () => {
    const ra = guard.nguoiCanTagLai([
      msg({ mentionsMe: true, senderId: "u-1", senderName: "Amon" }),
      msg({ mentionsMe: false, senderId: "u-2", senderName: "Không tag" }),
      msg({ mentionsMe: true, senderId: "u-3", senderName: "Teddy" }),
    ]);
    assert.deepEqual(ra, { uid: "u-3", name: "Teddy" });
  });
});

describe("coTuTagLaiDuoc - chặn vòng lặp tag-lại", () => {
  const KEY = { accountId: "acc-1", threadId: "t-1", targetUid: "u-9" };

  it("lần đầu tag lại 1 người -> luôn được phép", () => {
    assert.equal(guard.coTuTagLaiDuoc(KEY, 1_000), true);
  });

  it("tag lại lần 2 cho CÙNG người trong cửa sổ chờ -> bị chặn (chặn vòng lặp 2 bot đá qua đá lại)", () => {
    guard.coTuTagLaiDuoc(KEY, 1_000);
    assert.equal(guard.coTuTagLaiDuoc(KEY, 1_000 + 10_000), false, "mới 10s trong khi cửa sổ là 30s");
  });

  it("qua khỏi cửa sổ chờ -> lại được phép tag tiếp", () => {
    guard.coTuTagLaiDuoc(KEY, 1_000);
    assert.equal(guard.coTuTagLaiDuoc(KEY, 1_000 + 30_001), true);
  });

  it("khác targetUid, cùng thread -> ĐỘC LẬP, không bị chặn theo người kia", () => {
    guard.coTuTagLaiDuoc(KEY, 1_000);
    assert.equal(guard.coTuTagLaiDuoc({ ...KEY, targetUid: "u-khac" }, 1_000 + 1), true);
  });

  it("khác threadId, cùng targetUid -> ĐỘC LẬP, không bị chặn theo nhóm kia", () => {
    guard.coTuTagLaiDuoc(KEY, 1_000);
    assert.equal(guard.coTuTagLaiDuoc({ ...KEY, threadId: "t-khac" }, 1_000 + 1), true);
  });
});

after(async () => {
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});
