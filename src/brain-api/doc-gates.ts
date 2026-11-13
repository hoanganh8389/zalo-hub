/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B10 / B13 (doc 20 §3, §5) — new file: the code gates between "the model read it" and "we trust the numbers". PURE.
// A field that fails a gate is NEVER invented or silently fixed: it goes to `uncertain` (the offer then says "em chưa chắc"), except one rule from doc 20 §3:
// on a receipt the amount written in WORDS wins over the digits (people write words carefully). Sensitive numbers (CCCD, account numbers) are masked here (D140-13).
import { DOC_TYPE_INFO, type DocMeta, type FieldValue } from "./doc-meta.js";

// ── money in Vietnamese ─────────────────────────────────────────────────────────────────────────────────────────────────────
const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/**
 * "1.200.000", "1,200,000 đ", "1.320.000 VNĐ", "1tr2", "1,2tr", "1.2 triệu", "500k", "500 nghìn", "2 tỷ", "1 tỷ 2", "5 triệu 500" ⇒ an integer of đồng;
 * null when it is not a money amount. A bare "1200" stays 1200 (no guessing of thousands). Pure.
 */
export function vnMoney(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  if (typeof raw !== "string") return null;
  let s = fold(raw).replace(/vnd|vnđ|dong|đ|₫|d\b/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const UNIT: Record<string, number> = { ty: 1e9, ti: 1e9, trieu: 1e6, tr: 1e6, m: 1e6, nghin: 1e3, ngan: 1e3, k: 1e3, ng: 1e3 };
  // "<n><unit>[<rest>]" e.g. 1tr2, 1,2tr, 5 trieu 500, 1 ty 2
  const m = /^(\d{1,4}(?:[.,]\d{1,3})?)\s*(ty|ti|trieu|tr|m|nghin|ngan|k|ng)\s*(\d{1,3})?(?:\s*(trieu|tr|nghin|ngan|k))?$/.exec(s);
  if (m) {
    const head = Number(m[1]!.replace(",", "."));
    const unit = UNIT[m[2]!]!;
    let v = head * unit;
    if (m[3]) {
      const tail = m[3];
      // "1tr2" = 1.2 tr; "5 triệu 500" = 5 tr 500 nghìn; an explicit second unit wins
      const tailUnit = m[4] ? UNIT[m[4]]! : tail.length === 3 ? unit / 1000 : unit / 10 ** tail.length;
      v += Number(tail) * tailUnit;
    }
    return Number.isFinite(v) ? Math.round(v) : null;
  }
  s = s.replace(/\s/g, "");
  // grouped digits: 1.200.000 / 1,200,000 / 1 200 000
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  if (/^\d{1,15}$/.test(s)) return Number(s);
  // decimal comma with 2 digits (1.200.000,00)
  const dec = /^(\d{1,3}(?:[.,]\d{3})*)[.,](\d{2})$/.exec(s);
  if (dec) return Number(dec[1]!.replace(/[.,]/g, ""));
  return null;
}

const DIGIT: Record<string, number> = { khong: 0, mot: 1, mot_: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, nham: 5, sau: 6, bay: 7, tam: 8, chin: 9 };

/** "Một triệu ba trăm hai mươi nghìn đồng chẵn" ⇒ 1320000; null when no number words. Pure. */
export function vnWordsToNumber(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const words = fold(raw).replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  let total = 0;
  let group = 0;
  let pending = 0;
  let seen = false;
  for (const w of words) {
    if (w in DIGIT) {
      pending = DIGIT[w]!;
      seen = true;
    } else if (w === "muoi") {
      // "mười" / "mươi" fold to the same word: nothing pending ⇒ 10 ("mười lăm"), else ×10 ("hai mươi")
      group += pending > 0 ? pending * 10 : 10;
      pending = 0;
      seen = true;
    } else if (w === "tram") {
      group += (pending || 1) * 100;
      pending = 0;
      seen = true;
    } else if (w === "nghin" || w === "ngan" || w === "trieu" || w === "ty" || w === "ti") {
      const unit = w === "nghin" || w === "ngan" ? 1e3 : w === "trieu" ? 1e6 : 1e9;
      const v = group + pending || 1;
      if (unit === 1e9) total = (total + v) * 1e9;
      else total += v * unit;
      group = 0;
      pending = 0;
      seen = true;
    }
    // đồng, chẵn, lẻ, linh, và, … ignored
  }
  if (!seen) return null;
  return total + group + pending;
}

// ── small checks ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const near = (a: number, b: number, pct = 0.01, abs = 1000): boolean => Math.abs(a - b) <= Math.max(abs, Math.abs(b) * pct);
const num = (v: FieldValue | undefined): number | null => (typeof v === "number" ? v : typeof v === "string" ? vnMoney(v) : null);
const rows = (v: FieldValue | undefined): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, string | number | boolean | null> => !!x && typeof x === "object") : []);
const sumOf = (list: Record<string, unknown>[], key: string): number | null => {
  let s = 0;
  let any = false;
  for (const r of list) {
    const n = num(r[key] as FieldValue);
    if (n !== null) {
      s += n;
      any = true;
    }
  }
  return any ? s : null;
};
/** a VN tax id: 10 digits, or 13 with the branch suffix ("0100000000-001") */
export const isTaxId = (v: unknown): boolean => typeof v === "string" && /^\d{10}(-?\d{3})?$/.test(v.replace(/\s/g, ""));
/** a VN phone: 0 + 9 digits, or +84 / 84 + 9 digits (spaces / dots allowed) */
export const isVnPhone = (v: unknown): boolean => typeof v === "string" && /^(?:\+?84|0)(?:3|5|7|8|9)\d{8}$/.test(v.replace(/[\s.-]/g, ""));
export const isEmail = (v: unknown): boolean => typeof v === "string" && v.length <= 120 && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim());
/** keep the last 4 digits of any long digit run (account / id numbers) */
export const maskDigits = (s: string): string => s.replace(/\d[\d\s.-]{6,}\d/g, (m) => {
  const d = m.replace(/\D/g, "");
  return d.length >= 8 ? `•••${d.slice(-4)}` : m;
});

export type GateResult = { doc: DocMeta; gates: Record<string, boolean> };

/** today (YYYY-MM-DD) + 1 day, to refuse a paper "dated in the future" */
const tomorrow = (now: Date): string => new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);

/**
 * Run the gates of the type on a clipped DocMeta: fills `totals` from the fields when the model left it out, marks failing fields `uncertain`,
 * masks sensitive numbers. Returns a NEW doc + the gate table (name ⇒ passed) for the read log. Pure.
 */
export function runDocGates(input: DocMeta, now: Date = new Date()): GateResult {
  const doc: DocMeta = JSON.parse(JSON.stringify(input)) as DocMeta;
  const f = doc.fields ?? {};
  const gates: Record<string, boolean> = {};
  const unsure = new Set(doc.uncertain ?? []);
  const flag = (name: string, ok: boolean, field?: string): void => {
    gates[name] = ok;
    if (!ok && field) unsure.add(field);
  };
  const setTotal = (amount: number | null): void => {
    if (amount === null || amount <= 0) return;
    if (!doc.totals) doc.totals = { amount, currency: "VND", direction: "unknown" };
  };

  if (doc.date) flag("date_not_future", doc.date <= tomorrow(now), "date");

  switch (doc.type) {
    case "invoice": {
      const lines = rows(f.lines);
      const sub = num(f.subtotal);
      const vat = num(f.vat);
      const total = num(f.total) ?? doc.totals?.amount ?? null;
      const lineSum = sumOf(lines, "amount");
      if (lineSum !== null && sub !== null) flag("lines_eq_subtotal", near(lineSum, sub), "lines");
      if (sub !== null && vat !== null && total !== null) flag("subtotal_plus_vat_eq_total", near(sub + vat, total, 0, 1000), "total");
      for (const k of ["seller_tax_id", "buyer_tax_id"]) if (typeof f[k] === "string" && f[k]) flag(`${k}_format`, isTaxId(f[k]), k);
      setTotal(total);
      if (doc.totals && vat !== null && doc.totals.vat === undefined) doc.totals.vat = vat;
      break;
    }
    case "receipt_in":
    case "receipt_out": {
      const digits = num(f.amount) ?? doc.totals?.amount ?? null;
      const words = typeof f.amount_words === "string" ? vnWordsToNumber(f.amount_words) : null;
      if (digits !== null && words !== null) {
        const same = digits === words;
        flag("amount_digits_eq_words", same, "amount");
        // doc 20 §3: words win over digits when they disagree
        if (!same) {
          f.amount = words;
          if (doc.totals) doc.totals.amount = words;
        }
      }
      setTotal(words ?? digits);
      if (doc.totals && doc.totals.direction === "unknown") doc.totals.direction = doc.type === "receipt_in" ? "in" : "out";
      break;
    }
    case "bill":
    case "quote": {
      const lineSum = sumOf(rows(f.lines), "amount");
      const total = num(f.total) ?? doc.totals?.amount ?? null;
      if (lineSum !== null && total !== null) flag("lines_eq_total", near(lineSum, total), "total");
      setTotal(total);
      break;
    }
    case "order": {
      const total = num(f.total) ?? doc.totals?.amount ?? null;
      const paid = num(f.paid);
      const remaining = num(f.remaining);
      if (total !== null && paid !== null && remaining !== null) flag("total_minus_paid_eq_remaining", near(total - paid, remaining, 0, 1000), "remaining");
      setTotal(total);
      break;
    }
    case "contract": {
      const value = num(f.value) ?? doc.totals?.amount ?? null;
      const dues = doc.dues ?? [];
      if (dues.length && value !== null) flag("dues_sum_eq_value", near(dues.reduce((s, d) => s + d.amount, 0), value), "dues");
      if (dues.length > 1) flag("dues_ascending", dues.every((d, i) => i === 0 || d.date >= dues[i - 1]!.date), "dues");
      setTotal(value);
      break;
    }
    case "bank_statement": {
      const tx = rows(f.transactions);
      let ok = true;
      let checked = false;
      for (let i = 1; i < tx.length; i++) {
        const prev = num(tx[i - 1]!.balance as FieldValue);
        const amt = num(tx[i]!.amount as FieldValue);
        const bal = num(tx[i]!.balance as FieldValue);
        if (prev === null || amt === null || bal === null) continue;
        checked = true;
        const signed = String(tx[i]!.amount ?? "").trim().startsWith("-") || tx[i]!.direction === "out" ? -Math.abs(amt) : amt;
        if (!near(prev + signed, bal, 0, 1)) ok = false;
      }
      if (checked) flag("running_balance", ok, "transactions");
      break;
    }
    case "handwritten_note": {
      const lines = rows(f.money_lines);
      for (const [i, l] of lines.entries()) {
        const parsed = num(l.amount as FieldValue);
        if (parsed === null) unsure.add(`money_lines.${i}`);
        else l.amount = parsed;
      }
      if (lines.length) gates.money_lines_parsed = lines.every((l) => typeof l.amount === "number");
      break;
    }
    case "drawing":
      flag("drawing_number_present", typeof f.drawing_number === "string" && f.drawing_number.trim() !== "", "drawing_number");
      if (!gates.drawing_number_present && doc.type_conf !== undefined) doc.type_conf = Math.min(doc.type_conf, 0.6);
      break;
    case "business_card":
    case "customer_form":
      if (typeof f.phone === "string" && f.phone) flag("phone_format", isVnPhone(f.phone), "phone");
      if (typeof f.email === "string" && f.email) flag("email_format", isEmail(f.email), "email");
      gates.has_contact = typeof f.full_name === "string" && !!f.full_name && (isVnPhone(f.phone) || isEmail(f.email) || (typeof f.company === "string" && !!f.company));
      break;
    case "id_card": {
      // D140-13: never keep the full number in meta; only the last 4
      for (const k of Object.keys(f)) {
        const v = f[k];
        if (typeof v === "string" && /\d{6,}/.test(v.replace(/\s/g, ""))) {
          const d = v.replace(/\D/g, "");
          delete f[k];
          if (!f.id_last4) f.id_last4 = d.slice(-4);
        }
      }
      break;
    }
    default:
      break;
  }

  if (doc.sensitive || DOC_TYPE_INFO[doc.type].sensitive) {
    doc.sensitive = true;
    for (const k of Object.keys(f)) {
      const v = f[k];
      if (typeof v === "string") f[k] = maskDigits(v);
      else if (Array.isArray(v)) f[k] = v.map((x) => (typeof x === "string" ? maskDigits(x) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([kk, vv]) => [kk, typeof vv === "string" ? maskDigits(vv) : vv])) : x)) as FieldValue;
    }
  }
  if (Object.keys(f).length) doc.fields = f;
  if (unsure.size) doc.uncertain = [...unsure].slice(0, 20);
  return { doc, gates };
}

/** true when the money of the doc can be trusted for an offer (BI-2): a total > 0 and no failed gate on total / amount / lines / dues. Pure. */
export function moneyTrusted(doc: DocMeta): boolean {
  if (!doc.totals || doc.totals.amount <= 0) return doc.type === "handwritten_note" && rows(doc.fields?.money_lines).some((l) => typeof l.amount === "number" && l.amount > 0);
  const bad = new Set(["total", "amount", "lines", "dues", "remaining"]);
  return !(doc.uncertain ?? []).some((u) => bad.has(u.split(".")[0]!));
}
