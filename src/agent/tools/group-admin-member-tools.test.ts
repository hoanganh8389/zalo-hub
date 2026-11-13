import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import {
  createKickMemberTool,
  createTransferGroupOwnerTool,
  createSetGroupDeputyTool,
  createListPendingGroupMembersTool,
  createReviewPendingMemberTool,
  createSetGroupMemberBlockedTool,
} from "./group-admin-member-tools.js";

const OWNER = "123456789012345678";
const account = (ownerUserId: string): AccountConfig => ({ id: "acc-1", ownerUserId }) as AccountConfig;

const msg = (senderId = OWNER): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "nhom-1",
    threadType: ThreadType.Group,
    isGroup: true,
    senderId,
    senderName: "Chủ",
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
const ctxOf = (api: Partial<API>): any => ({ port: { surface: "zalo_personal", zalo: api as API }, account: account(OWNER), message: msg() });
const ctxKhongPhaiChu = (api: Partial<API>): any => ({ port: { surface: "zalo_personal", zalo: api as API }, account: account(OWNER), message: msg("nguoi-la") });

describe("kick_member", () => {
  it("không phải chủ: bị chặn, không gọi zca-js", async () => {
    let goi = false;
    const ctx = ctxKhongPhaiChu({ removeUserFromGroup: async () => ((goi = true), { errorMembers: [] }) });
    const ra = await chay(createKickMemberTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
    assert.equal(goi, false);
  });

  it("thành công: errorMembers rỗng", async () => {
    const ctx = ctxOf({ removeUserFromGroup: async () => ({ errorMembers: [] }) });
    const ra = ketQuaThanhCong(await chay(createKickMemberTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" }));
    assert.match(ra, /Đã kick/);
  });

  it("bỏ trống groupId -> tự dùng threadId của nhóm đang chat", async () => {
    let gidNhanDuoc = "";
    const ctx = ctxOf({
      removeUserFromGroup: async (_userId, groupId) => ((gidNhanDuoc = groupId), { errorMembers: [] }),
    });
    await chay(createKickMemberTool(ctx), { userId: "u1", confirm: "YES" });
    assert.equal(gidNhanDuoc, "nhom-1", "phải rơi về threadId của tin đang xử lý, không phải chuỗi rỗng/undefined");
  });

  it("Zalo từ chối âm thầm: errorMembers CÓ userId, KHÔNG throw nhưng vẫn phải báo hỏng", async () => {
    const ctx = ctxOf({ removeUserFromGroup: async () => ({ errorMembers: ["u1"] }) });
    const ra = await chay(createKickMemberTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" });
    assert.match(loiCuaTool(ra), /từ chối/i);
  });

  it("throw thật: bắt lại, không ném ra agent loop", async () => {
    const ctx = ctxOf({
      removeUserFromGroup: async () => {
        throw new Error("network lỗi");
      },
    });
    const ra = await chay(createKickMemberTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" });
    assert.match(loiCuaTool(ra), /network lỗi/);
  });
});

describe("transfer_group_owner", () => {
  it("thành công", async () => {
    const ctx = ctxOf({ changeGroupOwner: async () => ({ time: 0 }) });
    const ra = ketQuaThanhCong(
      await chay(createTransferGroupOwnerTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" }),
    );
    assert.match(ra, /Đã chuyển quyền/);
  });

  it("không phải chủ: bị chặn", async () => {
    const ctx = ctxKhongPhaiChu({ changeGroupOwner: async () => ({ time: 0 }) });
    const ra = await chay(createTransferGroupOwnerTool(ctx), { groupId: "g1", userId: "u1", confirm: "YES" });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
  });
});

describe("set_group_deputy", () => {
  it("isDeputy=true gọi addGroupDeputy", async () => {
    let hamGoi = "";
    const ctx = ctxOf({
      addGroupDeputy: async () => ((hamGoi = "add"), ""),
      removeGroupDeputy: async () => ((hamGoi = "remove"), ""),
    });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupDeputyTool(ctx), { groupId: "g1", userId: "u1", isDeputy: true, confirm: "YES" }),
    );
    assert.equal(hamGoi, "add");
    assert.match(ra, /bổ nhiệm/i);
  });

  it("isDeputy=false gọi removeGroupDeputy", async () => {
    let hamGoi = "";
    const ctx = ctxOf({
      addGroupDeputy: async () => ((hamGoi = "add"), ""),
      removeGroupDeputy: async () => ((hamGoi = "remove"), ""),
    });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupDeputyTool(ctx), { groupId: "g1", userId: "u1", isDeputy: false, confirm: "YES" }),
    );
    assert.equal(hamGoi, "remove");
    assert.match(ra, /gỡ vai trò/i);
  });
});

describe("list_pending_group_members", () => {
  it("rỗng: báo rõ, không phải chuỗi trần gây hiểu nhầm", async () => {
    const ctx = ctxOf({ getPendingGroupMembers: async () => ({ time: 0, users: [] }) });
    const ra = ketQuaThanhCong(await chay(createListPendingGroupMembersTool(ctx), { groupId: "g1" }));
    assert.match(ra, /không có thành viên nào/i);
  });

  // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — chỉ tên, uid không vào prompt
  it("có danh sách: liệt kê tên, KHÔNG lộ uid", async () => {
    const ctx = ctxOf({
      getPendingGroupMembers: async () => ({
        time: 0,
        users: [{ uid: "u1", dpn: "Hải", avatar: "", user_submit: null }],
      }),
    });
    const ra = ketQuaThanhCong(await chay(createListPendingGroupMembersTool(ctx), { groupId: "g1" }));
    assert.match(ra, /Hải/);
    assert.doesNotMatch(ra, /u1/);
  });

  it("không phải chủ: bị chặn (đọc danh sách chờ cũng lộ quyền riêng tư)", async () => {
    const ctx = ctxKhongPhaiChu({ getPendingGroupMembers: async () => ({ time: 0, users: [] }) });
    const ra = await chay(createListPendingGroupMembersTool(ctx), { groupId: "g1" });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
  });
});

describe("review_pending_member", () => {
  it("duyệt thành công (status 0)", async () => {
    const ctx = ctxOf({ reviewPendingMemberRequest: async () => ({ u1: 0 }) });
    const ra = ketQuaThanhCong(
      await chay(createReviewPendingMemberTool(ctx), { groupId: "g1", userId: "u1", approve: true, confirm: "YES" }),
    );
    assert.match(ra, /Đã duyệt/);
  });

  it("Zalo trả mã lỗi (vd đã rời khỏi danh sách chờ): báo hỏng", async () => {
    const ctx = ctxOf({ reviewPendingMemberRequest: async () => ({ u1: 170 }) });
    const ra = await chay(createReviewPendingMemberTool(ctx), {
      groupId: "g1",
      userId: "u1",
      approve: true,
      confirm: "YES",
    });
    assert.match(loiCuaTool(ra), /170/);
  });
});

describe("set_group_member_blocked", () => {
  it("blocked=true gọi addGroupBlockedMember", async () => {
    let hamGoi = "";
    const ctx = ctxOf({
      addGroupBlockedMember: async () => ((hamGoi = "add"), ""),
      removeGroupBlockedMember: async () => ((hamGoi = "remove"), ""),
    });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupMemberBlockedTool(ctx), { groupId: "g1", userId: "u1", blocked: true, confirm: "YES" }),
    );
    assert.equal(hamGoi, "add");
    assert.match(ra, /Đã chặn/);
  });

  it("blocked=false gọi removeGroupBlockedMember", async () => {
    let hamGoi = "";
    const ctx = ctxOf({
      addGroupBlockedMember: async () => ((hamGoi = "add"), ""),
      removeGroupBlockedMember: async () => ((hamGoi = "remove"), ""),
    });
    const ra = ketQuaThanhCong(
      await chay(createSetGroupMemberBlockedTool(ctx), { groupId: "g1", userId: "u1", blocked: false, confirm: "YES" }),
    );
    assert.equal(hamGoi, "remove");
    assert.match(ra, /bỏ chặn/i);
  });
});
