// @axis twin-agent-axis@1 tool biz_stock
import { tool } from "ai";
import { z } from "zod";
import { foldVi } from "../../../brain-core/knowledge/bm25.js";
import type { StockItem } from "../../../brain-core/packs/pack-items.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { mcpFirst } from "./mcp-first.js";
import { asOfLine, readOwnerPack } from "./read-owner-pack.js";

/**
 * PHASE-0.87 BC-4 - owner tool `biz_stock` (mode `stock`, pack `stock`: products that are low or out of stock). A product
 * missing from the pack is NOT "out of stock" - the pack only lists the low/out ones, the tool says so.
 */
export const BIZ_STOCK_GATE = { mode: "stock", group: "read" } as const;

export function filterStock(items: StockItem[], f: { status?: "low" | "out" | "all"; query?: string }): StockItem[] {
  const q = foldVi(f.query ?? "").trim();
  return items
    .filter((s) => !f.status || f.status === "all" || s.status === f.status)
    .filter((s) => !q || foldVi(s.name).includes(q))
    .sort((a, b) => (a.status === b.status ? a.stock_qty - b.stock_qty : a.status === "out" ? -1 : 1))
    .slice(0, 50);
}

export function createBizStockTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description:
      "Xem sản phẩm SẮP HẾT hoặc ĐÃ HẾT hàng của CHỦ tài khoản, lọc theo tên. Danh sách chỉ gồm sản phẩm tồn thấp/hết; kèm thời điểm dữ liệu (as_of).",
    inputSchema: z.object({
      status: z.enum(["low", "out", "all"]).optional().describe("low = sắp hết, out = đã hết, all = cả hai (mặc định)"),
      query: z.string().max(100).optional().describe("Tên sản phẩm cần xem"),
    }),
    execute: async (input) => {
      try {
        const packPath = async () => {
          const r = await readOwnerPack<StockItem>(ctx.axis, "stock");
          if (r.ok === false) return r;
          const rows = filterStock(r.items, input);
          const note = "(Danh sách chỉ có sản phẩm tồn thấp hoặc đã hết; sản phẩm không có tên ở đây là còn hàng bình thường hoặc không quản lý tồn kho.)";
          if (rows.length === 0) return `Tồn kho (${asOfLine(r.pack)}): không có sản phẩm nào khớp. ${note}`;
          const body = rows.map((s) => `- ${s.name}: ${s.status === "out" ? "HẾT HÀNG" : `còn ${s.stock_qty}`}`).join("\n");
          return `Tồn kho (${asOfLine(r.pack)}) ${note}\n${wrapUntrustedContent(body, "Tồn kho từ website của chủ")}`;
        };
        // PHASE-0.88 Q88-5: inventory.check over MCP first (owner/staff), pack copy on any failure (degraded)
        return await mcpFirst({ axis: ctx.axis, key: "biz_stock", args: { ...input }, title: "Tồn kho", packKind: "stock", fallback: packPath });
      } catch (err) {
        return ketQuaLoi(`Xem tồn kho lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
