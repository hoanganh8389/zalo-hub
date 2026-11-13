// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1/CT2 — nhóm "hợp đồng mẫu" của catalog tool.
import { createComposeContractTool, createListContractTemplatesTool, createSaveContractTemplateTool } from "./owner-tools/contract-template-tools.js";
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * PHASE-0.120 doc 70 - cả ba: chỉ CHỦ nhắn riêng (`ownerGate: "owner_dm"`, cùng cổng với find_recipient / list_threads), chỉ phiên Zalo (file mẫu nằm trong kho file của chat),
 * KHÔNG chạy trong lượt theo lịch. Không có tool gửi cho khách ở đây: gửi luôn qua `send_to_contact` của 0.120 (một cửa gửi, R2, nháp → duyệt).
 */
export const CONTRACT_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "save_contract_template",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Lưu hợp đồng mẫu",
    description: "Lưu một file Word (.docx) chủ vừa gửi làm hợp đồng mẫu: chốt các trường thay đổi theo từng khách - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createSaveContractTemplateTool(ctx),
  },
  {
    key: "list_contract_templates",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Xem các hợp đồng mẫu",
    description: "Liệt kê hợp đồng mẫu đã lưu và các trường cần điền - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "read",
    keTrongKhaNang: false,
    runsInScheduledTurn: false,
    build: (ctx) => createListContractTemplatesTool(ctx),
  },
  {
    key: "compose_contract",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Soạn hợp đồng cho khách mới",
    description: "Soạn hợp đồng cho khách mới từ hợp đồng mẫu (giữ điều khoản và định dạng, tính tiền và bằng chữ), gửi file cho chủ xem trước - chỉ chủ tài khoản, chỉ trong chat riêng",
    group: "action",
    runsInScheduledTurn: false,
    build: (ctx) => createComposeContractTool(ctx),
  },
];
