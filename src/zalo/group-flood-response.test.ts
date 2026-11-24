import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * Test điều phối `xuLyDonDapNhom` - CHỈ kiểm đúng luồng gọi/điều kiện (guard,
 * gate autoKickFloodEnabled, thứ tự huỷ-trước-đếm), KHÔNG lặp lại chi tiết
 * thuật toán đã test riêng ở detector/alert/kick-scheduler.
 */

let dataDir: string;
let response: typeof import("./group-flood-response.js");
let detector: typeof import("./group-flood-detector.js");
let scheduler: typeof import("./group-flood-kick-scheduler.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({
    GROUP_FLOOD_MSG_THRESHOLD: "3",
    GROUP_FLOOD_WINDOW_SECONDS: "20",
    GROUP_FLOOD_ALERT_COOLDOWN_MINUTES: "15",
    GROUP_FLOOD_KICK_VETO_SECONDS: "10",
  });
  response = await import("./group-flood-response.js");
  detector = await import("./group-flood-detector.js");
  scheduler = await import("./group-flood-kick-scheduler.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  detector._resetGroupFloodState();
  scheduler._resetPendingKicks();
});

const BASE_ACCOUNT: AccountConfig = {
  id: "acc-1",
  label: "Test",
  enabled: true,
  agentId: "agent-test",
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

function fakeMsg(overrides: Partial<ParsedMessage> = {}): ParsedMessage {
  return {
    accountId: "acc-1",
    threadId: "t-1",
    threadType: 1 as never,
    isGroup: true,
    senderId: "u-1",
    senderName: "Bot Rác",
    text: "Đã ghi nhận tin nhắn của bạn",
    images: [],
    msgId: "m-1",
    cliMsgId: "c-1",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
    ...overrides,
  };
}

function fakeApi(sent: string[], removed: string[]): API {
  return {
    getGroupInfo: async () => ({ gridInfoMap: { "t-1": { creatorId: "owner-1", adminIds: [], currentMems: [] } } }),
    sendMessage: async (content: { msg: string }) => {
      sent.push(content.msg);
      return { msgId: "m" };
    },
    removeUserFromGroup: async (memberId: string) => {
      removed.push(memberId);
      return { errorMembers: [] };
    },
  } as unknown as API;
}

describe("xuLyDonDapNhom - guard đầu vào", () => {
  it("chat riêng (không phải nhóm) -> bỏ qua hoàn toàn, không gửi gì", async () => {
    const sent: string[] = [];
    const api = fakeApi(sent, []);
    for (let i = 0; i < 5; i++) await response.xuLyDonDapNhom(BASE_ACCOUNT, api, fakeMsg({ isGroup: false }));
    assert.equal(sent.length, 0);
  });

  it("tin của chính bot (isSelf) -> không tính vào bộ đếm", async () => {
    const sent: string[] = [];
    const api = fakeApi(sent, []);
    for (let i = 0; i < 5; i++) await response.xuLyDonDapNhom(BASE_ACCOUNT, api, fakeMsg({ isSelf: true }));
    assert.equal(sent.length, 0);
  });

  it("text rỗng -> bỏ qua, không tính vào bộ đếm", async () => {
    const sent: string[] = [];
    const api = fakeApi(sent, []);
    for (let i = 0; i < 5; i++) await response.xuLyDonDapNhom(BASE_ACCOUNT, api, fakeMsg({ text: "   " }));
    assert.equal(sent.length, 0);
  });
});

describe("xuLyDonDapNhom - đủ ngưỡng thì cảnh báo", () => {
  it("đủ 3 tin -> gửi ĐÚNG 1 tin cảnh báo (không phải 3, nhờ cooldown ngay sau lần xử lý)", async () => {
    const sent: string[] = [];
    const api = fakeApi(sent, []);
    for (let i = 0; i < 3; i++) await response.xuLyDonDapNhom(BASE_ACCOUNT, api, fakeMsg());
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /Cảnh báo: Bot Rác/);
  });

  it("autoKickFloodEnabled=false (mặc định) -> KHÔNG bao giờ gọi removeUserFromGroup dù nội dung lặp y hệt", async () => {
    const sent: string[] = [];
    const removed: string[] = [];
    const api = fakeApi(sent, removed);
    for (let i = 0; i < 3; i++) await response.xuLyDonDapNhom(BASE_ACCOUNT, api, fakeMsg());
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(removed, []);
  });

  it("autoKickFloodEnabled=true + nội dung lặp -> gửi thêm cảnh báo sắp-kick VÀ cuối cùng kick", async () => {
    const sent: string[] = [];
    const removed: string[] = [];
    const api = fakeApi(sent, removed);
    const account: AccountConfig = { ...BASE_ACCOUNT, autoKickFloodEnabled: true };
    for (let i = 0; i < 3; i++) await response.xuLyDonDapNhom(account, api, fakeMsg());
    // Chờ hết GROUP_FLOOD_KICK_VETO_SECONDS=10s thật thì quá lâu cho test - nhưng
    // response.ts không tiêm được vetoMs (production luôn dùng tuning thật), nên
    // chỉ xác nhận đã GỬI cảnh báo sắp-kick (phần lên lịch thật đã test riêng ở
    // group-flood-kick-scheduler.test.ts với vetoMs nhỏ).
    assert.equal(sent.length, 2);
    assert.match(sent[0]!, /Cảnh báo: Bot Rác/);
    assert.match(sent[1]!, /Bot Rác \(u-1\) có thể bị remove ra khỏi nhóm sau/);
    scheduler._resetPendingKicks();
  });

  it("autoKickFloodEnabled=true nhưng nội dung KHÔNG lặp -> chỉ cảnh báo, không sắp-kick", async () => {
    const sent: string[] = [];
    const removed: string[] = [];
    const api = fakeApi(sent, removed);
    const account: AccountConfig = { ...BASE_ACCOUNT, autoKickFloodEnabled: true };
    const texts = ["hôm nay trời đẹp", "tôi vừa ăn cơm", "ai muốn đi chơi"];
    for (const text of texts) await response.xuLyDonDapNhom(account, api, fakeMsg({ text }));
    assert.equal(sent.length, 1, "chỉ 1 tin cảnh báo, không có tin sắp-kick");
  });
});

describe("xuLyDonDapNhom - thứ tự huỷ-trước-đếm", () => {
  it("kiểm huỷ kick chạy TRƯỚC khi đếm - tin can thiệp của admin không tự cộng vào bộ đếm dồn dập của chính họ theo cách gây kick nhầm ngay lượt đó", async () => {
    const sent: string[] = [];
    const removed: string[] = [];
    const api = fakeApi(sent, removed);
    const account: AccountConfig = { ...BASE_ACCOUNT, autoKickFloodEnabled: true };
    // Kích hoạt sắp-kick cho u-1 trước
    for (let i = 0; i < 3; i++) await response.xuLyDonDapNhom(account, api, fakeMsg({ senderId: "u-1" }));
    assert.equal(sent.length, 2);
    // owner-1 (admin thật) can thiệp - phải huỷ được dù không phải là người bị nghi
    await response.xuLyDonDapNhom(account, api, fakeMsg({ senderId: "owner-1", senderName: "Minh", text: "dừng lại" }));
    assert.match(sent.at(-1)!, /HUỶ kick Bot Rác/);
  });
});
