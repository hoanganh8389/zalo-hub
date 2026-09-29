import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * `appendMessage` (gọi sau khi gửi) chạm DB nên phải `setupTestEnv()` trước
 * rồi mới `await import()` động - đúng bẫy test đã ghi trong CLAUDE.md.
 */

let dataDir: string;
let alertModule: typeof import("./group-flood-alert.js");
let historyStore: typeof import("../conversation/history-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  alertModule = await import("./group-flood-alert.js");
  historyStore = await import("../conversation/history-store.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

type Sent = { msg: string; mentions?: { pos: number; uid: string; len: number }[]; threadId: string };

function fakeApi(sent: Sent[]): API {
  return {
    sendMessage: async (content: { msg: string; mentions?: Sent["mentions"] }, threadId: string) => {
      sent.push({ msg: content.msg, mentions: content.mentions, threadId });
      return { msgId: "m-1" };
    },
  } as unknown as API;
}

const ADMINS = {
  ownerId: "owner-1",
  adminIds: ["deputy-1"],
  names: { "owner-1": "Minh", "deputy-1": "Trịnh" },
};
const TARGET = { userId: "bot-rac-1", name: "Bot Rác" };

describe("guiCanhBaoDonDap", () => {
  it("tag ĐÚNG cả owner lẫn deputy, pos/len khớp từng đoạn @Tên, ghi vào history", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiCanhBaoDonDap(
      { api, accountId: "acc-1", threadId: "t-1", threadType: 1 as never },
      ADMINS,
      TARGET,
      5,
      20,
    );

    assert.equal(sent.length, 1);
    const { msg, mentions } = sent[0]!;
    assert.match(msg, /^@Minh @Trịnh /);
    assert.match(msg, /Bot Rác/);
    assert.match(msg, /bot-rac-1/);
    // Tính độ dài mong đợi TỪ chính chuỗi tên (không hardcode số - tiếng Việt có
    // dấu dễ đếm sai code unit UTF-16 nếu gõ tay).
    const mentionMinh = `@${ADMINS.names["owner-1"]}`;
    const mentionTrinh = `@${ADMINS.names["deputy-1"]}`;
    assert.deepEqual(mentions, [
      { pos: 0, uid: "owner-1", len: mentionMinh.length },
      { pos: mentionMinh.length + 1, uid: "deputy-1", len: mentionTrinh.length },
    ]);

    const history = await historyStore.getRecentMessages("acc-1", "t-1");
    assert.equal(history.length, 1);
    assert.equal(history[0]!.content, msg);
  });

  it("không lấy được admin nào (null) -> gửi tin trơn không mention, KHÔNG throw", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiCanhBaoDonDap(
      { api, accountId: "acc-1", threadId: "t-2", threadType: 1 as never },
      null,
      TARGET,
      5,
      20,
    );
    assert.equal(sent[0]!.mentions, undefined);
    assert.match(sent[0]!.msg, /Bot Rác/);
  });

  it("owner trùng 1 trong adminIds -> chỉ tag 1 lần (Set khử trùng)", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiCanhBaoDonDap(
      { api, accountId: "acc-1", threadId: "t-3", threadType: 1 as never },
      { ownerId: "owner-1", adminIds: ["owner-1"], names: { "owner-1": "Minh" } },
      TARGET,
      5,
      20,
    );
    assert.equal(sent[0]!.mentions!.length, 1);
  });
});

describe("guiCanhBaoSapKick", () => {
  it("nội dung nêu rõ số giây chờ, có tag admin", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiCanhBaoSapKick(
      { api, accountId: "acc-1", threadId: "t-4", threadType: 1 as never },
      ADMINS,
      TARGET,
      45,
    );
    assert.match(sent[0]!.msg, /45 giây/);
    assert.ok(sent[0]!.mentions!.length > 0);
  });
});

describe("guiKetQuaKick", () => {
  it("executed -> nội dung báo đã kick", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiKetQuaKick(
      { api, accountId: "acc-1", threadId: "t-5", threadType: 1 as never },
      TARGET,
      { kind: "executed" },
    );
    assert.match(sent[0]!.msg, /Đã đưa Bot Rác ra khỏi nhóm/);
    assert.equal(sent[0]!.mentions, undefined, "tin kết quả không cần tag ai");
  });

  it("vetoed -> nội dung nêu tên người đã can thiệp", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiKetQuaKick(
      { api, accountId: "acc-1", threadId: "t-6", threadType: 1 as never },
      TARGET,
      { kind: "vetoed", vetoByName: "Khương Trịnh" },
    );
    assert.match(sent[0]!.msg, /HUỶ/);
    assert.match(sent[0]!.msg, /Khương Trịnh/);
  });

  it("failed -> nội dung nêu lý do lỗi", async () => {
    const sent: Sent[] = [];
    const api = fakeApi(sent);
    await alertModule.guiKetQuaKick(
      { api, accountId: "acc-1", threadId: "t-7", threadType: 1 as never },
      TARGET,
      { kind: "failed", errorMessage: "thiếu quyền" },
    );
    assert.match(sent[0]!.msg, /Không kick được/);
    assert.match(sent[0]!.msg, /thiếu quyền/);
  });
});
