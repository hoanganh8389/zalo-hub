import {
  createKickMemberTool,
  createTransferGroupOwnerTool,
  createSetGroupDeputyTool,
  createListPendingGroupMembersTool,
  createReviewPendingMemberTool,
  createSetGroupMemberBlockedTool,
} from "./group-admin-member-tools.js";
import {
  createSetGroupInviteLinkTool,
  createRenameGroupTool,
  createChangeGroupAvatarTool,
  createPinGroupNoteTool,
} from "./group-admin-settings-tools.js";
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * Nhóm "quản trị nhóm" của catalog tool - tách khỏi `tool-catalog-action.ts`
 * (đã 239 dòng, quá ngưỡng 200) theo đúng nếp tách theo NHÓM quan tâm.
 *
 * Cả 10 tool: chỉ chủ tài khoản (`chanKhongPhaiChu`), không khoe trong mục
 * "khả năng" (`keTrongKhaNang: false` - cùng lý do `undo_message`: khoe ra là
 * tự tố bot kick/chuyển quyền được theo lệnh, dễ bị dụ prompt injection), và
 * không vào lượt theo lịch (không có chủ tài khoản nào đang chat để ra lệnh).
 */
export const GROUP_ADMIN_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "kick_member",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Kick thành viên",
    description: "Đuổi một thành viên khỏi nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createKickMemberTool(ctx),
  },
  {
    key: "transfer_group_owner",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Chuyển quyền trưởng nhóm",
    description: "Chuyển quyền trưởng nhóm cho thành viên khác - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createTransferGroupOwnerTool(ctx),
  },
  {
    key: "set_group_deputy",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Bổ nhiệm/gỡ phó nhóm",
    description: "Thêm hoặc gỡ vai trò phó nhóm của một thành viên - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createSetGroupDeputyTool(ctx),
  },
  {
    key: "list_pending_group_members",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Xem danh sách chờ duyệt",
    description: "Xem danh sách thành viên đang chờ duyệt vào nhóm - chỉ chủ tài khoản dùng được",
    group: "read",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createListPendingGroupMembersTool(ctx),
  },
  {
    key: "review_pending_member",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Duyệt/từ chối thành viên chờ",
    description: "Duyệt hoặc từ chối một thành viên đang chờ vào nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createReviewPendingMemberTool(ctx),
  },
  {
    key: "set_group_member_blocked",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Chặn/bỏ chặn thành viên",
    description: "Chặn hoặc bỏ chặn một người khỏi việc vào lại nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createSetGroupMemberBlockedTool(ctx),
  },
  {
    key: "set_group_invite_link",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Bật/tắt link mời",
    description: "Bật hoặc tắt link mời công khai của nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createSetGroupInviteLinkTool(ctx),
  },
  {
    key: "rename_group",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Đổi tên nhóm",
    description: "Đổi tên nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createRenameGroupTool(ctx),
  },
  {
    key: "change_group_avatar",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Đổi avatar nhóm",
    description: "Đổi ảnh đại diện nhóm từ URL - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createChangeGroupAvatarTool(ctx),
  },
  {
    key: "pin_group_note",
    ownerGate: "owner_any",
    platform: "zalo",
    label: "Ghim thông báo",
    description: "Tạo và ghim một thông báo lên đầu nhóm - chỉ chủ tài khoản dùng được",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createPinGroupNoteTool(ctx),
  },
];
