// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import { quoteTab, summarize, vnDay, type LedgerTemplate, type Summary } from "./sheet-ledger.js";
import { summarizeDebts, type DebtSummary } from "./debts.js";
import { summarizeProgress, type ProgressSummary } from "./progress.js";
import { summarizeChecklist, type ChecklistSummary } from "./checklist.js";
import { activePlans, actualKey, summarizePlan, type PlanSummary } from "./plan.js";
import { TEMPLATES } from "./book-templates.js";
import { TEMPLATE_IDS } from "./template-ids.js";

/**
 * PHASE-0.117 S117-S3 — the REPORT command (doc 60 §4): read the tab page by page, check every row, compute with code, hand back ONE summary the
 * model only words. Any page that cannot be read ⇒ no numbers at all (a partial total is a wrong total).
 */
// [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S3
// [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — any book template: cash book ⇒ income/expense totals, debts ⇒ balances per person (FIFO)

export const REPORT_PAGE_ROWS = 300; // ≤ 5 000 cells per call at 13–15 columns
export const REPORT_MAX_PAGES = 60; // 18 000 rows; beyond that the user archives (doc 60 §2)

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const ledgerReportInput = z.object({
  spreadsheet_id: z.string().regex(/^[A-Za-z0-9_-]{20,80}$/, "spreadsheet_id"),
  tab: z.string().trim().min(1).max(60).regex(/^[^[\]*?:\\/!']+$/, "tên tab"),
  template: z.enum(TEMPLATE_IDS).default("cashbook_v1"),
  from: ymd.optional(),
  to: ymd.optional(),
  /** debts only */
  party: z.string().trim().min(1).max(120).optional(),
  direction: z.enum(["receivable", "payable"]).optional(),
  /** progress only */
  subject: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["planned", "doing", "blocked", "done"]).optional(),
  /** checklist only */
  assignee: z.string().trim().min(1).max(80).optional(),
  only: z.enum(["open", "done"]).optional(),
});

export type ReadRange = (spreadsheetId: string, range: string) => Promise<{ ok: true; rows: string[][] } | { ok: false; message: string }>;
export type ReportResult = { ok: true; summary: Summary | DebtSummary | ProgressSummary | ChecklistSummary | PlanSummary; pages: number; tab: string } | { ok: false; code: "invalid_param" | "read_failed" | "sheet_too_large" | "template_mismatch"; message: string };

/** first day of the current VN month … today */
export function defaultRange(now: Date): { from: string; to: string } {
  const to = vnDay(now);
  return { from: `${to.slice(0, 8)}01`, to };
}

/**
 * [2026-10-18 03:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1c — how many DATA rows does the tab hold? (column A, header excluded, empty cells not counted; pages of 5 000, up to 4 pages.)
 * Used to decide whether the journal is COMPLETE enough to answer a report (rows written before journal-first exist only in the Sheet). null ⇒ could not be read.
 */
export async function countSheetDataRows(read: ReadRange, spreadsheetId: string, tab: string): Promise<number | null> {
  let n = 0;
  for (let page = 0; page < 4; page++) {
    const first = page * 5000 + 2;
    const r = await read(spreadsheetId, `${quoteTab(tab)}!A${first}:A${first + 4999}`);
    if (!r.ok) return null;
    n += r.rows.filter((row) => (row[0] ?? "").trim() !== "").length;
    if (r.rows.length < 5000) return n;
  }
  return n;
}

/** [2026-10-17 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1 — the plan report reads the ACTUALS from the cash book through this callback ("nobook" = the person has none, null = could not be read) */
export type CashbookActual = (from: string, to: string) => Promise<{ income: number; expense: number; net: number } | "nobook" | null>;

export async function bizcityLedgerReport(raw: unknown, read: ReadRange, now: Date = new Date(), deps: { cashbook?: CashbookActual } = {}): Promise<ReportResult> {
  const p = ledgerReportInput.safeParse(raw ?? {});
  if (!p.success) return { ok: false, code: "invalid_param", message: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300) };
  const { spreadsheet_id, tab, template } = p.data;
  const def = defaultRange(now);
  const range = { from: p.data.from ?? def.from, to: p.data.to ?? def.to };
  if (range.from > range.to) return { ok: false, code: "invalid_param", message: "from phải ≤ to" };
  const want = TEMPLATES[template].columns;
  const lastCol = String.fromCharCode(64 + want.length); // 13 ⇒ M, 15 ⇒ O, 16 ⇒ P
  const all: string[][] = [];
  for (let page = 0; page < REPORT_MAX_PAGES; page++) {
    const first = page * REPORT_PAGE_ROWS + 1;
    const r = await read(spreadsheet_id, `${quoteTab(tab)}!A${first}:${lastCol}${first + REPORT_PAGE_ROWS - 1}`);
    if (!r.ok) return { ok: false, code: "read_failed", message: `Không đọc được trang ${page + 1} của sổ: ${r.message}` };
    all.push(...r.rows);
    if (r.rows.length < REPORT_PAGE_ROWS) {
      const header = all[0] ?? [];
      if (!want.every((c) => header.includes(c))) return { ok: false, code: "template_mismatch", message: "Dòng 1 của tab không khớp mẫu cột (lệch mẫu) — không tính." };
      if (TEMPLATES[template].family === "plan") {
        const parsed = activePlans(all);
        const today = range.to;
        const actuals = new Map<string, number | null>();
        let missing = false;
        const periods = new Map<string, { s: string; e: string }>();
        for (const pl of parsed.plans) if (today >= pl.start) periods.set(`${pl.start}|${pl.end}`, { s: pl.start, e: pl.end });
        for (const { s, e } of periods.values()) {
          // the actual of a running period is read up to TODAY; a finished one up to its end
          const got = deps.cashbook ? await deps.cashbook(s, e < today ? e : today) : null;
          if (got === "nobook") missing = true;
          for (const m of ["income", "expense", "net"] as const) actuals.set(actualKey(m, s, e), got === null || got === "nobook" ? null : got[m]);
        }
        return { ok: true, summary: summarizePlan(parsed, today, actuals, missing), pages: page + 1, tab };
      }
      if (TEMPLATES[template].family === "checklist") return { ok: true, summary: summarizeChecklist(all, range.to, { ...(p.data.assignee ? { assignee: p.data.assignee } : {}), ...(p.data.only ? { only: p.data.only } : {}) }), pages: page + 1, tab };
      if (TEMPLATES[template].family === "progress") return { ok: true, summary: summarizeProgress(all, range.to, { ...(p.data.subject ? { subject: p.data.subject } : {}), ...(p.data.status ? { status: p.data.status } : {}) }), pages: page + 1, tab };
      if (TEMPLATES[template].family === "debts") return { ok: true, summary: summarizeDebts(all, range.to, { ...(p.data.party ? { party: p.data.party } : {}), ...(p.data.direction ? { direction: p.data.direction } : {}) }), pages: page + 1, tab };
      return { ok: true, summary: summarize(all, template as LedgerTemplate, range), pages: page + 1, tab };
    }
  }
  return { ok: false, code: "sheet_too_large", message: `Sổ quá ${REPORT_MAX_PAGES * REPORT_PAGE_ROWS} dòng — lưu trữ bớt rồi hỏi lại (không tính số một phần).` };
}
