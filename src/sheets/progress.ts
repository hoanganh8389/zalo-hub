import { z } from "zod";
import { recordId } from "./sheet-ledger.js";
import type { Issue, Prepared, PrepareCtx } from "./debts.js";

/**
 * PHASE-0.117 S117-P1 — `progress_v1`: the progress log (tiến độ). An append-only LOG: every report is a new row ("việc X: 60%, đang làm");
 * the current state of a subject is its LATEST row, found BY CODE. Nothing is edited in place (the log keeps history; checklist, which edits, comes next).
 * Same column positions the generic write path reads back: B date · C type · D value (percent) · J source_ref.
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../65-FOUR-ROLES-SHEETS-NOTEBOOK-CELL-LEDGER-CALENDAR.md §10.
 */
// [2026-10-17 03:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-P1

export const PROGRESS_COLUMNS = ["record_id", "occurred_at", "type", "percent", "status", "subject", "assignee", "due_date", "source", "source_ref", "note", "job_id", "created_by", "created_at"] as const;
export const PROGRESS_TAB = "TienDo";
export const PROGRESS_STATUSES = ["planned", "doing", "blocked", "done"] as const;
type Status = (typeof PROGRESS_STATUSES)[number];

export const progressEntrySchema = z.object({
  subject: z.string().trim().min(1).max(120),
  percent: z.union([z.number(), z.string()]).optional(),
  status: z.enum(PROGRESS_STATUSES).optional(),
  assignee: z.string().trim().max(80).optional(),
  occurred_at: z.string().optional(),
  due_date: z.string().optional(),
  note: z.string().max(200).optional(),
});

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string): boolean => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v);

/** "60", "60%", 60 → 60; anything else → null (the assistant asks again) */
export function parsePercent(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d{1,3}(?:[.,]0+)?\s*%?\s*$/.test(v) ? Number(v.replace(/[%\s]/g, "").replace(",", ".")) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

export function prepareProgress(raw: readonly unknown[], c: PrepareCtx): Prepared {
  const issues: Issue[] = [];
  const out: { subject: string; percent: number; status: Status; assignee: string; at: string; due: string; note: string }[] = [];
  raw.forEach((r, i) => {
    const p = progressEntrySchema.safeParse(r);
    if (!p.success) {
      for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
      return;
    }
    const e = p.data;
    if (e.percent === undefined && e.status === undefined) return void issues.push({ path: [i, "percent"], message: "cần phần trăm hoặc trạng thái — hỏi lại người dùng" });
    let percent = e.percent === undefined ? null : parsePercent(e.percent);
    if (e.percent !== undefined && percent === null) return void issues.push({ path: [i, "percent"], message: "phần trăm phải là số nguyên 0–100 — hỏi lại người dùng" });
    const status: Status = e.status ?? (percent === 100 ? "done" : percent === 0 ? "planned" : "doing");
    if (percent === null) percent = status === "done" ? 100 : status === "planned" ? 0 : -1;
    if (status === "done" && percent !== 100) return void issues.push({ path: [i, "status"], message: "đã xong thì phải 100% — hỏi lại người dùng" });
    const at = e.occurred_at ?? c.today;
    if (!validDate(at)) return void issues.push({ path: [i, "occurred_at"], message: "ngày phải dạng YYYY-MM-DD" });
    if (Date.parse(`${at}T00:00:00Z`) > Date.parse(`${c.today}T00:00:00Z`) + 86_400_000) return void issues.push({ path: [i, "occurred_at"], message: "ngày ở tương lai quá 1 ngày" });
    const due = e.due_date ?? "";
    if (due !== "" && !validDate(due)) return void issues.push({ path: [i, "due_date"], message: "hạn phải dạng YYYY-MM-DD" });
    if (percent < 0) return void issues.push({ path: [i, "percent"], message: "chưa rõ đã xong bao nhiêu % — hỏi lại người dùng" });
    out.push({ subject: e.subject, percent, status, assignee: e.assignee ?? "", at, due, note: e.note ?? "" });
  });
  if (issues.length) return { ok: false, issues };
  const rows = out.map((e, i) => [recordId(c.ownerUserRef, c.sourceRef, i + 1, "prog"), e.at, "progress", String(e.percent), e.status, cell(e.subject), cell(e.assignee), e.due, c.source, c.sourceRef, cell(e.note), c.jobId ?? "", c.ownerUserRef.slice(0, 8), c.nowIso]);
  return { ok: true, rows, count: rows.length };
}

const LABEL: Record<string, string> = { planned: "chưa bắt đầu", doing: "đang làm", blocked: "đang vướng", done: "xong" };

export function previewProgress(rows: readonly string[][]): string {
  return rows.map((r) => `${r[1]} · ${r[5]}: ${r[3]}% (${LABEL[r[4] ?? ""] ?? r[4]})${r[6] ? ` · ${r[6]}` : ""}${r[7] ? ` · hạn ${r[7]}` : ""}${r[10] ? ` · ${r[10]}` : ""}`).join("\n");
}

/* ---------------- report: latest state per subject, by code ---------------- */

export type SubjectState = { subject: string; percent: number; status: string; assignee: string; last_update: string; due_date: string; overdue: boolean; days_late: number | null; reports: number; note: string; regressed?: boolean; spellings?: string[] };
export type ProgressSummary = {
  contract: "progress-summary@1";
  as_of: string;
  rows_read: number;
  rows_used: number;
  counts: { planned: number; doing: number; blocked: number; done: number; overdue: number };
  subjects: SubjectState[];
  bad_rows: number[];
};

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** Pure. `rows[0]` is the header. The state of a subject = its LATEST row (by date, then by position). Overdue = due date passed and not done. */
export function summarizeProgress(rows: readonly string[][], today: string, filter: { subject?: string; status?: string } = {}): ProgressSummary {
  const header = rows[0] ?? [];
  const ix = (n: string) => header.indexOf(n);
  const [iId, iDate, iType, iPct, iStat, iSub, iAsg, iDue, iNote] = ["record_id", "occurred_at", "type", "percent", "status", "subject", "assignee", "due_date", "note"].map(ix) as number[];
  const out: ProgressSummary = { contract: "progress-summary@1", as_of: today, rows_read: Math.max(0, rows.length - 1), rows_used: 0, counts: { planned: 0, doing: 0, blocked: 0, done: 0, overdue: 0 }, subjects: [], bad_rows: [] };
  if ([iId, iDate, iType, iPct, iStat, iSub].some((i) => i! < 0)) return out;
  const want = filter.subject ? strip(filter.subject) : "";
  type Acc = { last: { at: string; order: number; pct: number; stat: string; asg: string; due: string; note: string; subject: string }; prevPct: number | null; reports: number; spellings: Set<string> };
  const map = new Map<string, Acc>();
  rows.slice(1).forEach((r, k) => {
    if ((r[iId!] ?? "") === "" && (r[iType!] ?? "") === "" && (r[iPct!] ?? "") === "") return;
    const pct = Number(r[iPct!] ?? "");
    const date = r[iDate!] ?? "";
    const stat = r[iStat!] ?? "";
    const subject = (r[iSub!] ?? "").trim();
    if ((r[iType!] ?? "") !== "progress" || !Number.isInteger(pct) || pct < 0 || pct > 100 || !validDate(date) || !(PROGRESS_STATUSES as readonly string[]).includes(stat) || subject === "") return void out.bad_rows.push(k + 2);
    if (want !== "" && strip(subject) !== want) return;
    out.rows_used += 1;
    const key = strip(subject);
    const cur = { at: date, order: k, pct, stat, asg: r[iAsg!] ?? "", due: iDue! >= 0 ? (r[iDue!] ?? "") : "", note: iNote! >= 0 ? (r[iNote!] ?? "") : "", subject };
    const a = map.get(key);
    if (!a) return void map.set(key, { last: cur, prevPct: null, reports: 1, spellings: new Set([subject]) });
    a.reports += 1;
    a.spellings.add(subject);
    if (cur.at > a.last.at || (cur.at === a.last.at && cur.order > a.last.order)) {
      a.prevPct = a.last.pct;
      // keep a due date / assignee given earlier when the newest report leaves them out
      a.last = { ...cur, due: cur.due || a.last.due, asg: cur.asg || a.last.asg };
    }
  });
  for (const a of map.values()) {
    const l = a.last;
    if (filter.status && l.stat !== filter.status) continue;
    const late = l.stat !== "done" && l.due !== "" && validDate(l.due) && l.due < today;
    out.subjects.push({ subject: l.subject, percent: l.pct, status: l.stat, assignee: l.asg, last_update: l.at, due_date: l.due, overdue: late, days_late: late ? dayDiff(today, l.due) : null, reports: a.reports, note: l.note, ...(a.prevPct !== null && l.pct < a.prevPct ? { regressed: true } : {}), ...(a.spellings.size > 1 ? { spellings: [...a.spellings].slice(0, 3) } : {}) });
    out.counts[l.stat as Status] += 1;
    if (late) out.counts.overdue += 1;
  }
  out.subjects.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (b.days_late ?? 0) - (a.days_late ?? 0) || a.percent - b.percent || a.subject.localeCompare(b.subject));
  return out;
}
