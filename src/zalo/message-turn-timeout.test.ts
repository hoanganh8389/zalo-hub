import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";

let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accountStore: typeof import("../config/account-store.js");
let database: typeof import("../conversation/database.js");
let batcher: typeof import("../middleware/message-batcher.js");

const ACC = "acc-turn-timeout";
const THREAD = "t-turn-timeout";
let sent: string[] = [];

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
  sendMessage: async (payload: { msg: string }) => {
    sent.push(payload.msg);
    return { msgId: `m-${sent.length}` };
  },
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;

const tinNhan = (): ParsedMessage => ({
  accountId: ACC,
  threadId: THREAD,
  threadType: ThreadType.User,
  isGroup: false,
  senderId: "user-1",
  senderName: "Hải",
  text: "xin chào",
  images: [],
  msgId: "m1",
  cliMsgId: "c1",
  isSelf: false,
  mentionsMe: false,
  rawData: {},
});

before(async () => {
  dataDir = setupTestEnv();
  processor = await import("./message-turn-processor.js");
  accountStore = await import("../config/account-store.js");
  database = await import("../conversation/database.js");
  batcher = await import("../middleware/message-batcher.js");
  await accountStore.createAccount({ id: ACC, label: "Test" });
});

after(async () => {
  batcher.clearPendingBatches();
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  sent = [];
  await database.getDb().run("DELETE FROM messages WHERE thread_id = ?", [THREAD]);
  await database.getDb().run("DELETE FROM agent_steps WHERE turn_id IN (SELECT id FROM agent_turns WHERE thread_id = ?)", [THREAD]);
  await database.getDb().run("DELETE FROM agent_turns WHERE thread_id = ?", [THREAD]);
});

describe("processBatch - timeout lượt agent", () => {
  it("không để lượt agent treo vô hạn, chốt lượt lỗi và giải phóng hàm gọi", async () => {
    let abortSignal: AbortSignal | undefined;
    const neverFinish = ({ abortSignal: signal }: { abortSignal?: AbortSignal }) => {
      abortSignal = signal;
      return new Promise<never>(() => {});
    };

    await processor.processBatch(config, api, [tinNhan()], {
      runAgentTurn: neverFinish,
      timeoutMs: 20,
    });

    assert.equal(abortSignal?.aborted, true, "model phải nhận abort sau khi toàn lượt timeout");
    assert.ok(sent.length >= 1, "phải báo lỗi kỹ thuật thay vì im lặng");
    const turn = await database
      .getDb()
      .get<{ input_tokens: number; output_tokens: number; total_tokens: number; steps: number }>(
        "SELECT input_tokens, output_tokens, total_tokens, steps FROM agent_turns WHERE thread_id = ? ORDER BY id DESC LIMIT 1",
        [THREAD],
      );
    assert.ok(turn);
    assert.equal(turn.input_tokens, 0);
    assert.equal(turn.output_tokens, 0);
    assert.equal(turn.total_tokens, 0);
    assert.equal(turn.steps, 0);
    const history = await database
      .getDb()
      .all<{ role: string; content: string }>("SELECT role, content FROM messages WHERE thread_id = ? ORDER BY id", [THREAD]);
    assert.equal(history.length, 1, "tin người dùng phải được ghi dù lượt agent timeout");
    assert.equal(history[0]?.role, "user");

    let nextTurnRan = false;
    await processor.processBatch(config, api, [tinNhan()], {
      runAgentTurn: async () => {
        nextTurnRan = true;
        return {
          text: "ok",
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1 },
        } as Awaited<ReturnType<typeof runAgentTurnFn>>;
      },
      timeoutMs: 20,
    });
    assert.equal(nextTurnRan, true, "lượt kế tiếp phải chạy được sau lượt timeout");
  });

  it("giải phóng runOnThreadChain để lượt kế tiếp cùng thread chạy được", async () => {
    const threadKey = `${ACC}:${THREAD}`;
    const neverFinish = () => new Promise<never>(() => {});

    await batcher.runOnThreadChain(threadKey, () =>
      processor.processBatch(config, api, [tinNhan()], {
        runAgentTurn: neverFinish,
        timeoutMs: 20,
      }),
    );

    let nextTurnRan = false;
    await batcher.runOnThreadChain(threadKey, async () => {
      nextTurnRan = true;
    });
    assert.equal(nextTurnRan, true, "chain phải nhận lượt kế tiếp sau timeout");
  });

  it("không bị giữ lại nếu cả đường gửi thông báo lỗi cũng treo", async () => {
    const hangingApi = {
      ...api,
      sendMessage: async () => new Promise<never>(() => {}),
    } as unknown as API;
    const neverFinish = () => new Promise<never>(() => {});
    const startedAt = Date.now();

    await processor.processBatch(config, hangingApi, [tinNhan()], {
      runAgentTurn: neverFinish,
      timeoutMs: 20,
    });

    assert.ok(Date.now() - startedAt < 500, "đường gửi lỗi treo không được giữ khóa lượt");
  });
});
