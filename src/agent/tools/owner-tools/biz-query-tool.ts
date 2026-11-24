// [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — CORE_TOOLSET=on: `biz_query(kind)` thay biz_sales · biz_orders · biz_customer_find · biz_stock.
// Quyền chỉ BỚT: `kind` chỉ gồm các tool cũ mà người của lượt còn qua đủ cổng (mode site cấp, gói, tắt ở số / Guru / người) — `ctx.coreMergedOk`.
// @axis twin-agent-axis@1 tool biz_query
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { BIZ_QUERY_KINDS, type BizQueryKind } from "../core-toolset.js";
import { createBizSalesTool, SALES_RANGES } from "./biz-sales-tool.js";
import { createBizOrdersTool } from "./biz-orders-tool.js";
import { createBizCustomerFindTool } from "./biz-customer-find-tool.js";
import { createBizStockTool } from "./biz-stock-tool.js";

type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };
type Chay = { execute: (i: unknown, o: ExecOpts) => Promise<unknown> };

const MO_TA: Record<BizQueryKind, string> = {
  sales: "sales = doanh số (số đơn, doanh thu, hoàn tiền, bán chạy) theo range",
  orders: "orders = đơn gần đây, lọc status / query (mã đơn, tên khách)",
  customers: "customers = tìm khách theo tên / số cuối điện thoại, hoặc khách mua nhiều nhất (sort)",
  stock: "stock = sản phẩm sắp hết / đã hết (status low|out|all)",
};
const STOCK_STATUS = new Set(["low", "out", "all"]);

/** các kind người của lượt được dùng, theo thứ tự cố định */
export function bizQueryKinds(ok: ReadonlySet<string> | undefined): BizQueryKind[] {
  return (Object.keys(BIZ_QUERY_KINDS) as BizQueryKind[]).filter((k) => ok?.has(BIZ_QUERY_KINDS[k]) === true);
}

export function createBizQueryTool(ctx: ToolContext) {
  const kinds = bizQueryKinds(ctx.coreMergedOk);
  // Tool không bao giờ vào schema khi kinds rỗng (cổng ở listAvailableTools); giá trị dự phòng chỉ để schema hợp lệ
  const enumKinds = (kinds.length ? kinds : ["sales"]) as [BizQueryKind, ...BizQueryKind[]];
  return tool({
    description:
      "Số liệu kinh doanh của CHỦ tài khoản, lấy từ bản đồng bộ của website, kèm thời điểm dữ liệu (as_of). Chọn kind: " +
      enumKinds.map((k) => MO_TA[k]).join("; ") +
      ". Số điện thoại khách luôn bị che.",
    inputSchema: z.object({
      kind: z.enum(enumKinds),
      range: z.enum(SALES_RANGES).optional().describe("Chỉ kind sales (bắt buộc với sales); custom thì điền from/to"),
      from: z.string().max(10).optional().describe("kind sales, range custom: YYYY-MM-DD hoặc YYYY-MM"),
      to: z.string().max(10).optional(),
      top_products: z.boolean().optional().describe("kind sales: kèm sản phẩm bán chạy"),
      status: z.string().max(40).optional().describe("kind orders: trạng thái đơn (processing, completed…); kind stock: low | out | all"),
      query: z.string().max(100).optional().describe("kind orders: mã đơn / tên khách; customers: tên / số cuối điện thoại; stock: tên sản phẩm"),
      sort: z.enum(["top_spent", "recent_order", "recent_contact"]).optional().describe("Chỉ kind customers"),
      limit: z.number().int().min(1).max(50).optional().describe("Số dòng tối đa (orders ≤ 50, customers ≤ 30)"),
    }),
    execute: async (input, opts: ExecOpts) => {
      const { kind } = input;
      if (!kinds.includes(kind)) return ketQuaLoi(`Người đang hỏi không có quyền xem "${kind}". Nói với người dùng như vậy.`);
      if (kind === "sales") {
        if (!input.range) return ketQuaLoi("kind sales cần range (vd today, last_7_days, this_month).");
        const t = createBizSalesTool(ctx) as unknown as Chay;
        return t.execute({ range: input.range, from: input.from, to: input.to, top_products: input.top_products }, opts);
      }
      if (kind === "orders") {
        const t = createBizOrdersTool(ctx) as unknown as Chay;
        return t.execute({ status: input.status, query: input.query, limit: input.limit }, opts);
      }
      if (kind === "customers") {
        const t = createBizCustomerFindTool(ctx) as unknown as Chay;
        return t.execute({ query: input.query, sort: input.sort, limit: input.limit ? Math.min(input.limit, 30) : undefined }, opts);
      }
      if (input.status && !STOCK_STATUS.has(input.status)) return ketQuaLoi("kind stock: status chỉ nhận low, out hoặc all.");
      const t = createBizStockTool(ctx) as unknown as Chay;
      return t.execute({ status: input.status as "low" | "out" | "all" | undefined, query: input.query }, opts);
    },
  });
}
