import { z } from "zod";
import { recordId } from "./sheet-ledger.js";
import type { Issue, Prepared, PrepareCtx } from "./debts.js";

/**
 * PHASE-0.117 S117-C1 — `checklist_v1`: the to-do list (việc cần làm). NOT money, so a task may change — but the Sheet is only ever APPENDED to (R-JN-15, owner 2026-10-17 "đổi sang nối thêm"): a change is a NEW row for the same record_id with version+1 and the report reads the NEWEST version of each task. Only
 * the editor says which version it saw (`expected_version`); the cell refuses when the task has moved on (nobody's change is
 * overwritten) and READS THE NEW ROWS BACK. A row is never edited or deleted: "bỏ việc" = a new row with status `void`.
 * Same column positions the generic write path reads back: B created_at · C type · D done(0|1) · J source_ref.
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../65-FOUR-ROLES-SHEETS-NOTEBOOK-CELL-LEDGER-CALENDAR.md §10.
 */
// [2026-10-17 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1

export const CHECKLIST_COLUMNS = ["record_id", "created_at", "type", "done", "title", "assignee", "due_date", "priority", "source", "source_ref", "note", "job_id", "created_by", "updated_at", "version", "status"] as const;
export const CHECKLIST_TAB = "CongViec";
export const PRIORITIES = ["low", "normal", "high"] as const;
const IX = Object.fromEntries(CHECKLIST_COLUMNS.map((c, i) => [c, i])) as Record<(typeof CHECKLIST_COLUMNS)[number], number>;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string): boolean => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v);

export const checklistItemSchema = z.object({
  title: z.string().trim().min(1).max(160),
  assignee: z.string().trim().max(80).optional(),
  due_date: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  note: z.string().max(200).optional(),
});

/** NEW items (append). done = 0, version = 1 */
export function prepareChecklist(raw: readonly unknown[], c: PrepareCtx): Prepared {
  const issues: Issue[] = [];
  const items: { title: string; assignee: string; due: string; priority: string; note: string }[] = [];
  raw.forEach((r, i) => {
    const p = checklistItemSchema.safeParse(r);
    if (!p.success) {
      for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
      return;
    }
    const e = p.data;
    const due = e.due_date ?? "";
    if (due !== "" && !validDate(due)) return void issues.push({ path: [i, "due_date"], message: "hạn phải dạng YYYY-MM-DD" });
    items.push({ title: e.title, assignee: e.assignee ?? "", due, priority: e.priority ?? "normal", note: e.note ?? "" });
  });
  if (issues.length) return { ok: false, issues };
  const rows = items.map((e, i) => [recordId(c.ownerUserRef, c.sourceRef, i + 1, "task"), c.today, "task", "0", cell(e.title), cell(e.assignee), e.due, e.priority, c.source, c.sourceRef, cell(e.note), c.jobId ?? "", c.ownerUserRef.slice(0, 8), c.nowIso, "1", "active"]);
  return { ok: true, rows, count: rows.length };
}

export function previewChecklist(rows: readonly string[][]): string {
  return rows.map((r) => `☐ ${r[4]}${r[5] ? ` · ${r[5]}` : ""}${r[6] ? ` · hạn ${r[6]}` : ""}${r[7] === "high" ? " · ưu tiên cao" : ""}${r[10] ? ` · ${r[10]}` : ""}`).join("\n");
}

/* ---------------- editing in place: validated changes ---------------- */

export const checklistChangesSchema = z
  .object({
    done: z.union([z.boolean(), z.literal(0), z.literal(1), z.enum(["0", "1"])]).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    assignee: z.string().trim().max(80).optional(),
    due_date: z.string().optional(),
    priority: z.enum(PRIORITIES).optional(),
    note: z.string().max(200).optional(),
    status: z.enum(["active", "void"]).optional(),
  })
  .strict();

export const checklistUpdateSchema = z.object({
  record_id: z.string().regex(/^task_[0-9a-f]{16}$/, "record_id lấy từ sheets.report"),
  expected_version: z.number().int().min(1).max(100_000),
  changes: checklistChangesSchema,
});
export type ChecklistUpdate = z.infer<typeof checklistUpdateSchema>;

/** draft-time check of an edit list: at least one change per item, valid dates, no duplicate ids */
export function prepareChecklistUpdates(raw: readonly unknown[]): { ok: true; items: ChecklistUpdate[] } | { ok: false; issues: Issue[] } {
  const issues: Issue[] = [];
  const items: ChecklistUpdate[] = [];
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    const p = checklistUpdateSchema.safeParse(r);
    if (!p.success) {
      for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
      return;
    }
    const e = p.data;
    if (Object.keys(e.changes).length === 0) return void issues.push({ path: [i, "changes"], message: "chưa nói sửa gì — hỏi lại người dùng" });
    if (e.changes.due_date !== undefined && e.changes.due_date !== "" && !validDate(e.changes.due_date)) return void issues.push({ path: [i, "changes", "due_date"], message: "hạn phải dạng YYYY-MM-DD" });
    if (seen.has(e.record_id)) return void issues.push({ path: [i, "record_id"], message: "một việc chỉ sửa một lần trong một nháp" });
    seen.add(e.record_id);
    items.push(e);
  });
  return issues.length ? { ok: false, issues } : { ok: true, items };
}

/** the new row = the newest row + the changes, version+1, updated_at (and `source_ref` of THIS change when given, so a retry can be recognised). Pure. */
export function applyChanges(row: readonly string[], changes: ChecklistUpdate["changes"], nowIso: string, sourceRef?: string): string[] {
  const out = CHECKLIST_COLUMNS.map((_, i) => row[i] ?? "");
  if (changes.done !== undefined) out[IX.done] = changes.done === true || changes.done === 1 || changes.done === "1" ? "1" : "0";
  if (changes.title !== undefined) out[IX.title] = cell(changes.title);
  if (changes.assignee !== undefined) out[IX.assignee] = cell(changes.assignee);
  if (changes.due_date !== undefined) out[IX.due_date] = changes.due_date;
  if (changes.priority !== undefined) out[IX.priority] = changes.priority;
  if (changes.note !== undefined) out[IX.note] = cell(changes.note);
  if (changes.status !== undefined) out[IX.status] = changes.status;
  out[IX.updated_at] = nowIso;
  out[IX.version] = String((Number(row[IX.version] ?? "1") || 1) + 1);
  if (sourceRef !== undefined && sourceRef !== "") out[IX.source_ref] = sourceRef;
  return out;
}

/** record_id → its NEWEST row (highest version, later position on a tie) and its 1-based sheet row number. Rows that are not valid tasks are skipped. Pure. */
export function latestRows(rows: readonly string[][]): Map<string, { n: number; row: string[]; version: number }> {
  const out = new Map<string, { n: number; row: string[]; version: number }>();
  rows.forEach((r, i) => {
    if (i === 0) return;
    const id = r[IX.record_id] ?? "";
    const version = Number(r[IX.version] ?? "");
    if (!/^task_[0-9a-f]{16}$/.test(id) || !Number.isInteger(version) || version < 1) return;
    const had = out.get(id);
    if (!had || version >= had.version) out.set(id, { n: i + 1, row: [...r], version });
  });
  return out;
}

/** what the approver reads: "việc X → xong · hạn 20/10" */
export function previewUpdates(items: readonly ChecklistUpdate[]): string {
  return items
    .map((u) => {
      const c = u.changes;
      const parts = [
        c.done !== undefined ? (c.done === true || c.done === 1 || c.done === "1" ? "đánh dấu XONG" : "bỏ dấu xong") : "",
        c.title !== undefined ? `đổi tên → “${c.title}”` : "",
        c.assignee !== undefined ? `giao cho ${c.assignee || "(không ai)"}` : "",
        c.due_date !== undefined ? `hạn → ${c.due_date || "(bỏ hạn)"}` : "",
        c.priority !== undefined ? `ưu tiên → ${c.priority}` : "",
        c.note !== undefined ? "sửa ghi chú" : "",
        c.status === "void" ? "BỎ việc này" : c.status === "active" ? "mở lại" : "",
      ].filter(Boolean);
      return `Việc ${u.record_id.slice(0, 9)}… (phiên bản ${u.expected_version}): ${parts.join(" · ")}`;
    })
    .join("\n");
}

/** true when a stored row already equals `applyChanges` of the version the editor saw — an idempotent retry */
export function rowSatisfies(row: readonly string[], changes: ChecklistUpdate["changes"], expectedVersion: number): boolean {
  if ((Number(row[IX.version] ?? "") || 0) <= expectedVersion) return false;
  const probe = applyChanges(row, changes, row[IX.updated_at] ?? "");
  return CHECKLIST_COLUMNS.every((c, i) => c === "version" || c === "updated_at" || (probe[i] ?? "") === (row[i] ?? ""));
}

/* ---------------- report ---------------- */

export type TaskState = { record_id: string; title: string; done: boolean; assignee: string; due_date: string; priority: string; version: number; overdue: boolean; days_late: number | null; note: string };
export type ChecklistSummary = {
  contract: "checklist-summary@1";
  as_of: string;
  rows_read: number;
  rows_used: number;
  counts: { open: number; done: number; overdue: number; void: number };
  open: TaskState[];
  done_recent: TaskState[];
  bad_rows: number[];
  /** older versions of tasks that were changed later (history kept in the sheet, not counted) */
  superseded: number;
};

const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** Pure. `rows[0]` is the header. Void rows are counted, not listed. `done_recent` = the 10 most recently updated finished tasks. */
export function summarizeChecklist(rows: readonly string[][], today: string, filter: { assignee?: string; only?: "open" | "done" } = {}): ChecklistSummary {
  const header = rows[0] ?? [];
  const out: ChecklistSummary = { contract: "checklist-summary@1", as_of: today, rows_read: Math.max(0, rows.length - 1), rows_used: 0, counts: { open: 0, done: 0, overdue: 0, void: 0 }, open: [], done_recent: [], bad_rows: [], superseded: 0 };
  if (!CHECKLIST_COLUMNS.every((c) => header.includes(c))) return out;
  const at = (r: readonly string[], c: (typeof CHECKLIST_COLUMNS)[number]): string => r[header.indexOf(c)] ?? "";
  const newest = latestRows(rows);
  const doneList: (TaskState & { upd: string })[] = [];
  const want = (filter.assignee ?? "").trim().toLowerCase();
  rows.slice(1).forEach((r, k) => {
    if (at(r, "record_id") === "" && at(r, "title") === "") return;
    const ver = Number(at(r, "version"));
    const done = at(r, "done");
    const due = at(r, "due_date");
    if (at(r, "type") !== "task" || !/^task_[0-9a-f]{16}$/.test(at(r, "record_id")) || (done !== "0" && done !== "1") || !Number.isInteger(ver) || ver < 1 || at(r, "title") === "" || (due !== "" && !validDate(due)) || !["active", "void"].includes(at(r, "status"))) return void out.bad_rows.push(k + 2);
    // the sheet only grows: every change is a new row, so only the NEWEST version of a task counts
    if (newest.get(at(r, "record_id"))?.n !== k + 2) return void (out.superseded += 1);
    if (at(r, "status") === "void") return void (out.counts.void += 1);
    if (want !== "" && at(r, "assignee").trim().toLowerCase() !== want) return;
    out.rows_used += 1;
    const isDone = done === "1";
    const late = !isDone && due !== "" && due < today;
    const t: TaskState = { record_id: at(r, "record_id"), title: at(r, "title"), done: isDone, assignee: at(r, "assignee"), due_date: due, priority: at(r, "priority"), version: ver, overdue: late, days_late: late ? dayDiff(today, due) : null, note: at(r, "note") };
    if (isDone) {
      out.counts.done += 1;
      doneList.push({ ...t, upd: at(r, "updated_at") });
    } else {
      out.counts.open += 1;
      if (late) out.counts.overdue += 1;
      out.open.push(t);
    }
  });
  const rank = (p: string) => (p === "high" ? 0 : p === "normal" ? 1 : 2);
  out.open.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (b.days_late ?? 0) - (a.days_late ?? 0) || rank(a.priority) - rank(b.priority) || (a.due_date || "9999").localeCompare(b.due_date || "9999") || a.title.localeCompare(b.title));
  out.done_recent = doneList.sort((a, b) => b.upd.localeCompare(a.upd)).slice(0, 10).map(({ upd: _u, ...t }) => t);
  if (filter.only === "open") out.done_recent = [];
  if (filter.only === "done") out.open = [];
  return out;
}

