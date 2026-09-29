import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * `insertFloodKickAttempt`/`appendMessage` chạm DB nên `setupTestEnv()` trước
 * rồi mới `await import()` động. `vetoMs` tiêm được (tham số cuối, CHỈ để
 * test dùng - mẫu `pollIntervalMs` của `video-generation-client.ts`) để không
 * phải chờ thật `GROUP_FLOOD_KICK_VETO_SECONDS`.
 */

let dataDir: string;
let scheduler: typeof import("./group-flood-kick-scheduler.js");
let logStore: typeof import("../conversation/flood-kick-log-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  scheduler = await import("./group-flood-kick-scheduler.js");
  logStore = await import("../conversation/flood-kick-log-store.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  scheduler._resetPendingKicks();
});

const ACC = "acc-1";
const THREAD = "t-1";
const TARGET = "bot-rac-1";

type FakeApiCalls = {
  removed: { memberId: string; groupId: string }[];
  sent: string[];
  getGroupInfoCalls: number;
};

function fakeApi(
  calls: FakeApiCalls,
  opts: {
    removeResult?: { errorMembers: string[] } | (() => Promise<{ errorMembers: string[] }>);
    removeThrows?: Error;
    admins?: { creatorId: string; adminIds: string[] };
  } = {},
): API {
  return {
    getGroupInfo: async () => {
      calls.getGroupInfoCalls++;
      const a = opts.admins ?? { creatorId: "owner-1", adminIds: ["deputy-1"] };
      return { gridInfoMap: { [THREAD]: { creatorId: a.creatorId, adminIds: a.adminIds, currentMems: [] } } };
    },
    removeUserFromGroup: async (memberId: string, groupId: string) => {
      calls.removed.push({ memberId, groupId });
      if (opts.removeThrows) throw opts.removeThrows;
      if (typeof opts.removeResult === "function") return opts.removeResult();
      return opts.removeResult ?? { errorMembers: [] };
    },
    sendMessage: async (content: { msg: string }) => {
      calls.sent.push(content.msg);
      return { msgId: "m-1" };
    },
  } as unknown as API;
}

function baseCtx(api: API) {
  return {
    api,
    accountId: ACC,
    threadId: THREAD,
    threadType: 1 as never,
    targetUserId: TARGET,
    targetName: "Bot Rác",
    messageCount: 5,
    windowSeconds: 20,
  };
}

function fakeMsg(senderId: string, senderName: string): ParsedMessage {
  return {
    accountId: ACC,
    threadId: THREAD,
    threadType: 1 as never,
    isGroup: true,
    senderId,
    senderName,
    text: "gì đó",
    images: [],
    msgId: "m-x",
    cliMsgId: "c-x",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  };
}

describe("lenLichKick - hết giờ không bị huỷ", () => {
  it("gọi removeUserFromGroup đúng tham số, ghi audit executed, gửi tin báo kết quả", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls);
    await scheduler.lenLichKick(baseCtx(api), 5);

    assert.deepEqual(calls.removed, [{ memberId: TARGET, groupId: THREAD }]);
    assert.match(calls.sent[0]!, /Đã đưa Bot Rác ra khỏi nhóm/);

    const log = (await logStore.listRecentFloodKicks(ACC, 1))[0]!;
    assert.equal(log.executed, true);
    assert.equal(log.vetoed, false);
    assert.equal(log.targetUserId, TARGET);
  });

  it("Zalo trả errorMembers chứa target (từ chối âm thầm) -> KHÔNG throw, ghi audit lỗi, báo thất bại", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls, { removeResult: { errorMembers: [TARGET] } });
    await scheduler.lenLichKick(baseCtx(api), 5);

    assert.match(calls.sent[0]!, /Không kick được/);
    const log = (await logStore.listRecentFloodKicks(ACC, 1))[0]!;
    assert.equal(log.executed, false);
    assert.ok(log.error, "phải ghi lại lý do lỗi");
  });

  it("removeUserFromGroup ném lỗi (vd code 166 thiếu quyền) -> ghi audit kèm message, báo thất bại", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls, { removeThrows: new Error("166: không đủ quyền") });
    await scheduler.lenLichKick(baseCtx(api), 5);

    assert.match(calls.sent[0]!, /Không kick được/);
    assert.match(calls.sent[0]!, /166/);
    const log = (await logStore.listRecentFloodKicks(ACC, 1))[0]!;
    assert.match(log.error ?? "", /166/);
  });
});

describe("kiemTraHuyKickNeuAdminCanThiep - huỷ khi admin thật can thiệp", () => {
  it("admin/phó nhóm THẬT gửi tin trong lúc chờ -> HUỶ, không gọi removeUserFromGroup", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls);
    const ket = scheduler.lenLichKick(baseCtx(api), 200);

    await scheduler.kiemTraHuyKickNeuAdminCanThiep(api, fakeMsg("deputy-1", "Trịnh"));
    await ket;

    assert.deepEqual(calls.removed, [], "không được kick khi đã huỷ");
    assert.match(calls.sent.at(-1)!, /HUỶ kick Bot Rác/);
    assert.match(calls.sent.at(-1)!, /Trịnh/);
    const log = (await logStore.listRecentFloodKicks(ACC, 1))[0]!;
    assert.equal(log.vetoed, true);
    assert.equal(log.vetoByUserId, "deputy-1");
  });

  it("người KHÔNG phải admin thật gửi tin trong lúc chờ -> KHÔNG huỷ, vẫn kick đúng giờ", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls);
    const ket = scheduler.lenLichKick(baseCtx(api), 30);

    await scheduler.kiemTraHuyKickNeuAdminCanThiep(api, fakeMsg("nguoi-la-1", "Người lạ"));
    await ket;

    assert.deepEqual(calls.removed, [{ memberId: TARGET, groupId: THREAD }], "vẫn phải kick vì không ai huỷ");
  });

  it("KHÔNG có lịch kick nào đang chờ ở thread -> thoát sớm, KHÔNG gọi getGroupInfo (tránh tốn API mỗi tin)", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls);
    await scheduler.kiemTraHuyKickNeuAdminCanThiep(api, fakeMsg("deputy-1", "Trịnh"));
    assert.equal(calls.getGroupInfoCalls, 0);
  });
});

describe("lenLichKick - đơn giản hoá 1 lịch/thread", () => {
  it("gọi lenLichKick lần 2 cho cùng thread khi lần 1 còn đang chờ -> lần 2 bị bỏ qua, không tạo audit mới", async () => {
    const calls: FakeApiCalls = { removed: [], sent: [], getGroupInfoCalls: 0 };
    const api = fakeApi(calls);
    const p1 = scheduler.lenLichKick(baseCtx(api), 30);
    const truocSoLuong = (await logStore.listRecentFloodKicks(ACC, 100)).length;
    await scheduler.lenLichKick({ ...baseCtx(api), targetUserId: "target-khac" }, 30);
    const sauSoLuong = (await logStore.listRecentFloodKicks(ACC, 100)).length;
    assert.equal(sauSoLuong, truocSoLuong, "lần gọi thứ 2 không được ghi audit mới");
    await p1;
  });
});
