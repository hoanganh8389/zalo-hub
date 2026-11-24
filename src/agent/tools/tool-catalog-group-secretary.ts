import { createGroupBriefTool, createGroupCompileTool, createGroupSaveTool, createGroupSecretaryTool, createGroupTrackTool } from "./group-secretary-tool.js";
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 — nhóm "thư ký nhóm Zalo" của catalog tool.
 *
 * Cổng `group_tier` (tool-registry.ts): vào schema khi người gửi là CHỦ (mọi nơi) hoặc người được giao của nhóm này (trong nhóm) /
 * của ít nhất một nhóm (chat riêng). Bậc kiểm lại lúc gọi (group-access.ts) và ở site (requester_uid). Không vào lượt theo lịch
 * (không có ai đang ra lệnh). Cần phiên Zalo (gửi tin báo vào nhóm, đọc danh sách thành viên).
 */
export const GROUP_SECRETARY_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "group_brief",
    ownerGate: "group_tier",
    platform: "zalo",
    label: "Tóm tắt nhóm",
    description: "Đọc và tóm tắt nội dung nhóm Zalo theo kỳ, xem nhóm đang theo dõi chưa - chủ và người được giao của nhóm",
    group: "read",
    runsInScheduledTurn: false,
    scope: "channel",
    build: (ctx) => createGroupBriefTool(ctx),
  },
  {
    // [2026-10-19 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W2 — "nhắc lưu là lưu" (R-JN-27): ghi vào sổ riêng của chủ ⇒ R1
    key: "group_save",
    ownerGate: "group_tier",
    platform: "zalo",
    label: "Lưu tệp nhóm",
    description: "Lưu bản gốc tệp gửi trong nhóm Zalo vào sổ tài liệu của chủ - chủ và người được giao của nhóm",
    group: "action",
    runsInScheduledTurn: false,
    scope: "channel",
    build: (ctx) => createGroupSaveTool(ctx),
  },
  {
    // [2026-10-19 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 — làm tài liệu từ nhóm (R-FILE-VERSION: mỗi lần một phiên bản)
    key: "group_compile",
    ownerGate: "group_tier",
    platform: "zalo",
    label: "Tổng hợp nhóm thành tài liệu",
    description: "Làm Excel / Word từ hội thoại nhóm Zalo, có nguồn từng dòng và phiên bản - chủ và người được giao của nhóm",
    group: "action",
    runsInScheduledTurn: false,
    scope: "channel",
    build: (ctx) => createGroupCompileTool(ctx),
  },
  {
    // [2026-10-19 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 — ghi việc của nhóm vào sổ sau khi xác nhận (Q124-7)
    key: "group_track",
    ownerGate: "group_tier",
    platform: "zalo",
    label: "Ghi việc nhóm vào sổ",
    description: "Ghi một việc từ sổ ghi chép nhóm vào sổ Việc cần làm của chủ, sau khi được xác nhận",
    group: "action",
    runsInScheduledTurn: false,
    scope: "channel",
    build: (ctx) => createGroupTrackTool(ctx),
  },
  {
    key: "group_secretary",
    ownerGate: "owner_any", // chỉ CHỦ (cả trong nhóm lẫn nhắn riêng) — người được giao không thấy tool này
    platform: "zalo",
    label: "Thư ký nhóm",
    description: "Bật / tắt theo dõi nhóm, giao / bỏ người được giao (gửi tin báo vào nhóm) - chỉ chủ",
    group: "action",
    runsInScheduledTurn: false,
    scope: "channel",
    build: (ctx) => createGroupSecretaryTool(ctx),
  },
];
