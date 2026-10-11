import { createCreatePollTool, createLockPollTool } from "./poll-tools.js";
import type { ToolDefinition } from "./tool-catalog-types.js";

/** Nhóm "bình chọn" của catalog tool - tool thường, không owner-gate (xem poll-tools.ts) */
export const POLL_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "create_poll",
    platform: "zalo",
    label: "Tạo bình chọn",
    description: "Tạo một bình chọn (poll) trong nhóm",
    group: "action",
    build: (ctx) => createCreatePollTool(ctx),
  },
  {
    key: "lock_poll",
    platform: "zalo",
    label: "Khóa bình chọn",
    description: "Khóa một bình chọn đang diễn ra, không cho vote thêm",
    group: "action",
    build: (ctx) => createLockPollTool(ctx),
  },
];
