import { z } from "zod";
import { DEBT_COLUMNS, DEBT_TAB, prepareDebts, previewDebts, type Issue, type Prepared, type PrepareCtx } from "./debts.js";
import { CASHBOOK_COLUMNS, DEFAULT_TAB, buildRows, checkEntry, parseVnd, previewRows, type LedgerEntry, type LedgerTemplate } from "./sheet-ledger.js";
import { PLAN_COLUMNS, PLAN_TAB, preparePlan, previewPlan } from "./plan.js";
import { CHECKLIST_COLUMNS, CHECKLIST_TAB, prepareChecklist, previewChecklist } from "./checklist.js";
import { PROGRESS_COLUMNS, PROGRESS_TAB, prepareProgress, previewProgress } from "./progress.js";
import { DOCS_COLUMNS, DOCS_TAB, prepareDocs, previewDocs } from "./docs-register.js"; // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3
import { FAMILY_OF, TEMPLATE_IDS, type BookFamily, type TemplateId } from "./template-ids.js";

/**
 * PHASE-0.117 S117-W1 — the BOOK TEMPLATE registry (doc 65 §10). ONE place says, for each kind of book the assistant can keep in the person's Google Sheets:
 * its tab name, its columns, how the person's words become rows (and what is refused), and how the approver reads them.
 * A new book = a template here + a report function — the draft / approve / read-back / Job / binding machinery is shared.
 *
 *   family    what the person asks for ("sổ thu chi" = cashbook, "công nợ" = debts); the BOOK they have is bound by family
 *   template  the layout version actually in their sheet (cashbook_v1 and v2 coexist; a new book gets the family's newest)
 * Money books are APPEND-ONLY (D117-N1). Rows keep the generic positions the write path reads back: B date · C type · D amount · J source_ref.
 */
// [2026-10-17 03:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1

export type { BookFamily, TemplateId } from "./template-ids.js";
export { BOOK_FAMILIES, FAMILY_OF, TEMPLATE_IDS } from "./template-ids.js";
export type { Issue, Prepared, PrepareCtx } from "./debts.js";

export type TemplateDef = {
  id: TemplateId;
  family: BookFamily;
  tab: string;
  columns: readonly string[];
  prepare: (entries: readonly unknown[], c: PrepareCtx) => Prepared;
  preview: (rows: readonly string[][]) => string;
};

export const SHEET_MAX_ENTRY_VND = 500_000_000;

const cashEntry = z.object({
  type: z.enum(["income", "expense"]),
  amount: z.union([z.number(), z.string()]),
  occurred_at: z.string().optional(),
  category: z.string().max(200).optional(),
  description: z.string().max(200).optional(),
  counterparty: z.string().max(200).optional(),
});

function prepareCashbook(template: LedgerTemplate) {
  return (raw: readonly unknown[], c: PrepareCtx): Prepared => {
    const issues: Issue[] = [];
    const entries: LedgerEntry[] = [];
    raw.forEach((r, i) => {
      const p = cashEntry.safeParse(r);
      if (!p.success) {
        for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
        return;
      }
      const e = p.data;
      const amount = parseVnd(e.amount);
      if (amount === null) return void issues.push({ path: [i, "amount"], message: "số tiền chưa rõ — hỏi lại người dùng" });
      const le: LedgerEntry = { type: e.type, amount, occurred_at: e.occurred_at ?? c.today, ...(e.category ? { category: e.category } : {}), ...(e.description ? { description: e.description } : {}), ...(e.counterparty ? { counterparty: e.counterparty } : {}) };
      const bad = checkEntry(le, i, c.today, SHEET_MAX_ENTRY_VND);
      if (bad.length) {
        for (const x of bad) issues.push({ path: [x.index, x.field], message: x.message });
        return;
      }
      entries.push(le);
    });
    if (issues.length) return { ok: false, issues };
    const built = buildRows(entries, { template, ownerUserRef: c.ownerUserRef, sourceRef: c.sourceRef, source: c.source, ...(c.jobId ? { jobId: c.jobId } : {}), nowIso: c.nowIso });
    return { ok: true, rows: built.rows, count: built.rows.length };
  };
}

export const TEMPLATES: Record<TemplateId, TemplateDef> = {
  cashbook_v1: { id: "cashbook_v1", family: "cashbook", tab: DEFAULT_TAB.cashbook_v1, columns: CASHBOOK_COLUMNS.cashbook_v1, prepare: prepareCashbook("cashbook_v1"), preview: previewRows },
  cashbook_v2: { id: "cashbook_v2", family: "cashbook", tab: DEFAULT_TAB.cashbook_v2, columns: CASHBOOK_COLUMNS.cashbook_v2, prepare: prepareCashbook("cashbook_v2"), preview: previewRows },
  debts_v1: { id: "debts_v1", family: "debts", tab: DEBT_TAB, columns: DEBT_COLUMNS, prepare: prepareDebts, preview: previewDebts },
  progress_v1: { id: "progress_v1", family: "progress", tab: PROGRESS_TAB, columns: PROGRESS_COLUMNS, prepare: prepareProgress, preview: previewProgress },
  checklist_v1: { id: "checklist_v1", family: "checklist", tab: CHECKLIST_TAB, columns: CHECKLIST_COLUMNS, prepare: prepareChecklist, preview: previewChecklist },
  plan_v1: { id: "plan_v1", family: "plan", tab: PLAN_TAB, columns: PLAN_COLUMNS, prepare: preparePlan, preview: previewPlan },
  docs_v1: { id: "docs_v1", family: "docs", tab: DOCS_TAB, columns: DOCS_COLUMNS, prepare: prepareDocs, preview: previewDocs },
};

export type FamilyDef = {
  family: BookFamily;
  /** prefix of the Job skill ids: `<skill>.record` / `<skill>.setup` */
  skill: string;
  label: string;
  /** the template a NEW book of this family gets */
  newTemplate: TemplateId;
  /** templates of the family, newest first (the order a binding is looked up in) */
  templates: readonly TemplateId[];
};

export const FAMILIES: Record<BookFamily, FamilyDef> = {
  cashbook: { family: "cashbook", skill: "ledger", label: "sổ thu chi", newTemplate: "cashbook_v2", templates: ["cashbook_v2", "cashbook_v1"] },
  debts: { family: "debts", skill: "debts", label: "sổ công nợ", newTemplate: "debts_v1", templates: ["debts_v1"] },
  progress: { family: "progress", skill: "progress", label: "sổ tiến độ", newTemplate: "progress_v1", templates: ["progress_v1"] },
  checklist: { family: "checklist", skill: "checklist", label: "sổ việc cần làm", newTemplate: "checklist_v1", templates: ["checklist_v1"] },
  plan: { family: "plan", skill: "plan", label: "sổ kế hoạch", newTemplate: "plan_v1", templates: ["plan_v1"] },
  // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 — tạo sổ = đồng ý MỘT lần (Q121-14): từ đó mỗi tài liệu lưu xong tự nối một dòng, không duyệt từng dòng
  docs: { family: "docs", skill: "docs", label: "sổ tài liệu", newTemplate: "docs_v1", templates: ["docs_v1"] },
};

/** the title of the ONE workbook the assistant creates for a person ("Sổ của tôi"): every book is a tab of it (D117-W1) */
export const WORKBOOK_TITLE = "Sổ của tôi";

export const isTemplateId = (s: unknown): s is TemplateId => typeof s === "string" && (TEMPLATE_IDS as readonly string[]).includes(s);
export const isFamily = (s: unknown): s is BookFamily => typeof s === "string" && Object.hasOwn(FAMILIES, s);
export const familyOfTemplate = (t: TemplateId): BookFamily => FAMILY_OF[t];

/** which family does the model's `book` argument name? (absent ⇒ the cash book, so every older call keeps working) */
export function familyFromInput(raw: unknown): BookFamily | null {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>).book : undefined;
  if (v === undefined || v === "") return "cashbook";
  return isFamily(v) ? v : null;
}
