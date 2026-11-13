/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B9 / B11 / B27 (doc 20 §1–2, D140-4/5/18) — new file: entry-meta@1.1 extras, PURE.
// Three optional top-level keys on top of entry-meta@1.0: `doc` (what kind of paper + its structured facts), `read` (how well it was read), `points` (≤ 5 summary lines).
// Shape + limits = contracts/fixtures/s140/entry-meta.v1_1.json (the site's strict journal.meta.set uses the same). Model output is untrusted: every field type-checked and capped.

/** the ONE list of document types (= contracts/DOC-TYPES-v1.json keys; doc-meta.test.ts compares). Model answers outside it ⇒ "other". */
export const DOC_TYPES = [
  "invoice", "receipt_in", "receipt_out", "bill", "bank_statement", "quote", "order", "contract", "minutes", "drawing", "tech_dossier",
  "handwritten_note", "id_card", "admin_letter", "business_card", "customer_form", "photo", "other",
] as const;
export type DocType = (typeof DOC_TYPES)[number];
export type BookTarget = "cashbook" | "debts" | "customer";

/** per type: label · where an offer may record it · default vault folder · sensitive · L3 field names (DOC-TYPES-v1.json) */
export const DOC_TYPE_INFO: Readonly<Record<DocType, { label: string; targets: readonly BookTarget[]; folder: string; sensitive: boolean; fields: readonly string[] }>> = {
  invoice: { label: "Hoá đơn", targets: ["cashbook", "debts"], folder: "70", sensitive: false, fields: ["number", "series", "date", "seller_name", "seller_tax_id", "buyer_name", "buyer_tax_id", "lines", "subtotal", "vat_rate", "vat", "total", "payment_method", "paid"] },
  receipt_in: { label: "Phiếu thu", targets: ["cashbook"], folder: "70", sensitive: false, fields: ["number", "date", "payer", "reason", "amount", "amount_words"] },
  receipt_out: { label: "Phiếu chi / uỷ nhiệm chi", targets: ["cashbook"], folder: "70", sensitive: false, fields: ["number", "date", "payee", "reason", "amount", "amount_words"] },
  bill: { label: "Biên lai / bill bán lẻ", targets: ["cashbook"], folder: "70", sensitive: false, fields: ["shop", "date", "lines", "total"] },
  bank_statement: { label: "Sao kê / biến động số dư", targets: ["cashbook"], folder: "70", sensitive: true, fields: ["bank", "period", "transactions"] },
  quote: { label: "Báo giá", targets: ["customer"], folder: "60", sensitive: false, fields: ["number", "date", "valid_until", "from_name", "to_name", "lines", "total"] },
  order: { label: "Đơn hàng / phiếu giao hàng", targets: ["debts", "customer"], folder: "70", sensitive: false, fields: ["number", "date", "customer_name", "lines", "total", "paid", "remaining"] },
  contract: { label: "Hợp đồng / phụ lục", targets: ["debts", "customer"], folder: "55", sensitive: false, fields: ["number", "kind", "party_a", "party_b", "signed_on", "effective_until", "value", "payment_schedule", "penalty", "delivery_due"] },
  minutes: { label: "Biên bản", targets: [], folder: "", sensitive: false, fields: [] },
  drawing: { label: "Bản vẽ kỹ thuật", targets: [], folder: "60", sensitive: false, fields: ["drawing_title", "drawing_number", "project", "scale", "sheet_size", "drawn_by", "checked_by", "approved_by", "date", "revision", "materials"] },
  tech_dossier: { label: "Hồ sơ kỹ thuật", targets: [], folder: "60", sensitive: false, fields: [] },
  handwritten_note: { label: "Ghi chú chép tay", targets: ["cashbook"], folder: "", sensitive: false, fields: ["money_lines", "todos", "names"] },
  id_card: { label: "Giấy tờ tuỳ thân / giấy phép", targets: [], folder: "80", sensitive: true, fields: ["doc_kind", "full_name", "birth_date", "id_last4", "expires_on"] },
  admin_letter: { label: "Công văn / giấy tờ hành chính", targets: [], folder: "55", sensitive: false, fields: [] },
  business_card: { label: "Danh thiếp", targets: ["customer"], folder: "50", sensitive: false, fields: ["full_name", "job_title", "company", "phone", "email", "address", "website"] },
  customer_form: { label: "Phiếu thông tin khách", targets: ["customer"], folder: "50", sensitive: false, fields: ["full_name", "company", "phone", "email", "address", "need"] },
  photo: { label: "Ảnh thường", targets: [], folder: "", sensitive: false, fields: [] },
  other: { label: "Khác", targets: [], folder: "", sensitive: false, fields: [] },
};

export const isDocType = (v: unknown): v is DocType => typeof v === "string" && (DOC_TYPES as readonly string[]).includes(v);

export const BOOK_STATES = ["none", "offered", "recorded", "declined", "expired"] as const;
export type BookState = (typeof BOOK_STATES)[number];
export type DocParty = { role: string; name: string; tax_id?: string };
export type DocDue = { date: string; amount: number; label: string };
export type DocTotals = { amount: number; currency: string; direction: "in" | "out" | "unknown"; vat?: number };
export type FieldValue = string | number | boolean | null | (string | number | boolean | Record<string, string | number | boolean | null>)[];
export type DocMeta = {
  type: DocType;
  type_conf?: number;
  title?: string;
  date?: string;
  parties?: DocParty[];
  dues?: DocDue[];
  totals?: DocTotals;
  fields?: Record<string, FieldValue>;
  uncertain?: string[];
  sensitive?: boolean;
  book?: { state: BookState; family?: BookTarget; refs?: string[]; reason?: string };
};
export type ReadMeta = {
  status: "full" | "partial";
  method: "text_layer" | "ocr" | "mixed" | "stt" | "video";
  pages: number;
  pages_read: number;
  pages_failed: number[];
  score?: number;
  progress?: { pages_read: number; pages_total: number };
};

export const DOC_LIMITS = { title: 160, parties: 6, partyName: 120, taxId: 20, dues: 12, fields: 40, fieldText: 300, fieldList: 30, uncertain: 20, refs: 10, pagesFailed: 50, points: 5, point: 300 } as const;

const PARTY_ROLES = new Set(["seller", "buyer", "party_a", "party_b", "payer", "payee", "author", "customer", "supplier", "issuer", "holder", "other"]);
const clean = (v: unknown, max: number): string => (typeof v === "string" || typeof v === "number" ? String(v) : "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
const isoDate = (v: unknown): string => {
  const s = clean(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? "" : s;
};
const int = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d{1,15}(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= 1e15 ? Math.round(n) : null;
};
const conf = (v: unknown): number | undefined => (typeof v === "number" && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : undefined);

function fieldValue(v: unknown): FieldValue | undefined {
  if (v === null) return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return clean(v, DOC_LIMITS.fieldText) || undefined;
  if (Array.isArray(v)) {
    const out: Exclude<FieldValue, null | string | number | boolean> = [];
    for (const x of v) {
      if (out.length >= DOC_LIMITS.fieldList) break;
      if (typeof x === "string") {
        const s = clean(x, DOC_LIMITS.fieldText);
        if (s) out.push(s);
      } else if (typeof x === "number" || typeof x === "boolean") out.push(x);
      else if (x && typeof x === "object" && !Array.isArray(x)) {
        const row: Record<string, string | number | boolean | null> = {};
        for (const [k, val] of Object.entries(x as Record<string, unknown>).slice(0, 12)) {
          const key = k.replace(/[^a-z0-9_]/gi, "").slice(0, 30).toLowerCase();
          if (!key) continue;
          if (typeof val === "number" || typeof val === "boolean" || val === null) row[key] = val;
          else if (typeof val === "string") row[key] = clean(val, 200);
        }
        if (Object.keys(row).length) out.push(row);
      }
    }
    return out;
  }
  return undefined;
}

/** model `doc` object ⇒ DocMeta with known keys only; null when there is no usable type. Pure. */
export function clipDoc(raw: unknown): DocMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const type: DocType = isDocType(r.type) ? r.type : "other";
  const out: DocMeta = { type };
  const tc = conf(r.type_conf);
  if (tc !== undefined) out.type_conf = tc;
  const title = clean(r.title, DOC_LIMITS.title);
  if (title) out.title = title;
  const date = isoDate(r.date);
  if (date) out.date = date;
  const parties: DocParty[] = [];
  for (const p of Array.isArray(r.parties) ? r.parties : []) {
    if (parties.length >= DOC_LIMITS.parties || !p || typeof p !== "object") break;
    const o = p as Record<string, unknown>;
    const name = clean(o.name, DOC_LIMITS.partyName);
    if (!name) continue;
    const role = typeof o.role === "string" && PARTY_ROLES.has(o.role) ? o.role : "other";
    const tax = clean(o.tax_id, DOC_LIMITS.taxId).replace(/[^0-9-]/g, "");
    parties.push({ role, name, ...(tax ? { tax_id: tax } : {}) });
  }
  if (parties.length) out.parties = parties;
  const dues: DocDue[] = [];
  for (const d of Array.isArray(r.dues) ? r.dues : []) {
    if (dues.length >= DOC_LIMITS.dues || !d || typeof d !== "object") break;
    const o = d as Record<string, unknown>;
    const dd = isoDate(o.date);
    const amount = int(o.amount);
    if (!dd || amount === null || amount <= 0) continue;
    dues.push({ date: dd, amount, label: clean(o.label, 40) });
  }
  if (dues.length) out.dues = dues;
  if (r.totals && typeof r.totals === "object" && !Array.isArray(r.totals)) {
    const t = r.totals as Record<string, unknown>;
    const amount = int(t.amount);
    if (amount !== null && amount > 0) {
      const dir = t.direction === "in" || t.direction === "out" ? t.direction : "unknown";
      const vat = int(t.vat);
      out.totals = { amount, currency: clean(t.currency, 3).toUpperCase().replace(/[^A-Z]/g, "") || "VND", direction: dir, ...(vat !== null && vat >= 0 ? { vat } : {}) };
    }
  }
  if (r.fields && typeof r.fields === "object" && !Array.isArray(r.fields)) {
    const fields: Record<string, FieldValue> = {};
    for (const [k, v] of Object.entries(r.fields as Record<string, unknown>)) {
      if (Object.keys(fields).length >= DOC_LIMITS.fields) break;
      const key = k.replace(/[^a-z0-9_]/gi, "").slice(0, 40).toLowerCase();
      const val = fieldValue(v);
      if (key && val !== undefined) fields[key] = val;
    }
    if (Object.keys(fields).length) out.fields = fields;
  }
  const unc = (Array.isArray(r.uncertain) ? r.uncertain : []).map((x) => clean(x, 60)).filter(Boolean).slice(0, DOC_LIMITS.uncertain);
  if (unc.length) out.uncertain = [...new Set(unc)];
  if (r.sensitive === true || DOC_TYPE_INFO[type].sensitive) out.sensitive = true;
  if (r.book && typeof r.book === "object" && !Array.isArray(r.book)) {
    const b = r.book as Record<string, unknown>;
    const state = (BOOK_STATES as readonly string[]).includes(String(b.state)) ? (b.state as BookState) : null;
    if (state) {
      const fam = b.family === "cashbook" || b.family === "debts" || b.family === "customer" ? b.family : undefined;
      const refs = (Array.isArray(b.refs) ? b.refs : []).map((x) => clean(x, 24).toUpperCase()).filter((x) => /^[A-Z]{2}-\d{1,12}$/.test(x)).slice(0, DOC_LIMITS.refs);
      const reason = clean(b.reason, 200);
      out.book = { state, ...(fam ? { family: fam } : {}), ...(refs.length ? { refs } : {}), ...(reason ? { reason } : {}) };
    }
  }
  return out;
}

/** model `points` ⇒ ≤ 5 lines ≤ 300 chars each (the 1.1 limit; clipPoints keeps the 600-char total for chat). Pure. */
export function clipPoints11(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.map((x) => clean(x, DOC_LIMITS.point)).filter(Boolean).slice(0, DOC_LIMITS.points);
}

/** doc-read@1 (or STT/video) ⇒ the `read` block. Pure. */
export function readMetaOf(r: { status: string; method: string; pages_total: number; pages_read: number; pages_failed: readonly number[]; pending?: readonly number[]; pages?: readonly { quality: number; method: string }[] }): ReadMeta | null {
  if (r.pages_read <= 0) return null;
  const method: ReadMeta["method"] = r.method === "text_layer" || r.method === "ocr" || r.method === "mixed" || r.method === "stt" || r.method === "video" ? r.method : "mixed";
  const ocrPages = (r.pages ?? []).filter((p) => p.method !== "text_layer");
  const score = ocrPages.length ? Math.round((ocrPages.reduce((s, p) => s + p.quality, 0) / ocrPages.length) * 100) / 100 : 1;
  const out: ReadMeta = {
    status: r.status === "full" ? "full" : "partial",
    method,
    pages: Math.max(1, r.pages_total),
    pages_read: r.pages_read,
    pages_failed: [...r.pages_failed].slice(0, DOC_LIMITS.pagesFailed),
    score,
  };
  if (r.pending?.length) out.progress = { pages_read: r.pages_read, pages_total: Math.max(1, r.pages_total) };
  return out;
}

/** a stored / model `read` block ⇒ ReadMeta with known keys only; null when unusable. Pure. */
export function clipRead(raw: unknown): ReadMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.status !== "full" && r.status !== "partial") return null;
  const method = ["text_layer", "ocr", "mixed", "stt", "video"].includes(String(r.method)) ? (r.method as ReadMeta["method"]) : "mixed";
  const n = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, 100_000) : 0);
  const out: ReadMeta = {
    status: r.status,
    method,
    pages: Math.max(1, n(r.pages)),
    pages_read: n(r.pages_read),
    pages_failed: (Array.isArray(r.pages_failed) ? r.pages_failed : []).filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x > 0).slice(0, DOC_LIMITS.pagesFailed),
  };
  const s = conf(r.score);
  if (s !== undefined) out.score = s;
  if (r.progress && typeof r.progress === "object") {
    const p = r.progress as Record<string, unknown>;
    out.progress = { pages_read: n(p.pages_read), pages_total: Math.max(1, n(p.pages_total)) };
  }
  return out;
}
