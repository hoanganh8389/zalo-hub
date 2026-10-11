// @axis twin-agent-axis@1 tool biz_customer_find
import { tool } from "ai";
import { z } from "zod";
import { foldVi } from "../../../brain-core/knowledge/bm25.js";
import type { CustomerItem } from "../../../brain-core/packs/pack-items.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { mcpFirst } from "./mcp-first.js";
import { asOfLine, money, readOwnerPack } from "./read-owner-pack.js";

/**
 * PHASE-0.87 BC-4 - owner tool `biz_customer_find` (mode `customers`, pack `customers`: top 200 contacts, phone masked
 * to the last 3 digits). Finds by name (accent-insensitive), by the last digits of a phone, or lists top spenders /
 * most recent. Never reveals more than the pack holds - the cell never had the full phone.
 */
export const BIZ_CUSTOMER_FIND_GATE = { mode: "customers", group: "read" } as const;

export type CustomerSort = "top_spent" | "recent_order" | "recent_contact";

export function findCustomers(items: CustomerItem[], f: { query?: string; sort?: CustomerSort; limit?: number }): CustomerItem[] {
  const raw = (f.query ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  const q = foldVi(raw);
  const hit = (c: CustomerItem): boolean => {
    if (!raw) return true;
    if (digits.length >= 3 && digits.length === raw.replace(/[\s.+-]/g, "").length) return c.phone_masked.endsWith(digits.slice(-3));
    return foldVi(`${c.name} ${c.contact_ref} ${c.crm_stage}`).includes(q);
  };
  const key: Record<CustomerSort, (c: CustomerItem) => string | number> = {
    top_spent: (c) => c.total_spent,
    recent_order: (c) => c.last_order_at,
    recent_contact: (c) => c.last_contact_at,
  };
  const k = key[f.sort ?? "top_spent"];
  return items
    .filter(hit)
    .sort((a, b) => {
      const x = k(a);
      const y = k(b);
      return typeof x === "number" && typeof y === "number" ? y - x : String(y).localeCompare(String(x));
    })
    .slice(0, Math.min(Math.max(f.limit ?? 10, 1), 30));
}

export function createBizCustomerFindTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description:
      "Tìm khách hàng của CHỦ tài khoản theo tên hoặc 3 số cuối điện thoại, hoặc xem khách mua nhiều nhất / mua gần nhất. Số điện thoại luôn bị che (chỉ 3 số cuối). Kèm thời điểm dữ liệu (as_of).",
    inputSchema: z.object({
      query: z.string().max(100).optional().describe("Tên khách hoặc các số cuối điện thoại; bỏ trống để xem danh sách"),
      sort: z.enum(["top_spent", "recent_order", "recent_contact"]).optional().describe("Sắp xếp: chi tiêu nhiều nhất (mặc định), đơn gần nhất, liên hệ gần nhất"),
      limit: z.number().int().min(1).max(30).optional(),
    }),
    execute: async (input) => {
      try {
        const packPath = async () => {
          const r = await readOwnerPack<CustomerItem>(ctx.axis, "customers");
          if (r.ok === false) return r;
          const rows = findCustomers(r.items, input);
          if (rows.length === 0) return `Khách hàng (${asOfLine(r.pack)}): không thấy khách nào khớp trong ${r.items.length} khách đã đồng bộ.`;
          const body = rows
            .map(
              (c) =>
                `- ${c.name || "(không tên)"}${c.phone_masked ? ` · SĐT ${c.phone_masked}` : ""} · ${c.orders} đơn · ${money(c.total_spent, "VND")}` +
                `${c.last_order_at ? ` · mua gần nhất ${c.last_order_at.slice(0, 10)}` : ""}${c.crm_stage ? ` · ${c.crm_stage}` : ""}`,
            )
            .join("\n");
          return `Khách hàng (${asOfLine(r.pack)}):\n${wrapUntrustedContent(body, "Khách hàng từ CRM/website của chủ")}`;
        };
        // PHASE-0.88 Q88-5: crm.customer.lookup over MCP first (owner/staff), pack copy on any failure (degraded)
        return await mcpFirst({ axis: ctx.axis, key: "biz_customer_find", args: { ...input }, title: "Khách hàng", packKind: "customers", fallback: packPath });
      } catch (err) {
        return ketQuaLoi(`Tìm khách hàng lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
