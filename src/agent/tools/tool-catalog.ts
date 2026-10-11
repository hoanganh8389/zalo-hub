import { ACTION_TOOL_DEFINITIONS } from "./tool-catalog-action.js";
import { READ_TOOL_DEFINITIONS } from "./tool-catalog-read.js";
import { GROUP_ADMIN_TOOL_DEFINITIONS } from "./tool-catalog-group-admin.js";
import { POLL_TOOL_DEFINITIONS } from "./tool-catalog-poll.js";
import { OWNER_TOOL_DEFINITIONS } from "./tool-catalog-owner.js";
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
  // PHASE-0.87: khối Owner Agent - chỉ vào schema khi lượt chủ + đúng mode (tool-registry.ts)
  ...OWNER_TOOL_DEFINITIONS,
];

export const TOOL_KEYS = TOOL_DEFINITIONS.map((t) => t.key);
