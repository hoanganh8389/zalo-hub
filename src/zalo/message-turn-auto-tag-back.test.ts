import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { ThreadType, type API, type Mention } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * End-to-end: `processBatch` tự tag lại người vừa @tag bot trong nhóm, và
 * chặn tag-lại lần 2 cho CÙNG người trong cửa sổ chờ - xem
 * `auto-tag-back-guard.ts`. Đây là bài toán thật: 2 bot trong cùng nhóm cùng
 * có logic "được tag thì tag lại" có thể đẩy nhau vào vòng lặp vô hạn.
 */

let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accountStore: typeof import("../config/account-store.js");
let database: typeof import("../conversation/database.js");
let guard: typeof import("./auto-tag-back-guard.js");

const ACC = "acc-auto-tag-back";
const THREAD = "t-auto-tag-back";

before(async () => {
  dataDir = setupTestEnv({ AUTO_TAG_BACK_COOLDOWN_SECONDS: "30" });
  processor = await import("./message-turn-processor.js");
  accountStore = await import("../config/account-store.js");
  database = await import("../conversation/database.js");
  guard = await import("./auto-tag-back-guard.js");
  await accountStore.createAccount({ id: ACC, label: "Test" });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

let daGui: { msg: string; mentions?: Mention[] }[] = [];
beforeEach(async () => {
  daGui = [];
  guard._resetAutoTagBackGuard();
  await database.getDb().run("DELETE FROM messages WHERE thread_id = ?", [THREAD]);
});

const config: AccountConfig = {
  id: ACC,
  label: "Test",
  enabled: true,
  agentId: "khong-co-agent-nay",
  allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true,
  respondToGroups: true,
  groupPassiveListen: true,
  autoReactEnabled: false,
  autoReactIcon: "heart",
  typingIndicatorEnabled: false,
  disabledTools: [],
  ownerUserId: "",
  autoKickFloodEnabled: false,
  tenantId: 0,
  mode: "auto",
  officeHours: null,
  pauseOnManualReply: false,
  aiEnabled: true,
  status: "connected",
  zaloUid: "",
  draining: false,
};

const api = {
  getOwnId: () => "self-1",
  sendMessage: async (payload: { msg: string; mentions?: Mention[] }) => {
    daGui.push({ msg: payload.msg, mentions: payload.mentions });
    return { message: { msgId: daGui.length }, attachment: [] };
  },
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;

const tinNhomCoTag = (over: Partial<ParsedMessage> = {}): ParsedMessage =>
  ({
    accountId: ACC,
    threadId: THREAD,
    threadType: ThreadType.Group,
    isGroup: true,
    senderId: "bot-khac",
    senderName: "Bot Khác",
    text: "@Trợ Lý Số cho hỏi cái này",
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: true,
    rawData: {},
    ...over,
  }) as ParsedMessage;

/** Model chốt luôn bằng text, không gọi tool nào - không liên quan tới hành vi đang test */
function modelTraLoiThang(text: string) {
  return new MockLanguageModelV4({
    doStream: async () =>
      thanhKetQuaStream({
        content: [{ type: "text" as const, text }],
        finishReason: "stop" as const,
        usage: {
          inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 10, text: 10, reasoning: 0 },
        },
        warnings: [],
      } as unknown as KetQuaGenerate),
  });
}

describe("processBatch - tự tag lại người vừa @tag bot (auto-tag-back-guard)", () => {
  it("được @tag trong nhóm -> câu trả lời tự chèn @tag lại đúng người đó", async () => {
    await processor.processBatch(config, api, [tinNhomCoTag()], {
      resolveModel: () => modelTraLoiThang("Đây là câu trả lời của mình"),
    });

    assert.equal(daGui.length, 1);
    assert.ok(daGui[0]!.msg.startsWith("@Bot Khác "), `phải tự tag lại người vừa tag mình, nhận: ${daGui[0]!.msg}`);
    assert.deepEqual(daGui[0]!.mentions, [{ pos: 0, uid: "bot-khac", len: "@Bot Khác".length }]);
  });

  it("tin KHÔNG @tag bot -> không tự chèn mention nào (hành vi cũ)", async () => {
    await processor.processBatch(config, api, [tinNhomCoTag({ mentionsMe: false })], {
      resolveModel: () => modelTraLoiThang("Trả lời bình thường"),
    });

    assert.equal(daGui[0]!.mentions, undefined);
    assert.equal(daGui[0]!.msg, "Trả lời bình thường");
  });

  it("CÙNG một người tag liên tiếp 2 lượt trong cửa sổ chờ -> lượt 2 KHÔNG tag lại (chặn vòng lặp)", async () => {
    await processor.processBatch(config, api, [tinNhomCoTag()], {
      resolveModel: () => modelTraLoiThang("Trả lời lượt 1"),
    });
    await processor.processBatch(config, api, [tinNhomCoTag({ msgId: "m2", cliMsgId: "c2" })], {
      resolveModel: () => modelTraLoiThang("Trả lời lượt 2"),
    });

    assert.equal(daGui.length, 2);
    assert.ok(daGui[0]!.msg.startsWith("@Bot Khác "), "lượt 1 phải tag lại");
    assert.equal(daGui[1]!.mentions, undefined, "lượt 2 (cùng người, còn trong cửa sổ chờ) KHÔNG được tag lại nữa");
    assert.equal(daGui[1]!.msg, "Trả lời lượt 2", "vẫn trả lời bình thường, chỉ là không kèm tag");
  });

  it("2 người KHÁC NHAU cùng tag trong 2 lượt liên tiếp -> cả hai đều được tag lại (độc lập theo từng người)", async () => {
    await processor.processBatch(config, api, [tinNhomCoTag()], {
      resolveModel: () => modelTraLoiThang("Trả lời Bot Khác"),
    });
    await processor.processBatch(
      config,
      api,
      [tinNhomCoTag({ msgId: "m2", cliMsgId: "c2", senderId: "nguoi-that", senderName: "Nguyễn Văn A" })],
      { resolveModel: () => modelTraLoiThang("Trả lời Nguyễn Văn A") },
    );

    assert.ok(daGui[0]!.msg.startsWith("@Bot Khác "));
    assert.ok(daGui[1]!.msg.startsWith("@Nguyễn Văn A "), "người khác thì không bị cửa sổ chờ của Bot Khác chặn");
  });
});
