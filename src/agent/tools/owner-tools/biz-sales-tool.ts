// @axis twin-agent-axis@1 tool biz_sales
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";
import type { SalesItem, SalesPeriodItem, SalesTopProductItem } from "../../../brain-core/packs/pack-items.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { wrapUntrustedContent } from "../wrap-untrusted-content.js";
import { mcpFirst } from "./mcp-first.js";
import { asOfLine, money, readOwnerPack } from "./read-owner-pack.js";

/**
 * PHASE-0.87 BC-4 - owner tool `biz_sales` (mode `sales`, pack `sales`: 90 day rows + 12 month rows + top 20 products,
 * projection-pack@1 §5). Answers in ms from the cell copy; no call to the site. Ranges are computed in the bot's time
 * zone; a range the pack does not cover is said plainly (never extrapolated).
 */
export const BIZ_SALES_GATE = { mode: "sales", group: "read" } as const;

export const SALES_RANGES = ["today", "yesterday", "last_7_days", "last_30_days", "this_month", "last_month", "last_12_months", "custom"] as const;
export type SalesRange = (typeof SALES_RANGES)[number];

const MAX_ROWS = 31;

/** YYYY-MM-DD of `d` in `tz` */
export function dayInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function shiftDay(day: string, delta: number): string {
  const t = Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export type SalesWindow = { grain: "day" | "month"; from: string; to: string; label: string };

export function salesWindow(range: SalesRange, today: string, custom?: { from?: string; to?: string }): SalesWindow | null {
  const month = today.slice(0, 7);
  switch (range) {
    case "today":
      return { grain: "day", from: today, to: today, label: `hôm nay ${today}` };
    case "yesterday": {
      const y = shiftDay(today, -1);
      return { grain: "day", from: y, to: y, label: `hôm qua ${y}` };
    }
    case "last_7_days":
      return { grain: "day", from: shiftDay(today, -6), to: today, label: `7 ngày ${shiftDay(today, -6)} → ${today}` };
    case "last_30_days":
      return { grain: "day", from: shiftDay(today, -29), to: today, label: `30 ngày ${shiftDay(today, -29)} → ${today}` };
    case "this_month":
      return { grain: "month", from: month, to: month, label: `tháng ${month} (tới ${today})` };
    case "last_month": {
      const m = shiftMonth(month, -1);
      return { grain: "month", from: m, to: m, label: `tháng ${m}` };
    }
    case "last_12_months":
      return { grain: "month", from: shiftMonth(month, -11), to: month, label: `12 tháng ${shiftMonth(month, -11)} → ${month}` };
    case "custom": {
      const f = custom?.from ?? "";
      const t = custom?.to ?? f;
      const day = /^\d{4}-\d{2}-\d{2}$/;
      const mon = /^\d{4}-\d{2}$/;
      if (day.test(f) && day.test(t)) return f <= t ? { grain: "day", from: f, to: t, label: `${f} → ${t}` } : null;
      if (mon.test(f) && mon.test(t)) return f <= t ? { grain: "month", from: f, to: t, label: `tháng ${f} → ${t}` } : null;
      return null;
    }
  }
}

export type SalesSummary = {
  window: SalesWindow;
  rows: SalesPeriodItem[];
  total: { order_count: number; paid_count: number; gross: number; net: number; refunds: number; aov: number };
  currency: string;
  /** earliest/latest date of the pack at that grain - to say what is NOT covered */
  coverage: { from: string; to: string } | null;
  top: SalesTopProductItem[];
};

export function summarizeSales(items: SalesItem[], w: SalesWindow): SalesSummary {
  const all = items.filter((i): i is SalesPeriodItem => i.row === "period" && i.grain === w.grain).sort((a, b) => a.date.localeCompare(b.date));
  const rows = all.filter((r) => r.date >= w.from && r.date <= w.to);
  const sum = (k: "order_count" | "paid_count" | "gross" | "net" | "refunds") => rows.reduce((s, r) => s + r[k], 0);
  const paid = sum("paid_count");
  const net = sum("net");
  return {
    window: w,
    rows,
    total: { order_count: sum("order_count"), paid_count: paid, gross: sum("gross"), net, refunds: sum("refunds"), aov: paid > 0 ? Math.round(net / paid) : 0 },
    currency: rows[0]?.currency ?? all[0]?.currency ?? "VND",
    coverage: all.length > 0 ? { from: all[0]!.date, to: all[all.length - 1]!.date } : null,
    top: items.filter((i): i is SalesTopProductItem => i.row === "top_product").sort((a, b) => b.gross - a.gross),
  };
}

export function formatSales(s: SalesSummary, withTop: boolean): string {
  const c = s.currency;
  const lines = [
    `Doanh số ${s.window.label}: ${s.total.order_count} đơn (${s.total.paid_count} đã thanh toán), doanh thu gộp ${money(s.total.gross, c)}, thực thu ${money(s.total.net, c)}, hoàn ${money(s.total.refunds, c)}, giá trị TB/đơn ${money(s.total.aov, c)}.`,
  ];
  if (s.coverage && (s.window.from < s.coverage.from || s.window.to > s.coverage.to)) {
    lines.push(`Lưu ý: dữ liệu ${s.window.grain === "day" ? "theo ngày" : "theo tháng"} chỉ có từ ${s.coverage.from} tới ${s.coverage.to} - phần ngoài khoảng này không có số, đừng suy đoán.`);
  }
  if (s.rows.length > 1) {
    const shown = s.rows.slice(-MAX_ROWS);
    lines.push("Chi tiết:");
    for (const r of shown) lines.push(`- ${r.date}: ${r.order_count} đơn, thực thu ${money(r.net, c)}`);
    if (s.rows.length > shown.length) lines.push(`(đã ẩn ${s.rows.length - shown.length} dòng cũ hơn)`);
  }
  if (withTop && s.top.length > 0) {
    lines.push("Sản phẩm bán chạy (theo doanh thu trong kỳ website tính sẵn):");
    for (const p of s.top.slice(0, 10)) lines.push(`- ${p.name}: ${p.qty} sp, ${money(p.gross, p.currency)}`);
  }
  return lines.join("\n");
}

/** PHASE-0.88: day range of a window for `sales.summary` {from,to} (YYYY-MM-DD); a month grain covers whole months, capped at today */
export function salesDayRange(w: SalesWindow, today: string): { from: string; to: string } {
  if (w.grain === "day") return { from: w.from, to: w.to };
  const [y, m] = w.to.split("-").map(Number);
  const last = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
  return { from: `${w.from}-01`, to: last > today ? today : last };
}

export function createBizSalesTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description:
      "Xem doanh số bán hàng của CHỦ tài khoản (số đơn, doanh thu, hoàn tiền, sản phẩm bán chạy) theo khoảng thời gian. Số liệu lấy từ bản đồng bộ của website, kèm thời điểm dữ liệu (as_of).",
    inputSchema: z.object({
      range: z.enum(SALES_RANGES).describe("Khoảng thời gian; custom thì điền from/to (YYYY-MM-DD cho ngày, YYYY-MM cho tháng)"),
      from: z.string().max(10).optional(),
      to: z.string().max(10).optional(),
      top_products: z.boolean().optional().describe("Kèm danh sách sản phẩm bán chạy"),
    }),
    execute: async ({ range, from, to, top_products }) => {
      try {
        const today = dayInTz(new Date(), botTimeZone());
        const w = salesWindow(range, today, { from, to });
        if (!w) return ketQuaLoi("Khoảng thời gian custom không hợp lệ: from/to phải cùng dạng YYYY-MM-DD hoặc YYYY-MM và from ≤ to.");
        const packPath = async () => {
          const r = await readOwnerPack<SalesItem>(ctx.axis, "sales");
          if (r.ok === false) return r;
          const body = formatSales(summarizeSales(r.items, w), top_products === true);
          return `Doanh số (${asOfLine(r.pack)}):\n${wrapUntrustedContent(body, "Dữ liệu doanh số từ website của chủ")}`;
        };
        // PHASE-0.88 Q88-5: sales.summary over MCP first (owner/staff), the pack copy on any failure (degraded)
        return await mcpFirst({
          axis: ctx.axis,
          key: "biz_sales",
          args: { ...salesDayRange(w, today), top_products: top_products === true ? true : undefined },
          title: `Doanh số ${w.label}`,
          packKind: "sales",
          fallback: packPath,
        });
      } catch (err) {
        return ketQuaLoi(`Xem doanh số lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
