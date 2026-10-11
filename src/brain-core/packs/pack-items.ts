// @axis twin-agent-axis@1 pack owner_knowledge,notebook_meta,sales,orders,customers,stock,astro_self,catalog
import type { NotebookMetaItem, OwnerKnowledgeItem, PackKind } from "./store.js";

/**
 * PHASE-0.87 BC-3/BC-4 - item shapes of every owner pack kind (projection-pack@1 §5) and the cleaner the sync runs on
 * each pulled page before storing. The site owns the data; the cell keeps only the listed fields, clipped, so a
 * misbehaving exporter can never grow a pack with extra columns. Customers are re-masked here (defence in depth for
 * §6.3): whatever the site sent, a phone keeps at most its last 3 digits and no email/address field survives.
 */

export type SalesPeriodItem = {
  row: "period";
  grain: "day" | "month";
  /** day: YYYY-MM-DD · month: YYYY-MM */
  date: string;
  order_count: number;
  paid_count: number;
  gross: number;
  net: number;
  refunds: number;
  aov: number;
  currency: string;
};
export type SalesTopProductItem = { row: "top_product"; product_id: number; name: string; qty: number; gross: number; currency: string };
export type SalesItem = SalesPeriodItem | SalesTopProductItem;

export type OrderItem = {
  order_ref: string;
  date: string;
  total: number;
  currency: string;
  status: string;
  customer_label_masked: string;
  items_count: number;
};

export type CustomerItem = {
  contact_ref: string;
  name: string;
  phone_masked: string;
  orders: number;
  total_spent: number;
  last_order_at: string;
  crm_stage: string;
  last_contact_at: string;
};

export type StockItem = { product_id: number; name: string; stock_qty: number; status: "low" | "out" };

export type AstroSelfItem = {
  profile_ref: string;
  natal_summary: string;
  periods: { from: string; to: string; highlights: string }[];
};

/**
 * PHASE-0.88 L2-6 - one product of the public catalog (`bizcity://product/{id}`, audience base): only facts a customer may
 * hear. `stock` is a label, never a quantity. Price 0 = no listed price (the tool says "liên hệ", never "0đ").
 */
export type CatalogItem = {
  id: number;
  name: string;
  price: number;
  currency: string;
  stock: "instock" | "low" | "out";
  short_description: string;
  permalink: string;
};

const STOCK_LABELS: Record<string, CatalogItem["stock"]> = { instock: "instock", in_stock: "instock", low: "low", out: "out", outofstock: "out", out_of_stock: "out" };

type O = Record<string, unknown>;
const str = (v: unknown, max: number): string => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, max);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * Phone → "…" + last 3 digits. An already-masked value ("…678", "***678", "xxx678") keeps its last 3 digits; a bare run
 * of 1-3 digits is not a phone and is dropped. Idempotent: maskPhone(maskPhone(x)) === maskPhone(x).
 */
export function maskPhone(v: unknown): string {
  const s = str(v, 40).trim();
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 4) return `…${digits.slice(-3)}`;
  return /^[…*xX.]+\s*\d{1,3}$/.test(s) ? `…${digits}` : "";
}

/** A label that must not carry a phone/email: digits runs of 4+ collapse to the masked form, emails are dropped */
export function maskLabel(v: unknown, max = 120): string {
  return str(v, max * 2)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "")
    .replace(/\+?\d[\d .-]{3,}\d/g, (m) => maskPhone(m))
    .trim()
    .slice(0, max);
}

function cleanOne(kind: PackKind, o: O): unknown | null {
  switch (kind) {
    case "owner_knowledge": {
      if (typeof o.chunk_id !== "string" || typeof o.text !== "string") return null;
      const row: OwnerKnowledgeItem = {
        chunk_id: o.chunk_id.slice(0, 64),
        notebook_id: num(o.notebook_id),
        source_id: num(o.source_id),
        source_title: str(o.source_title, 255),
        text: o.text.slice(0, 4000),
        hash: str(o.hash, 80),
        updated_at: str(o.updated_at, 40),
      };
      return row;
    }
    case "notebook_meta": {
      const id = Number(o.notebook_id);
      if (!Number.isInteger(id) || id <= 0) return null;
      const row: NotebookMetaItem = {
        notebook_id: id,
        title: str(o.title, 255),
        day_key: str(o.day_key, 16),
        workspace_id: str(o.workspace_id, 100),
        source_count: num(o.source_count),
        updated_at: str(o.updated_at, 40),
      };
      return row;
    }
    case "sales": {
      const currency = str(o.currency, 8) || "VND";
      if (o.row === "top_product" || (o.row === undefined && o.product_id !== undefined && o.grain === undefined)) {
        const id = Number(o.product_id);
        if (!Number.isInteger(id) || id <= 0) return null;
        const row: SalesTopProductItem = { row: "top_product", product_id: id, name: str(o.name, 200), qty: num(o.qty), gross: num(o.gross), currency };
        return row;
      }
      const grain = o.grain === "month" ? "month" : o.grain === "day" ? "day" : null;
      const date = str(o.date, 10);
      if (!grain || !(grain === "day" ? DAY_RE : MONTH_RE).test(date)) return null;
      const row: SalesPeriodItem = {
        row: "period",
        grain,
        date,
        order_count: num(o.order_count),
        paid_count: num(o.paid_count),
        gross: num(o.gross),
        net: num(o.net),
        refunds: num(o.refunds),
        aov: num(o.aov),
        currency,
      };
      return row;
    }
    case "orders": {
      const ref = str(o.order_ref, 40);
      if (!ref) return null;
      const row: OrderItem = {
        order_ref: ref,
        date: str(o.date, 40),
        total: num(o.total),
        currency: str(o.currency, 8) || "VND",
        status: str(o.status, 40),
        customer_label_masked: maskLabel(o.customer_label_masked),
        items_count: num(o.items_count),
      };
      return row;
    }
    case "customers": {
      const ref = str(o.contact_ref, 64);
      if (!ref) return null;
      const row: CustomerItem = {
        contact_ref: ref,
        name: maskLabel(o.name),
        phone_masked: maskPhone(o.phone_masked),
        orders: num(o.orders),
        total_spent: num(o.total_spent),
        last_order_at: str(o.last_order_at, 40),
        crm_stage: str(o.crm_stage, 60),
        last_contact_at: str(o.last_contact_at, 40),
      };
      return row;
    }
    case "stock": {
      const id = Number(o.product_id);
      const status = o.status === "out" ? "out" : o.status === "low" ? "low" : null;
      if (!Number.isInteger(id) || id <= 0 || !status) return null;
      const row: StockItem = { product_id: id, name: str(o.name, 200), stock_qty: num(o.stock_qty), status };
      return row;
    }
    case "astro_self": {
      const summary = str(o.natal_summary, 6000);
      if (!summary) return null;
      const periods = (Array.isArray(o.periods) ? o.periods : [])
        .slice(0, 60)
        .filter((p): p is O => !!p && typeof p === "object")
        .map((p) => ({ from: str(p.from, 10), to: str(p.to, 10), highlights: str(p.highlights, 2000) }))
        .filter((p) => DAY_RE.test(p.from) && DAY_RE.test(p.to));
      const row: AstroSelfItem = { profile_ref: str(o.profile_ref, 64), natal_summary: summary, periods };
      return row;
    }
    case "catalog": {
      const id = Number(o.id ?? o.product_id);
      const name = str(o.name, 200).trim();
      const stock = STOCK_LABELS[str(o.stock ?? o.stock_status, 20).toLowerCase()];
      if (!Number.isInteger(id) || id <= 0 || !name || !stock) return null;
      const link = str(o.permalink, 500);
      const row: CatalogItem = {
        id,
        name,
        price: Math.max(0, num(o.price)),
        currency: str(o.currency, 8) || "VND",
        stock,
        short_description: str(o.short_description, 500),
        // Chỉ link http(s) - không để exporter lỡ đẩy javascript:/data: tới khách
        permalink: /^https?:\/\//i.test(link) ? link : "",
      };
      return row;
    }
  }
}

/** Keep only well-formed rows of `kind`, with the listed fields, clipped. Never throws. */
export function cleanPackItems(kind: PackKind, items: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const row = cleanOne(kind, it as O);
    if (row) out.push(row);
  }
  return out;
}
