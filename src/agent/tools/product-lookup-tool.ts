// @mcp bizcity-mcp-standard@1 cell-client
import { tool } from "ai";
import { z } from "zod";
import { foldVi } from "../../brain-core/knowledge/bm25.js";
import { resolveResource, type ResourceTurn } from "../../brain-core/mcp/resources.js";
import { buildResourceUri } from "../../brain-core/mcp/resource-uri.js";
import type { CatalogItem } from "../../brain-core/packs/pack-items.js";
import { asOfWithLocal } from "./as-of-local.js"; // [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] giờ địa phương cạnh as_of (UTC)
import { money } from "./owner-tools/read-owner-pack.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

/**
 * PHASE-0.88 L2-6 (doc 20 §5: "Khách hỏi giá ⇒ trả từ gói, không qua notebook") - base tool `product_lookup`: name,
 * price, stock label and link of the shop's products, read ONLY from the cell copy of pack `catalog`
 * (`bizcity://product/catalog`, audience base) through `resolveResource(..., { cacheOnly: true })`. Every role gets it
 * (customers included) when the number has a catalog copy; it never calls the Hub or the site, on any turn.
 */

export const PRODUCT_LOOKUP_MAX = 8;

const STOCK_TEXT: Record<CatalogItem["stock"], string> = { instock: "còn hàng", low: "sắp hết hàng", out: "hết hàng" };

/** Products matching the words of `query` (accent-insensitive, every word must appear), or the given id. Pure. */
export function matchCatalog(items: CatalogItem[], f: { query?: string; product_id?: number }): CatalogItem[] {
  if (f.product_id) return items.filter((p) => p.id === f.product_id);
  const words = foldVi(f.query ?? "").split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return items.slice(0, PRODUCT_LOOKUP_MAX);
  const scored = items
    .map((p) => {
      const name = foldVi(p.name);
      const all = `${name} ${foldVi(p.short_description)}`;
      const hit = words.filter((w) => all.includes(w)).length;
      return { p, hit, inName: words.filter((w) => name.includes(w)).length };
    })
    .filter((x) => x.hit === words.length)
    .sort((a, b) => b.inName - a.inName || a.p.name.length - b.p.name.length);
  return scored.slice(0, PRODUCT_LOOKUP_MAX).map((x) => x.p);
}

export function productLine(p: CatalogItem): string {
  const price = p.price > 0 ? money(p.price, p.currency) : "chưa niêm yết giá (mời khách liên hệ shop)";
  const desc = p.short_description.trim() ? `\n  ${p.short_description.trim()}` : "";
  const link = p.permalink ? `\n  ${p.permalink}` : "";
  return `- ${p.name}: ${price} · ${STOCK_TEXT[p.stock]} (${buildResourceUri({ type: "product", productId: p.id })})${desc}${link}`;
}

/** Facts of the turn for the resolver: the axis when there is one, else a customer turn of this number */
function turnOf(ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "account">>): ResourceTurn | null {
  if (ctx.axis) return ctx.axis;
  const tenantId = ctx.account?.tenantId ?? 0;
  const accountId = ctx.account?.id ?? "";
  if (tenantId <= 0 || !accountId) return null;
  return { role: "customer", modes: [], userHash: "", traceId: "", tenantId, accountId };
}

export function createProductLookupTool(ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "account">>) {
  return tool({
    description:
      "Tra giá, tình trạng còn hàng và link của sản phẩm trong danh mục của shop (dữ liệu đồng bộ từ website, kèm thời điểm as_of). Dùng khi khách hỏi giá hoặc còn hàng.",
    inputSchema: z.object({
      query: z.string().max(120).optional().describe("Tên (hoặc vài chữ trong tên) sản phẩm cần tra"),
      product_id: z.number().int().positive().optional().describe("Mã sản phẩm nếu đã biết"),
    }),
    execute: async (input) => {
      try {
        const turn = turnOf(ctx);
        if (!turn) return ketQuaLoi("Số này chưa có danh mục sản phẩm trên máy chủ trả lời.");
        const r = await resolveResource(buildResourceUri({ type: "product_catalog" }), turn, { cacheOnly: true });
        if (!r.ok) return ketQuaLoi("Danh mục sản phẩm của shop chưa được đồng bộ về máy chủ trả lời - nói thật là chưa tra được giá, không đoán.");
        let items: CatalogItem[] = [];
        try {
          const j = JSON.parse(r.text) as { items?: unknown };
          items = Array.isArray(j.items) ? (j.items as CatalogItem[]) : [];
        } catch {
          items = [];
        }
        const rows = matchCatalog(items, input);
        const asOf = asOfWithLocal(r.as_of);
        if (rows.length === 0) {
          return `Danh mục sản phẩm (as_of ${asOf}) không có sản phẩm nào khớp "${input.query ?? input.product_id ?? ""}" - nói thật là chưa có thông tin giá của sản phẩm này, không đoán.`;
        }
        return `Danh mục sản phẩm của shop (as_of ${asOf}):\n${wrapUntrustedContent(rows.map(productLine).join("\n"), "Danh mục sản phẩm từ website của shop")}`;
      } catch (err) {
        return ketQuaLoi(`Tra danh mục sản phẩm lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
