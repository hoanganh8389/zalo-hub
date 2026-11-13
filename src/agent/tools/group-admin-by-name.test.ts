// [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 T001-2 — tool quản trị nhóm nhận TÊN thành viên, mã tự tìm uid, không bao giờ hỏi userId
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import { groupKey, noteGroupMembers, resetGroupMemberDirectoryForTest } from "../../zalo/group-member-directory.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import { createKickMemberTool, createReviewPendingMemberTool, createSetGroupDeputyTool } from "./group-admin-member-tools.js";

const OWNER = "123456789012345678";
const msg = {
  accountId: "acc-1", threadId: "nhom-1", threadType: ThreadType.Group, isGroup: true, senderId: OWNER, senderName: "Chủ",
  text: "", images: [], msgId: "m0", cliMsgId: "c0", isSelf: false, mentionsMe: false, rawData: {},
} as unknown as ParsedMessage;
/* eslint-disable @typescript-eslint/no-explicit-any */
const ctxOf = (api: Partial<API>): any => ({
  port: { surface: "zalo_personal", zalo: api as API },
  account: { id: "acc-1", ownerUserId: OWNER } as AccountConfig,
  message: msg,
});
const chay = (tool: unknown, input: unknown): Promise<unknown> => (tool as any).execute(input, {});

describe("quản trị nhóm theo TÊN (không UID)", () => {
  beforeEach(() => resetGroupMemberDirectoryForTest());

  it("kick theo tên đã có trong danh bạ nhóm: dùng đúng uid, câu trả lời không lộ uid", async () => {
    noteGroupMembers(groupKey("acc-1", "nhom-1"), [{ uid: "1111111111", name: "Trang Hana - Phiên Bản Số" }]);
    let uidGoi = "";
    const ctx = ctxOf({ removeUserFromGroup: async (u: any) => ((uidGoi = String(u)), { errorMembers: [] }) } as any);
    const ra = ketQuaThanhCong(await chay(createKickMemberTool(ctx), { member: "@trang hana", confirm: "YES" }));
    assert.equal(uidGoi, "1111111111");
    assert.match(ra, /Trang Hana/);
    assert.doesNotMatch(ra, /1111111111/);
  });

  it("danh bạ trống: tự nạp từ getGroupInfo rồi tìm", async () => {
    const info = { gridInfoMap: { "nhom-1": { currentMems: [{ id: "2222222222", dName: "Minh Tú" }] } } };
    let uidGoi = "";
    const ctx = ctxOf({
      getGroupInfo: async () => info,
      addGroupDeputy: async (u: any) => ((uidGoi = String(u)), ""),
    } as any);
    ketQuaThanhCong(await chay(createSetGroupDeputyTool(ctx), { member: "Minh Tu", isDeputy: true, confirm: "YES" }));
    assert.equal(uidGoi, "2222222222");
  });

  it("nhiều người trùng tên: không gọi Zalo, bảo hỏi lại bằng TÊN, không hỏi userId", async () => {
    noteGroupMembers(groupKey("acc-1", "nhom-1"), [
      { uid: "3333333333", name: "Lan Anh" },
      { uid: "4444444444", name: "Lan Anh" },
    ]);
    let goi = false;
    const ctx = ctxOf({ removeUserFromGroup: async () => ((goi = true), { errorMembers: [] }) } as any);
    const loi = loiCuaTool(await chay(createKickMemberTool(ctx), { member: "Lan Anh", confirm: "YES" }));
    assert.equal(goi, false);
    assert.match(loi, /TÊN đầy đủ/);
    assert.match(loi, /không hỏi userId/);
    assert.doesNotMatch(loi, /3333333333/);
  });

  it("thiếu cả tên lẫn userId: lỗi rõ, không gọi Zalo", async () => {
    let goi = false;
    const ctx = ctxOf({ removeUserFromGroup: async () => ((goi = true), { errorMembers: [] }) } as any);
    const loi = loiCuaTool(await chay(createKickMemberTool(ctx), { confirm: "YES" }));
    assert.equal(goi, false);
    assert.match(loi, /tên/i);
  });

  it("duyệt người chờ theo tên: tìm trong danh sách chờ duyệt", async () => {
    let uidGoi = "";
    const ctx = ctxOf({
      getPendingGroupMembers: async () => ({ time: 0, users: [{ uid: "5555555555", dpn: "Hải Nguyễn", avatar: "", user_submit: null }] }),
      reviewPendingMemberRequest: async (p: any) => ((uidGoi = String(p.members)), { [String(p.members)]: 0 }),
    } as any);
    const ra = ketQuaThanhCong(await chay(createReviewPendingMemberTool(ctx), { member: "hai nguyen", approve: true, confirm: "YES" }));
    assert.equal(uidGoi, "5555555555");
    assert.match(ra, /Hải Nguyễn/);
  });

  it("schema: userId không còn bắt buộc", () => {
    const shape = ((createKickMemberTool(ctxOf({})) as any).inputSchema as any).shape;
    assert.equal(shape.userId.isOptional(), true);
    assert.ok(shape.member);
  });
});
