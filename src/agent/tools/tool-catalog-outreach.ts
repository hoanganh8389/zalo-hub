// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:16 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B5 — nhóm "gửi thay chủ" của catalog tool.
import { createApproveOutboundTool, createFindRecipientTool, createSendToContactTool } from "./outreach-tools.js";
import { createBroadcastControlTool } from "./broadcast-control-tool.js"; // [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * Cả ba: chỉ chủ nhắn riêng (`ownerGate: "owner_dm"` - cùng cổng với list_threads), chỉ có phiên Zalo, KHÔNG chạy trong lượt
 * theo lịch (job không được tự gửi thay chủ - mọi tin gửi thay đều phải có lời duyệt của chủ trong một tin sau, D120-2).
 */
export const OUTREACH_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "find_recipient",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Tìm người nhận",
    description: "Tìm người / nhóm Zalo của số theo tên để gửi thay chủ - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "read",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createFindRecipientTool(ctx),
  },
  {
    key: "send_to_contact",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Nhắn tin thay Boss cho người hoặc nhóm khác",
    description: "Soạn nháp tin gửi thay chủ (có chữ ký trợ lý) cho 1-5 người/nhóm đã từng nhắn với số; chủ duyệt rồi mới gửi",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createSendToContactTool(ctx),
  },
  {
    key: "approve_outbound",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Duyệt gửi thay",
    description: "Gửi (hoặc huỷ) nháp gửi thay sau khi chủ nói \"gửi\" ở tin sau - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createApproveOutboundTool(ctx),
  },
  // [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 — chủ nhắn "dừng / tiếp / huỷ BC-…": điều khiển lần gửi thông báo hàng loạt đang chạy
  {
    key: "broadcast_control",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Dừng / tiếp / huỷ thông báo hàng loạt",
    description: "Tạm dừng, gửi tiếp hoặc huỷ một lần gửi thông báo hàng loạt đang chạy theo mã BC-… - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "action",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createBroadcastControlTool(ctx),
  },
];
