// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";

/**
 * PHASE-0.117 S117-S2 / S5 / S6 / S3 — `sheet-ledger@1`: Google Sheets as a light cash book. EVERYTHING here is PURE (no network, no clock except the
 * explicit `today`) so the money never depends on a model:
 *   - `parseVnd`        "850k" · "5 triệu" · "800 nghìn" · "1,5 triệu" · "5tr2" → whole VND, or null when it is not certain (⇒ ask again, never guess)
 *   - ids               `record_id` comes from the SOURCE (`owner_user_ref|source_ref|n`), never from a job id ⇒ a retry or a second job cannot make a second row
 *   - `buildRows`       validated entries → rows in the template's fixed column order
 *   - `reversalRows`    a correction = TWO appended rows (a reversing one + the right one), never an update or a delete (D117-N1)
 *   - `summarize`       totals / by category / by day from rows read back, reversed pairs removed — the model only words the answer
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../60-SHEETS-LEDGER-SMALL-WINS.md + 65.
 */
// [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2/S3/S5/S6

export const SHEET_LEDGER_CONTRACT = "sheet-ledger@1";
export const MAX_AMOUNT_VND = 1_000_000_000_000; // 10^12 (doc 60 §1)

export type LedgerTemplate = "cashbook_v1" | "cashbook_v2";
export const CASHBOOK_COLUMNS: Record<LedgerTemplate, readonly string[]> = {
  cashbook_v1: ["record_id", "occurred_at", "type", "amount", "currency", "category", "description", "counterparty", "source", "source_ref", "job_id", "created_by", "created_at"],
  cashbook_v2: ["record_id", "occurred_at", "type", "amount", "currency", "category", "description", "counterparty", "source", "source_ref", "job_id", "created_by", "created_at", "reverses", "status"],
};
export const DEFAULT_TAB: Record<LedgerTemplate, string> = { cashbook_v1: "ThuChi", cashbook_v2: "ThuChi" };

export type EntryType = "income" | "expense";
export type LedgerEntry = {
  type: EntryType;
  amount: number;
  /** ISO date YYYY-MM-DD (Vietnam calendar day) */
  occurred_at: string;
  category?: string;
  description?: string;
  counterparty?: string;
};

/* ---------------- money ---------------- */

const UNIT: { re: RegExp; mul: number }[] = [
  { re: /(?:tỷ|ty|tỉ)/, mul: 1_000_000_000 },
  { re: /(?:triệu|trieu|tr|m)/, mul: 1_000_000 },
  { re: /(?:nghìn|nghin|ngàn|ngan|k)/, mul: 1_000 },
];

/**
 * Whole VND from a human phrase, or `null` when it is not certain. "5 triệu rưỡi" / "5tr5" = 5,500,000; "1,5 triệu" = 1,500,000;
 * "850.000" / "850,000đ" = 850000 (a lone separator followed by exactly 3 digits is a thousands separator); "850k" = 850000.
 * A bare small number ("5", "12") has no unit ⇒ null (5 what?).
 */
export function parseVnd(input: unknown): number | null {
  if (typeof input === "number") return Number.isSafeInteger(input) && input > 0 && input <= MAX_AMOUNT_VND ? input : null;
  if (typeof input !== "string") return null;
  let t = input.normalize("NFC").toLowerCase().trim().replace(/(?:vnđ|vnd|đồng|dong|đ|₫)\s*$/u, "").trim();
  if (t === "") return null;
  const half = /\s*rưỡi$|\s*ruoi$/u.test(t);
  if (half) t = t.replace(/\s*(?:rưỡi|ruoi)$/u, "").trim();
  // "5tr2" / "5 triệu 2" = 5.2 triệu ; "2k5" = 2.5k
  const compact = /^(\d+)\s*(tỷ|ty|tỉ|triệu|trieu|tr|m|nghìn|nghin|ngàn|ngan|k)\s*(\d{1,3})$/u.exec(t);
  if (compact) {
    const unit = UNIT.find((u) => u.re.test(compact[2] as string));
    if (!unit) return null;
    const frac = Number(`0.${compact[3]}`);
    return clamp(Math.round((Number(compact[1]) + frac) * unit.mul));
  }
  const m = /^(\d+(?:[.,]\d+)*)\s*(tỷ|ty|tỉ|triệu|trieu|tr|m|nghìn|nghin|ngàn|ngan|k)?$/u.exec(t);
  if (!m) return null;
  const numPart = m[1] as string;
  const unitWord = m[2];
  let n: number;
  if (unitWord === undefined) {
    // plain digits: "850.000", "1,250,000"; a lone separator + not-3 digits is a decimal ⇒ ambiguous without a unit
    if (!/^\d{1,3}(?:[.,]\d{3})+$/.test(numPart) && /[.,]/.test(numPart)) return null;
    n = Number(numPart.replace(/[.,]/g, ""));
    if (n < 1000 && !half) return null; // "5" / "250" without a unit: 5 what?
    return clamp(n);
  }
  const unit = UNIT.find((u) => u.re.test(unitWord));
  if (!unit) return null;
  // with a unit a separator is a decimal point: "1,5 triệu"; but "1.500 nghìn" is thousands
  const dec = /^\d+[.,]\d{1,2}$/.test(numPart) ? Number(numPart.replace(",", ".")) : /^\d+$/.test(numPart) ? Number(numPart) : null;
  if (dec === null) return null;
  n = dec * unit.mul + (half ? unit.mul / 2 : 0);
  return clamp(Math.round(n));
}

function clamp(n: number): number | null {
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_AMOUNT_VND ? n : null;
}

/* ---------------- ids ---------------- */

export function recordId(ownerUserRef: string, sourceRef: string, n: number, prefix = "cb"): string {
  return `${prefix}_${createHash("sha256").update(`${ownerUserRef}|${sourceRef}|${n}`).digest("hex").slice(0, 16)}`;
}

/** Vietnam calendar day (YYYY-MM-DD) of an instant */
export function vnDay(d: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return p; // en-CA gives YYYY-MM-DD
}

/* ---------------- validate + build ---------------- */

export type EntryProblem = { index: number; field: string; message: string };

/** The data check (S117-S6): whole VND, valid type, real date not more than 1 day ahead, text bounded. Returns problems; empty = fine. */
export function checkEntry(e: LedgerEntry, index: number, today: string, maxAmount: number): EntryProblem[] {
  const out: EntryProblem[] = [];
  if (e.type !== "income" && e.type !== "expense") out.push({ index, field: "type", message: "type phải là income hoặc expense" });
  if (!Number.isSafeInteger(e.amount) || e.amount <= 0 || e.amount > MAX_AMOUNT_VND) out.push({ index, field: "amount", message: "số tiền phải là số nguyên VND > 0" });
  else if (e.amount > maxAmount) out.push({ index, field: "amount", message: `số tiền vượt trần ${maxAmount} — hỏi lại người dùng` });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.occurred_at) || Number.isNaN(Date.parse(`${e.occurred_at}T00:00:00Z`))) out.push({ index, field: "occurred_at", message: "ngày phải dạng YYYY-MM-DD" });
  else if (Date.parse(`${e.occurred_at}T00:00:00Z`) > Date.parse(`${today}T00:00:00Z`) + 86_400_000) out.push({ index, field: "occurred_at", message: "ngày ở tương lai quá 1 ngày" });
  for (const f of ["category", "description", "counterparty"] as const) if ((e[f] ?? "").length > 200) out.push({ index, field: f, message: `${f} quá 200 ký tự` });
  return out;
}

const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v); // a typed "=SUM()" must never become a formula (RAW also, belt and braces)

export type BuildCtx = {
  template: LedgerTemplate;
  ownerUserRef: string;
  sourceRef: string;
  /** where the words came from: chat | gmail | zalo */
  source: string;
  jobId?: string;
  nowIso: string;
};

export function buildRows(entries: readonly LedgerEntry[], c: BuildCtx): { ids: string[]; rows: string[][] } {
  const ids: string[] = [];
  const rows = entries.map((e, i) => {
    const id = recordId(c.ownerUserRef, c.sourceRef, i + 1);
    ids.push(id);
    const base = [id, e.occurred_at, e.type, String(e.amount), "VND", cell(e.category ?? ""), cell(e.description ?? ""), cell(e.counterparty ?? ""), c.source, c.sourceRef, c.jobId ?? "", c.ownerUserRef.slice(0, 8), c.nowIso];
    return c.template === "cashbook_v2" ? [...base, "", "active"] : base;
  });
  return { ids, rows };
}

/**
 * A correction (D117-N1): never an update, never a delete. Two appended rows — one that reverses the original (opposite sign by TYPE, same amount,
 * `reverses` = the original's id, status `reversal`) and the corrected entry as a fresh active row. Needs `cashbook_v2`.
 */
export function reversalRows(original: { record_id: string; type: EntryType; amount: number; occurred_at: string }, corrected: LedgerEntry | null, c: BuildCtx & { n: number }): string[][] {
  if (c.template !== "cashbook_v2") throw new Error("reversal needs cashbook_v2");
  const rid = `${recordId(c.ownerUserRef, c.sourceRef, c.n)}`;
  const rev = [rid, original.occurred_at, original.type === "income" ? "expense" : "income", String(original.amount), "VND", "", "", "", c.source, c.sourceRef, c.jobId ?? "", c.ownerUserRef.slice(0, 8), c.nowIso, original.record_id, "reversal"];
  if (!corrected) return [rev];
  const fixed = buildRows([corrected], { ...c, sourceRef: `${c.sourceRef}#fix${c.n}` }).rows[0] as string[];
  return [rev, fixed];
}

/** [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — one line per row for the approver: date · THU/CHI amount · category · counterparty (rows are the built ledger rows) */
export function previewRows(rows: readonly string[][]): string {
  return rows.map((r) => `${String(r[1] ?? "")} · ${r[2] === "income" ? "THU" : "CHI"} ${Number(r[3] ?? 0).toLocaleString("vi-VN")} ₫${r[5] ? ` · ${String(r[5])}` : ""}${r[7] ? ` · ${String(r[7])}` : ""}`).join("\n");
}

/* ---------------- read back / dedupe ---------------- */

/** the key column letter of a template (`source_ref` = J) */
export const SOURCE_REF_COL = "J";

/** A1 range of the `source_ref` column of a tab, rows 2…(1 + limit) */
export function keyColumnRange(tab: string, from: number, limit: number): string {
  return `${quoteTab(tab)}!${SOURCE_REF_COL}${from}:${SOURCE_REF_COL}${from + limit - 1}`;
}

export function quoteTab(tab: string): string {
  return /^[A-Za-z0-9_]+$/.test(tab) ? tab : `'${tab.replace(/'/g, "''")}'`;
}

/** every `values` 2-D array (Composio nests it differently per tool: `valueRanges[].values`, `values`, `response_data…`) */
export function extractValues(data: unknown): string[][] {
  const out: string[][] = [];
  const walk = (n: unknown, depth: number): void => {
    if (depth > 6 || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) walk(x, depth + 1);
      return;
    }
    const o = n as Record<string, unknown>;
    if (Array.isArray(o.values) && o.values.every((r) => Array.isArray(r))) {
      for (const r of o.values as unknown[][]) out.push(r.map((v) => String(v ?? "")));
      return;
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  return out;
}

/** `updatedRange` / `updates.updatedRange` wherever it sits */
export function extractUpdatedRange(data: unknown): string {
  let found = "";
  const walk = (n: unknown, depth: number): void => {
    if (found || depth > 6 || n === null || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (typeof o.updatedRange === "string") {
      found = o.updatedRange;
      return;
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  return found;
}

/** Did the rows we asked to append come back? Compares record_id + type + amount + occurred_at of each. */
export function verifyReadBack(sent: readonly string[][], back: readonly string[][]): boolean {
  if (back.length < sent.length) return false;
  const byId = new Map(back.map((r) => [r[0] ?? "", r]));
  return sent.every((r) => {
    const b = byId.get(r[0] ?? "");
    return !!b && b[1] === r[1] && b[2] === r[2] && b[3] === r[3];
  });
}

/* ---------------- report ---------------- */

export type SummaryRange = { from: string; to: string };
export type Summary = {
  contract: typeof SHEET_LEDGER_CONTRACT;
  range: SummaryRange;
  rows_read: number;
  rows_used: number;
  income: number;
  expense: number;
  net: number;
  by_category: { category: string; income: number; expense: number }[];
  by_day: { day: string; income: number; expense: number }[];
  /** corrections: the original and its reversal are both left out of the totals */
  reversed_pairs: number;
  /** 1-based sheet row numbers (header = row 1) that failed the row check — listed, never silently dropped */
  bad_rows: number[];
};

/** Pure. `rows[0]` must be the header row; the totals are whole VND. Free text never reaches the output except `category`. */
export function summarize(rows: readonly string[][], template: LedgerTemplate, range: SummaryRange): Summary {
  const cols = CASHBOOK_COLUMNS[template];
  const header = rows[0] ?? [];
  const idx = (name: string): number => header.indexOf(name);
  const need = ["record_id", "occurred_at", "type", "amount"].map(idx);
  const out: Summary = { contract: SHEET_LEDGER_CONTRACT, range, rows_read: Math.max(0, rows.length - 1), rows_used: 0, income: 0, expense: 0, net: 0, by_category: [], by_day: [], reversed_pairs: 0, bad_rows: [] };
  if (need.some((i) => i < 0) || cols.length === 0) return out;
  const iId = idx("record_id"), iDate = idx("occurred_at"), iType = idx("type"), iAmt = idx("amount"), iCat = idx("category"), iRev = idx("reverses"), iStat = idx("status");
  const reversed = new Set<string>();
  rows.slice(1).forEach((r) => {
    const target = iRev >= 0 ? (r[iRev] ?? "") : "";
    if (target) reversed.add(target);
  });
  const cat = new Map<string, { income: number; expense: number }>();
  const day = new Map<string, { income: number; expense: number }>();
  rows.slice(1).forEach((r, k) => {
    const sheetRow = k + 2;
    const id = r[iId] ?? "";
    const type = r[iType] ?? "";
    const amount = Number(r[iAmt] ?? "");
    const date = r[iDate] ?? "";
    if (id === "" && type === "" && (r[iAmt] ?? "") === "") return; // an empty line is not an error
    if ((type !== "income" && type !== "expense") || !Number.isSafeInteger(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      out.bad_rows.push(sheetRow);
      return;
    }
    if (date < range.from || date > range.to) return;
    const status = iStat >= 0 ? (r[iStat] ?? "") : "";
    if (status === "reversal") {
      out.reversed_pairs += 1;
      return;
    }
    if (reversed.has(id)) return;
    out.rows_used += 1;
    const c = (iCat >= 0 ? (r[iCat] ?? "") : "").slice(0, 60);
    for (const [m, key] of [[cat, c], [day, date]] as const) {
      const cur = m.get(key) ?? { income: 0, expense: 0 };
      cur[type] += amount;
      m.set(key, cur);
    }
    out[type] += amount;
  });
  out.net = out.income - out.expense;
  out.by_category = [...cat].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.income + b.expense - (a.income + a.expense));
  out.by_day = [...day].map(([d, v]) => ({ day: d, ...v })).sort((a, b) => (a.day < b.day ? -1 : 1));
  return out;
}
