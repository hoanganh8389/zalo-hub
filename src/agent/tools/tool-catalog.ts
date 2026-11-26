import { ACTION_TOOL_DEFINITIONS } from "./tool-catalog-action.js";
import { READ_TOOL_DEFINITIONS } from "./tool-catalog-read.js";
import { GROUP_ADMIN_TOOL_DEFINITIONS } from "./tool-catalog-group-admin.js";
import { POLL_TOOL_DEFINITIONS } from "./tool-catalog-poll.js";
// [2026-11-14 07:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — contract tools removed (chủ 14/11: Word = create_word_document only): CONTRACT_TOOL_DEFINITIONS (save_contract_template · list_contract_templates · compose_contract) no longer registered
// // [2026-10-17 11:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2
import { OUTREACH_TOOL_DEFINITIONS } from "./tool-catalog-outreach.js"; // [2026-10-17 11:16 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B5
import { OWNER_TOOL_DEFINITIONS } from "./tool-catalog-owner.js";
import { GROUP_SECRETARY_TOOL_DEFINITIONS } from "./tool-catalog-group-secretary.js"; // [2026-10-19 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * Catalog tool duy nhất - dashboard đọc danh sách từ đây qua API (một nguồn,
 * không để frontend chép lại rồi lệch - cùng lý do với reaction-icons).
 *
 * Danh sách thật nằm ở nhiều file theo NHÓM (`tool-catalog-read.ts`,
 * `tool-catalog-action.ts`, `tool-catalog-group-admin.ts`,
 * `tool-catalog-poll.ts`) - tách ra vì gộp chung sẽ vượt ngưỡng 200 dòng mỗi
 * khi thêm tool mới. Type dùng chung nằm ở `tool-catalog-types.ts` để các file
 * nhóm không phải import lẫn nhau.
 */
export type { ToolContext, ToolDefinition, ToolGroup } from "./tool-catalog-types.js";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  ...READ_TOOL_DEFINITIONS,
  ...ACTION_TOOL_DEFINITIONS,
  ...GROUP_ADMIN_TOOL_DEFINITIONS,
  ...POLL_TOOL_DEFINITIONS,
  // PHASE-0.120: gửi thay chủ (owner_dm)
  ...OUTREACH_TOOL_DEFINITIONS,
  // PHASE-0.124: thư ký nhóm Zalo (group_tier)
  ...GROUP_SECRETARY_TOOL_DEFINITIONS,
  // PHASE-0.87: khối Owner Agent - chỉ vào schema khi lượt chủ + đúng mode (tool-registry.ts)
  ...OWNER_TOOL_DEFINITIONS,
];

export const TOOL_KEYS = TOOL_DEFINITIONS.map((t) => t.key);
