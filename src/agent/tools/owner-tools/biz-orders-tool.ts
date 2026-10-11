// @axis twin-agent-axis@1 tool biz_orders
import { tool } from "ai";
import { z } from "zod";
import { foldVi } from "../../../brain-core/knowledge/bm25.js";
import type { OrderItem } from "../../../brain-core/packs/pack-items.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { mcpFirst } from "./mcp-first.js";
import { asOfLine, money, readOwnerPack } from "./read-owner-pack.js";

/**
 * PHASE-0.87 BC-4 - owner tool `biz_orders` (mode `orders`, pack `orders`: last 50 orders, customer label masked on the
 * site and again on the cell). Filters by status and by a free query over order ref / masked label.
 */
export const BIZ_ORDERS_GATE = { mode: "orders", group: "read" } as const;

export function filterOrders(items: OrderItem[], f: { status?: string; query?: string; limit?: number }): OrderItem[] {
  const status = foldVi(f.status ?? "").trim();
  const q = foldVi(f.query ?? "").trim();
  return items
    .filter((o) => !status || foldVi(o.status).includes(status))
    .filter((o) => !q || foldVi(`${o.order_ref} ${o.customer_label_masked}`).includes(q))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, Math.min(Math.max(f.limit ?? 10, 1), 50));
}

export function createBizOrdersTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description:
      "Xem các đơn hàng gần đây của CHỦ tài khoản (mã đơn, ngày, tổng tiền, trạng thái, khách đã che thông tin). Lọc theo trạng thái hoặc mã đơn/tên khách. Kèm thời điểm dữ liệu (as_of).",
    inputSchema: z.object({
      status: z.string().max(40).optional().describe("Trạng thái cần lọc, vd processing, completed, on-hold, cancelled"),
      query: z.string().max(100).optional().describe("Mã đơn hoặc tên khách cần tìm"),
      limit: z.number().int().min(1).max(50).optional().describe("Số đơn tối đa (mặc định 10)"),
    }),
    execute: async (input) => {
      try {
        const packPath = async () => {
          const r = await readOwnerPack<OrderItem>(ctx.axis, "orders");
          if (r.ok === false) return r;
          const rows = filterOrders(r.items, input);
          if (rows.length === 0) return `Đơn hàng (${asOfLine(r.pack)}): không có đơn nào khớp trong ${r.items.length} đơn gần nhất đã đồng bộ.`;
          const body = rows
            .map((o) => `- #${o.order_ref} · ${o.date.slice(0, 16).replace("T", " ")} · ${money(o.total, o.currency)} · ${o.status} · ${o.items_count} sp${o.customer_label_masked ? ` · ${o.customer_label_masked}` : ""}`)
            .join("\n");
          return `Đơn hàng (${asOfLine(r.pack)}; ${rows.length}/${r.items.length} đơn gần nhất):\n${wrapUntrustedContent(body, "Đơn hàng từ website của chủ")}`;
        };
        // PHASE-0.88 Q88-5: order.status over MCP first (owner/staff), pack copy on any failure (degraded)
        return await mcpFirst({ axis: ctx.axis, key: "biz_orders", args: { ...input }, title: "Đơn hàng", packKind: "orders", fallback: packPath });
      } catch (err) {
        return ketQuaLoi(`Xem đơn hàng lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
