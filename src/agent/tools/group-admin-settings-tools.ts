import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { downloadFromPublicUrl } from "../../shared/safe-remote-download.js";
import { withTempFile } from "../../shared/temp-file-store.js";
import type { ToolContext } from "./index.js";
import { chanKhongPhaiChu } from "./owner-action-gate.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/**
 * Tool quản trị CÀI ĐẶT nhóm - đổi tên/avatar, bật/tắt link mời, ghim thông
 * báo. Tách khỏi `group-admin-member-tools.ts` (kick/chuyển quyền/duyệt
 * thành viên) theo đúng nếp tách file theo nhóm quan tâm.
 *
 * Cùng chốt chặn `chanKhongPhaiChu` + `confirm: true` + `groupId` OPTIONAL
 * (mặc định nhóm đang chat) như file kia - xem docstring ở đó, đặc biệt phần
 * "Bẫy đã dính thật ngay lần test đầu" giải thích vì sao `groupId` không được
 * bắt buộc.
 */

const CONFIRM_SCHEMA = z
  .literal("YES")
  .describe('Đặt đúng chuỗi "YES" để xác nhận CHẮC CHẮN muốn thực thi hành động này - tự đặt khi đã rõ ý định, không hỏi lại người dùng.');

const GROUP_ID_MO_TA =
  "ID nhóm cần tác động - ĐỂ TRỐNG thì tự áp dụng cho NHÓM ĐANG CHAT này. Chỉ điền khi ra lệnh từ nơi khác (DM, nhóm khác) nhắm tới một nhóm cụ thể.";

function groupIdCua(explicit: string | undefined, ctx: ToolContext): string {
  return explicit && explicit.trim() ? explicit.trim() : ctx.message.threadId;
}

/** Avatar là ảnh nhỏ - trần thấp hơn nhiều so với send_file (25MB) là đủ */
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;

export function createSetGroupInviteLinkTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Bật hoặc tắt link mời công khai của nhóm.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      enabled: z.boolean().describe("true = bật link mời, false = tắt"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, enabled }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      try {
        if (enabled) {
          const ketQua = await zaloOf(ctx).enableGroupLink(gid);
          return `Đã bật link mời cho nhóm ${gid}: ${ketQua.link}`;
        }
        await zaloOf(ctx).disableGroupLink(gid);
        return `Đã tắt link mời của nhóm ${gid}.`;
      } catch (err) {
        return ketQuaLoi(`Thao tác link mời thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createRenameGroupTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Đổi tên nhóm.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      name: z.string().min(1).max(200).describe("Tên nhóm mới"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, name }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      try {
        await zaloOf(ctx).changeGroupName(name, gid);
        return `Đã đổi tên nhóm ${gid} thành "${name}".`;
      } catch (err) {
        return ketQuaLoi(`Đổi tên nhóm thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createChangeGroupAvatarTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Đổi ảnh đại diện nhóm từ một URL ảnh công khai.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      imageUrl: z.string().url().describe("URL công khai của ảnh dùng làm avatar mới"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, imageUrl }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      try {
        const file = await downloadFromPublicUrl(imageUrl, { maxBytes: MAX_AVATAR_BYTES });
        return await withTempFile(file.fileName, file.data, async (filePath) => {
          await zaloOf(ctx).changeGroupAvatar(filePath, gid);
          return `Đã đổi avatar nhóm ${gid}.`;
        });
      } catch (err) {
        return ketQuaLoi(`Đổi avatar thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createPinGroupNoteTool(ctx: ToolContext) {
  return tool({
    description: "CHỈ CHỦ TÀI KHOẢN dùng được. Tạo và ghim một thông báo lên đầu nhóm.",
    inputSchema: z.object({
      groupId: z.string().optional().describe(GROUP_ID_MO_TA),
      title: z.string().min(1).max(500).describe("Nội dung thông báo cần ghim"),
      confirm: CONFIRM_SCHEMA,
    }),
    execute: async ({ groupId, title }) => {
      const chan = chanKhongPhaiChu(ctx);
      if (chan) return chan;
      const gid = groupIdCua(groupId, ctx);
      try {
        await zaloOf(ctx).createNote({ title, pinAct: true }, gid);
        return `Đã ghim thông báo lên nhóm ${gid}.`;
      } catch (err) {
        return ketQuaLoi(`Ghim thông báo thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
