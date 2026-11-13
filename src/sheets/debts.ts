import { z } from "zod";
import { MAX_AMOUNT_VND, parseVnd, recordId, vnDay } from "./sheet-ledger.js";

/**
 * PHASE-0.117 S117-D1 — `debts_v1`: the debt book (công nợ). MONEY ⇒ append-only (D117-N1): a debt is OPENED by one row and SETTLED by later rows;
 * nobody edits or deletes a row, and the balance is ADDED UP BY CODE — oldest debt first (FIFO) — never by the model.
 *   type       `open`   a debt is born   · `settle`  something was paid against it
 *   direction  `receivable` the other side owes ME (khách nợ mình) · `payable` I owe THEM (mình nợ)
 * Same column positions as the cash book for what the generic write path reads back (B date · C type · D amount · J source_ref).
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../65-FOUR-ROLES-SHEETS-NOTEBOOK-CELL-LEDGER-CALENDAR.md §10.
 */
// [2026-10-17 03:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-D1

export const DEBT_COLUMNS = ["record_id", "occurred_at", "type", "amount", "currency", "direction", "party", "due_date", "source", "source_ref", "note", "job_id", "created_by", "created_at", "settles", "status"] as const;
export const DEBT_TAB = "CongNo";
export const DEBT_MAX_ENTRY_VND = 500_000_000;

export const debtEntrySchema = z.object({
  kind: z.enum(["open", "settle"]),
  direction: z.enum(["receivable", "payable"]),
  party: z.string().trim().min(1).max(120),
  amount: z.union([z.number(), z.string()]),
  occurred_at: z.string().optional(),
  due_date: z.string().optional(),
  note: z.string().max(200).optional(),
});
export type DebtEntry = { kind: "open" | "settle"; direction: "receivable" | "payable"; party: string; amount: number; occurred_at: string; due_date: string; note: string };

export type PrepareCtx = { ownerUserRef: string; sourceRef: string; source: string; nowIso: string; today: string; jobId?: string };
export type Issue = { path: (string | number)[]; message: string };
export type Prepared = { ok: true; rows: string[][]; count: number } | { ok: false; issues: Issue[] };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string): boolean => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v); // a typed "=SUM()" must never become a formula

/** normalise + check at DRAFT time: an amount / date we are not sure of is refused (the assistant asks again), never guessed */
export function prepareDebts(raw: readonly unknown[], c: PrepareCtx): Prepared {
  const issues: Issue[] = [];
  const entries: DebtEntry[] = [];
  raw.forEach((r, i) => {
    const p = debtEntrySchema.safeParse(r);
    if (!p.success) {
      for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
      return;
    }
    const e = p.data;
    const amount = parseVnd(e.amount);
    if (amount === null) return void issues.push({ path: [i, "amount"], message: "số tiền chưa rõ — hỏi lại người dùng" });
    if (amount > DEBT_MAX_ENTRY_VND || amount > MAX_AMOUNT_VND) return void issues.push({ path: [i, "amount"], message: `số tiền vượt trần ${DEBT_MAX_ENTRY_VND} — hỏi lại người dùng` });
    const occurred = e.occurred_at ?? c.today;
    if (!validDate(occurred)) return void issues.push({ path: [i, "occurred_at"], message: "ngày phải dạng YYYY-MM-DD" });
    if (Date.parse(`${occurred}T00:00:00Z`) > Date.parse(`${c.today}T00:00:00Z`) + 86_400_000) return void issues.push({ path: [i, "occurred_at"], message: "ngày ở tương lai quá 1 ngày" });
    const due = e.due_date ?? "";
    if (due !== "") {
      if (!validDate(due)) return void issues.push({ path: [i, "due_date"], message: "hạn trả phải dạng YYYY-MM-DD" });
      if (e.kind === "open" && due < occurred) return void issues.push({ path: [i, "due_date"], message: "hạn trả không thể trước ngày phát sinh — hỏi lại người dùng" });
    }
    entries.push({ kind: e.kind, direction: e.direction, party: e.party, amount, occurred_at: occurred, due_date: e.kind === "open" ? due : "", note: e.note ?? "" });
  });
  if (issues.length) return { ok: false, issues };
  const rows = entries.map((e, i) => [recordId(c.ownerUserRef, c.sourceRef, i + 1, "debt"), e.occurred_at, e.kind, String(e.amount), "VND", e.direction, cell(e.party), e.due_date, c.source, c.sourceRef, cell(e.note), c.jobId ?? "", c.ownerUserRef.slice(0, 8), c.nowIso, "", "active"]);
  return { ok: true, rows, count: rows.length };
}

/** one line per row for the approver */
export function previewDebts(rows: readonly string[][]): string {
  return rows
    .map((r) => {
      const open = r[2] === "open";
      const who = r[5] === "receivable" ? (open ? `${r[6]} NỢ mình` : `${r[6]} TRẢ mình`) : open ? `mình NỢ ${r[6]}` : `mình TRẢ ${r[6]}`;
      return `${r[1]} · ${who} ${Number(r[3] ?? 0).toLocaleString("vi-VN")} ₫${r[7] ? ` · hạn ${r[7]}` : ""}${r[10] ? ` · ${r[10]}` : ""}`;
    })
    .join("\n");
}

/* ---------------- report: balances by code ---------------- */

export type PartyBalance = { party: string; direction: "receivable" | "payable"; opened: number; settled: number; outstanding: number; overpaid: number; overdue: number; oldest_overdue_days: number | null; next_due: string | null; spellings?: string[] };
export type DebtSummary = {
  contract: "debts-summary@1";
  as_of: string;
  rows_read: number;
  rows_used: number;
  receivable: { opened: number; settled: number; outstanding: number; overdue: number };
  payable: { opened: number; settled: number; outstanding: number; overdue: number };
  by_party: PartyBalance[];
  /** 1-based sheet rows (header = row 1) that failed the row check — listed, never silently dropped */
  bad_rows: number[];
};

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** Pure. `rows[0]` is the header. Payments are applied to the OLDEST open debt of the same person + direction first. Names match ignoring case, spaces and accents. */
export function summarizeDebts(rows: readonly string[][], today: string, filter: { party?: string; direction?: "receivable" | "payable" } = {}): DebtSummary {
  const header = rows[0] ?? [];
  const ix = (n: string) => header.indexOf(n);
  const [iId, iDate, iType, iAmt, iDir, iParty, iDue, iStat] = ["record_id", "occurred_at", "type", "amount", "direction", "party", "due_date", "status"].map(ix) as [number, number, number, number, number, number, number, number];
  const empty = (): DebtSummary => ({ contract: "debts-summary@1", as_of: today, rows_read: Math.max(0, rows.length - 1), rows_used: 0, receivable: { opened: 0, settled: 0, outstanding: 0, overdue: 0 }, payable: { opened: 0, settled: 0, outstanding: 0, overdue: 0 }, by_party: [], bad_rows: [] });
  const out = empty();
  if ([iId, iDate, iType, iAmt, iDir, iParty].some((i) => i < 0)) return out;

  type Open = { amount: number; due: string; at: string; order: number; left: number };
  const groups = new Map<string, { party: string; direction: "receivable" | "payable"; spellings: Set<string>; opens: Open[]; settled: number }>();
  const want = filter.party ? strip(filter.party) : "";
  rows.slice(1).forEach((r, k) => {
    const sheetRow = k + 2;
    if ((r[iId] ?? "") === "" && (r[iType] ?? "") === "" && (r[iAmt] ?? "") === "") return; // an empty line is not an error
    const type = r[iType] ?? "";
    const dir = r[iDir] ?? "";
    const amount = Number(r[iAmt] ?? "");
    const date = r[iDate] ?? "";
    const party = (r[iParty] ?? "").trim();
    if ((type !== "open" && type !== "settle") || (dir !== "receivable" && dir !== "payable") || !Number.isSafeInteger(amount) || amount <= 0 || !validDate(date) || party === "") return void out.bad_rows.push(sheetRow);
    if (iStat >= 0 && (r[iStat] ?? "") === "void") return;
    if (filter.direction && dir !== filter.direction) return;
    const key = `${dir}|${strip(party)}`;
    if (want !== "" && strip(party) !== want) return;
    out.rows_used += 1;
    const g = groups.get(key) ?? { party, direction: dir, spellings: new Set<string>(), opens: [], settled: 0 };
    g.spellings.add(party);
    if (type === "open") g.opens.push({ amount, due: iDue >= 0 ? (r[iDue] ?? "") : "", at: date, order: k, left: amount });
    else g.settled += amount;
    groups.set(key, g);
  });

  for (const g of groups.values()) {
    g.opens.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order));
    let pay = g.settled;
    for (const o of g.opens) {
      const use = Math.min(pay, o.left);
      o.left -= use;
      pay -= use;
    }
    const opened = g.opens.reduce((s, o) => s + o.amount, 0);
    const outstanding = g.opens.reduce((s, o) => s + o.left, 0);
    const late = g.opens.filter((o) => o.left > 0 && o.due !== "" && validDate(o.due) && o.due < today);
    const upcoming = g.opens.filter((o) => o.left > 0 && o.due !== "" && validDate(o.due) && o.due >= today).map((o) => o.due).sort();
    const b: PartyBalance = {
      party: g.party,
      direction: g.direction,
      opened,
      settled: g.settled,
      outstanding,
      overpaid: pay,
      overdue: late.reduce((s, o) => s + o.left, 0),
      oldest_overdue_days: late.length ? Math.max(...late.map((o) => dayDiff(today, o.due))) : null,
      next_due: upcoming[0] ?? null,
      ...(g.spellings.size > 1 ? { spellings: [...g.spellings].slice(0, 3) } : {}),
    };
    out.by_party.push(b);
    const side = out[g.direction];
    side.opened += opened;
    side.settled += g.settled;
    side.outstanding += outstanding;
    side.overdue += b.overdue;
  }
  out.by_party.sort((a, b) => b.outstanding - a.outstanding || a.party.localeCompare(b.party));
  return out;
}

export { vnDay as debtToday };
