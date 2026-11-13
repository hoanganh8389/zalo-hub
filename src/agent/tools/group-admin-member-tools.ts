import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index.js";
import { chanKhongPhaiChu } from "./owner-action-gate.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { MEMBER_MO_TA, USER_ID_MO_TA, timNguoiChoDuyet, timThanhVien } from "./group-member-resolve.js";

/**
 * Tool quản trị THÀNH VIÊN nhóm - kick, chuyển trưởng nhóm, phó nhóm, thành
 * viên chờ duyệt, block/unblock. Tách khỏi `group-admin-settings-tools.ts`
 * (đổi tên/avatar/link mời/ghim thông báo) theo đúng nếp tách file theo nhóm
 * quan tâm đã dùng cho `tool-catalog-*.ts`.
 *
 * Mọi tool ở đây qua `chanKhongPhaiChu` (chỉ chủ tài khoản, dùng được NGAY
 * TRONG NHÓM - khác `chanDocCheoThread` không đòi chat riêng) và đòi tham số
 * `confirm: true` - cờ Ở TẦNG SCHEMA để model tự khai khi chắc chắn muốn thực
 * thi, KHÔNG phải hỏi lại người dùng (đã bàn và chốt, xem CLAUDE.md mục
 * "Quản trị nhóm").
 *
 * Zalo có thể từ chối ÂM THẦM (không throw) - `removeUserFromGroup` trả
 * `errorMembers`, PHẢI kiểm rồi báo đúng, đúng bài học đã trả giá ở
 * `group-flood-kick-scheduler.ts`. `addGroupDeputy`/`removeGroupDeputy`/
 * `addGroupBlockedMember`/`removeGroupBlockedMember` trả `""` không có tín
 * hiệu cấu trúc - chỉ try/catch là chỗ bắt lỗi duy nhất cho 4 hàm đó.
 *
 * **Bẫy đã dính thật ngay lần test đầu (2026-09-15)**: `groupId` bắt buộc mà
 * không có cách nào cho model biết ID THẬT của nhóm đang chat (không giống
 * `get_group_info` - tool đó nhận `{}` rồi tự dùng `message.threadId`, không
 * hỏi model). Model đoán bừa (`""`, `"current"`) rồi Zalo từ chối "Tham số
 * không hợp lệ", đúng lỗi mà `ketQuaLoi` không cứu được vì bản thân groupId
 * đã sai TRƯỚC khi gọi API. Sửa: `groupId` thành OPTIONAL, để trống thì tự
 * dùng `ctx.message.threadId` (nhóm đang chat) - chỉ cần điền khi chủ đứng ở
 * một nhóm/DM khác mà ra lệnh cho nhóm này (qua `chanKhongPhaiChu`, không bắt
 * DM nên việc này vẫn hợp lệ).
 */

const CONFIRM_SCHEMA = z
  .literal("YES")
  .describe('Đặt đúng chuỗi "YES" để xác nhận CHẮC CHẮN muốn thực thi hành động này - tự đặt khi đã rõ ý định, không hỏi lại người dùng.');

const GROUP_ID_MO_TA =
  "ID nhóm cần tác động - ĐỂ TRỐNG thì tự áp dụng cho NHÓM ĐANG CHAT này. Chỉ điền khi ra lệnh từ nơi khác (DM, nhóm khác) nhắm tới một nhóm cụ thể.";

function groupIdCua(explicit: string | undefined, ctx: ToolContext): string {
  return explicit && explicit.trim() ? explicit.trim() : ctx.message.threadId;
}

export function createKickMemberTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được. Kick (đuổi) một thành viên khỏi nhóm. Bot phải đang là admin/phó nhóm THẬT của nhóm đó trên Zalo mới thực thi được.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      member: z.string().optional().describe(MEMBER_MO_TA),
      userId: z.string().optional().describe(USER_ID_MO_TA),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, member, userId }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tìm người theo TÊN, không đòi UID
      const tim = await timThanhVien(ctx, gid, member, userId);
      if (!tim.ok) return tim.loi;
      const uid = tim.nguoi.uid;
      const ten = tim.nguoi.name;
      try {
        const ketQua = await zaloOf(ctx).removeUserFromGroup(uid, gid);
        if (ketQua.errorMembers.includes(uid)) {
          return ketQuaLoi("Zalo từ chối - bot có thể không đủ quyền admin/phó nhóm, hoặc người này đã rời nhóm.");
        }
        return `Đã kick ${ten} khỏi nhóm.`;
      } catch (err) {
        return ketQuaLoi(`Kick thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createTransferGroupOwnerTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được. Chuyển quyền trưởng nhóm cho một thành viên khác - hành động KHÔNG thể tự hoàn tác, bot sẽ mất quyền trưởng nhóm ngay sau khi gọi.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      member: z.string().optional().describe(MEMBER_MO_TA),
      userId: z.string().optional().describe(USER_ID_MO_TA),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, member, userId }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tìm người theo TÊN, không đòi UID
      const tim = await timThanhVien(ctx, gid, member, userId);
      if (!tim.ok) return tim.loi;
      const uid = tim.nguoi.uid;
      const ten = tim.nguoi.name;
      try {
        await zaloOf(ctx).changeGroupOwner(uid, gid);
        return `Đã chuyển quyền trưởng nhóm cho ${ten}.`;
      } catch (err) {
        return ketQuaLoi(`Chuyển quyền thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createSetGroupDeputyTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Thêm hoặc gỡ một thành viên khỏi vai trò phó nhóm.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      member: z.string().optional().describe(MEMBER_MO_TA),
      userId: z.string().optional().describe(USER_ID_MO_TA),
      isDeputy: z.boolean().describe("true = bổ nhiệm làm phó nhóm, false = gỡ vai trò phó nhóm"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, member, userId, isDeputy }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tìm người theo TÊN, không đòi UID
      const tim = await timThanhVien(ctx, gid, member, userId);
      if (!tim.ok) return tim.loi;
      const uid = tim.nguoi.uid;
      const ten = tim.nguoi.name;
      try {
        if (isDeputy) await zaloOf(ctx).addGroupDeputy(uid, gid);
        else await zaloOf(ctx).removeGroupDeputy(uid, gid);
        return isDeputy ? `Đã bổ nhiệm ${ten} làm phó nhóm.` : `Đã gỡ vai trò phó nhóm của ${ten}.`;
      } catch (err) {
        return ketQuaLoi(`Thao tác phó nhóm thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createListPendingGroupMembersTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được. Xem danh sách thành viên đang chờ duyệt vào nhóm (nhóm bật chế độ phê duyệt thành viên).",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
    }),
    execute: async ({ groupId }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      try {
        const ketQua = await zaloOf(ctx).getPendingGroupMembers(gid);
        if (ketQua.users.length === 0) return "Nhóm này hiện không có thành viên nào đang chờ duyệt.";
        // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — chỉ tên, uid không vào prompt (R-CONTACT-ID); duyệt bằng tên qua review_pending_member
        return ketQua.users.map((u, i) => `${i + 1}. ${u.dpn}`).join("\n");
      } catch (err) {
        return ketQuaLoi(`Không lấy được danh sách chờ: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createReviewPendingMemberTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được. Duyệt hoặc từ chối một thành viên đang chờ vào nhóm. Chưa biết tên chính xác thì gọi list_pending_group_members trước.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      member: z.string().optional().describe(MEMBER_MO_TA),
      userId: z.string().optional().describe(USER_ID_MO_TA),
      approve: z.boolean().describe("true = duyệt cho vào nhóm, false = từ chối"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, member, userId, approve }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tìm người theo TÊN, không đòi UID
      const tim = await timNguoiChoDuyet(ctx, gid, member, userId);
      if (!tim.ok) return tim.loi;
      const uid = tim.nguoi.uid;
      const ten = tim.nguoi.name;
      try {
        const ketQua = await zaloOf(ctx).reviewPendingMemberRequest({ members: uid, isApprove: approve }, gid);
        const trangThai = ketQua[uid];
        if (trangThai !== 0) {
          return ketQuaLoi(`Zalo từ chối yêu cầu (mã trạng thái ${String(trangThai)}) - người này có thể đã rời khỏi danh sách chờ hoặc đã ở trong nhóm.`);
        }
        return approve ? `Đã duyệt ${ten} vào nhóm.` : `Đã từ chối ${ten}.`;
      } catch (err) {
        return ketQuaLoi(`Duyệt thành viên thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createSetGroupMemberBlockedTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Chặn hoặc bỏ chặn một người khỏi việc tham gia lại nhóm này.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      member: z.string().optional().describe(MEMBER_MO_TA),
      userId: z.string().optional().describe(USER_ID_MO_TA),
      blocked: z.boolean().describe("true = chặn (không cho vào lại nhóm), false = bỏ chặn"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, member, userId, blocked }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      // [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tìm người theo TÊN, không đòi UID
      const tim = await timThanhVien(ctx, gid, member, userId);
      if (!tim.ok) return tim.loi;
      const uid = tim.nguoi.uid;
      const ten = tim.nguoi.name;
      try {
        if (blocked) await zaloOf(ctx).addGroupBlockedMember(uid, gid);
        else await zaloOf(ctx).removeGroupBlockedMember(uid, gid);
        return blocked ? `Đã chặn ${ten} vào lại nhóm.` : `Đã bỏ chặn ${ten}.`;
      } catch (err) {
        return ketQuaLoi(`Thao tác chặn thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
