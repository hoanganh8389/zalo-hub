/**
 * PHASE-0.117 S117-W1 — the ids of the book templates, in ONE dependency-free file (the workspace bundle contract and the registry both import it).
 * Add an id here ONLY together with its template in book-templates.ts. The site's BizCity_Sheet_Bindings::TEMPLATES must list the same ids.
 */
// [2026-10-17 03:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1

export const BOOK_FAMILIES = ["cashbook", "debts", "progress", "checklist", "plan", "docs"] as const; // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3: + docs (tab TaiLieu, gương của sổ tài liệu)
export type BookFamily = (typeof BOOK_FAMILIES)[number];

export const TEMPLATE_IDS = ["cashbook_v1", "cashbook_v2", "debts_v1", "progress_v1", "checklist_v1", "plan_v1", "docs_v1"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const FAMILY_OF: Record<TemplateId, BookFamily> = { cashbook_v1: "cashbook", cashbook_v2: "cashbook", debts_v1: "debts", progress_v1: "progress", checklist_v1: "checklist", plan_v1: "plan", docs_v1: "docs" };
