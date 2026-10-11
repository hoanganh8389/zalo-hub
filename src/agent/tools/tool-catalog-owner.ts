// @axis twin-agent-axis@1 block owner_agent
import { ASTRO_SELF_GATE, createAstroSelfTool } from "./owner-tools/astro-self-tool.js";
import { BIZ_CUSTOMER_FIND_GATE, createBizCustomerFindTool } from "./owner-tools/biz-customer-find-tool.js";
import { BIZ_ORDERS_GATE, createBizOrdersTool } from "./owner-tools/biz-orders-tool.js";
import { BIZ_SALES_GATE, createBizSalesTool } from "./owner-tools/biz-sales-tool.js";
import { BIZ_STOCK_GATE, createBizStockTool } from "./owner-tools/biz-stock-tool.js";
import { createNotebookRememberTool, NOTEBOOK_REMEMBER_GATE } from "./owner-tools/notebook-remember-tool.js";
import { createNotebookSearchTool, NOTEBOOK_SEARCH_GATE, notebookScopes } from "./owner-tools/notebook-search-tool.js";
import { createRequestDeepAnalysisTool, REQUEST_DEEP_ANALYSIS_GATE } from "./owner-tools/request-deep-analysis-tool.js";
import type { ToolDefinition } from "./tool-catalog-types.js";

/**
 * PHASE-0.87 - tools of the Owner Agent block (owner-agent-block@1 §3). Each declares its `mode`: `listAvailableTools`
 * adds it only for `role === "owner"` with that mode granted (agent-mode-access@1) and not excluded by the tenant's plan
 * (snapshot `owner_agent.<mode>`). Never in scheduled turns. Wave 1: notebook (BC-5 BM25, BC-14). Wave 2 (BC-4): data
 * tools over the projection packs - they answer from the cell copy, never call the site.
 */
const ownerRead = { runsInScheduledTurn: false } as const;

export const OWNER_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    // BC-16 (D87-TOOL): một tool, scope mine (mode notebook của chủ/nhân sự) | shop (tri thức Guru, mọi vai) - không gắn
    // một mode: cổng là notebookScopes() (mine vẫn đi qua mode notebook + gói owner_agent.notebook)
    key: "notebook_search",
    label: "Tra sổ ghi chú / tài liệu shop",
    description: "Tìm trong sổ ghi chú theo ngày của chính người hỏi (chủ/nhân sự) hoặc trong tài liệu tri thức của shop",
    group: NOTEBOOK_SEARCH_GATE.group,
    ...ownerRead,
    turnAvailable: (t) => notebookScopes(t).length > 0,
    build: (ctx) => createNotebookSearchTool(ctx),
  },
  {
    key: "notebook_remember",
    label: "Ghi nhớ vào sổ ghi chú",
    description: "Lưu điều người hỏi nhờ nhớ vào sổ ghi chú hôm nay của chính họ (chỉ chat riêng, người được cấp sổ ghi chú)",
    ...NOTEBOOK_REMEMBER_GATE,
    ...ownerRead,
    axisAvailable: (axis) => axis.capture.remember,
    build: (ctx) => createNotebookRememberTool(ctx),
  },
  {
    key: "biz_sales",
    label: "Doanh số",
    description: "Số đơn, doanh thu, hoàn tiền, sản phẩm bán chạy theo kỳ (chỉ chat riêng, người được cấp quyền xem doanh số)",
    ...BIZ_SALES_GATE,
    ...ownerRead,
    build: (ctx) => createBizSalesTool(ctx),
  },
  {
    key: "biz_orders",
    label: "Đơn hàng gần đây",
    description: "50 đơn gần nhất, lọc theo trạng thái/mã đơn (chỉ chat riêng, người được cấp quyền xem đơn hàng)",
    ...BIZ_ORDERS_GATE,
    ...ownerRead,
    build: (ctx) => createBizOrdersTool(ctx),
  },
  {
    key: "biz_customer_find",
    label: "Tìm khách hàng",
    description: "Tìm khách theo tên/3 số cuối SĐT, khách mua nhiều nhất (SĐT đã che; chỉ chat riêng, người được cấp quyền xem khách)",
    ...BIZ_CUSTOMER_FIND_GATE,
    ...ownerRead,
    build: (ctx) => createBizCustomerFindTool(ctx),
  },
  {
    key: "biz_stock",
    label: "Tồn kho sắp hết",
    description: "Sản phẩm sắp hết/đã hết hàng (chỉ chat riêng, người được cấp quyền xem tồn kho)",
    ...BIZ_STOCK_GATE,
    ...ownerRead,
    build: (ctx) => createBizStockTool(ctx),
  },
  {
    key: "astro_self",
    label: "Lá số của chính người hỏi",
    description: "Bản đồ sao gốc + vận hạn của chính người hỏi (chỉ chat riêng)",
    ...ASTRO_SELF_GATE,
    ...ownerRead,
    build: (ctx) => createAstroSelfTool(ctx),
  },
  {
    key: "request_deep_analysis",
    label: "Phân tích sâu (chạy nền)",
    description: "Gửi câu hỏi lớn sang phân tích nhiều góc nhìn trên website; kết quả gửi lại sau (chỉ chat riêng, người được cấp quyền phân tích sâu)",
    ...REQUEST_DEEP_ANALYSIS_GATE,
    ...ownerRead,
    // W2-8: kết quả phân tích sâu gửi về chat của CHỦ - nhân sự không có tool này dù được cấp mode
    ownerOnly: true,
    build: (ctx) => createRequestDeepAnalysisTool(ctx),
  },
];
