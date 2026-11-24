import { CASHBOOK_COLUMNS, type LedgerTemplate } from "./sheet-ledger.js";
import { DEBT_COLUMNS } from "./debts.js";
import { PROGRESS_COLUMNS } from "./progress.js";
import { CHECKLIST_COLUMNS } from "./checklist.js";
import { PLAN_COLUMNS } from "./plan.js";

/**
 * PHASE-0.117 S117-K1 (journal-first, owner 2026-10-17) — the PURE half of "journal before Sheet" (R-JN-15): turn the rows the cash book is about to append into
 * `journal-entry@1.1.0` drafts (core/kg-hub/contracts/JOURNAL-ENTRY-v1.json). The Sheet is the MIRROR; the journal row is the truth, and it exists BEFORE the Sheet is touched.
 * No IO here: the door to the site (`journal.record`, a CELL-system MCP tool) and the wiring into the approve path wait for the site to expose it
 * (doc 66 of PHASE-0.117 is the contract the site is asked to meet). One row per cash entry — "đáng nhớ" as its own item (R-JN-12 / R-JN-19).
 *
 * Rules kept: references to the Job only (`source_type: job`, key `job:<record_id>` — the SITE adds the blog segment); the model never sets `verified`;
 * `mirror.sheet = pending` until the cell reports the read-back (then `ok` + row range, or `failed`).
 */
// [2026-10-17 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1

export const CASH_KIND = "fin.cash";

export type JournalDraft = {
  contract: "journal-entry@1.1.0";
  kind: string;
  title: string;
  doc_date: string;
  summary: string;
  state: "captured";
  card: Record<string, string | number>;
  source_type: "job";
  source_ref: string;
  idempotency_key: string;
  origin: { surface: "job"; ref: string };
  mirror: { sheet: "pending" };
  /** [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 (job-link@1, BS-4) — the Job this row is written inside: the site opens / finds the JB- header and links the row. An older site ignores the key. */
  job?: JournalJobLink;
};

/** job-link@1 block a cell sends with journal.record (site core/kg-hub/contracts/JOB-LINK-v1.json) */
export type JournalJobLink = { job_id: string; role: "input" | "output" | "evidence" | "lesson"; step_ref?: string; version_ref?: string; status?: "running" | "done" | "failed"; goal?: string };

/** a cell job id the site accepts (job_[0-9A-Za-z]{10,40}); anything else ⇒ no link (never a wrong one) */
export const JOB_ID_RE = /^job_[0-9A-Za-z]{10,40}$/;

/** the drafts of one Job, each linked to it (role output = the Job made this row). Pure. */
export function linkDraftsToJob(drafts: JournalDraft[], jobId: string, stepRef?: string): JournalDraft[] {
  if (!JOB_ID_RE.test(jobId)) return drafts;
  const step = stepRef && /^[a-z][a-z0-9_]{0,39}$/.test(stepRef) ? stepRef : undefined;
  return drafts.map((d) => ({ ...d, job: { job_id: jobId, role: "output", ...(step ? { step_ref: step } : {}) } }));
}

const vnd = (n: number): string => `${n.toLocaleString("vi-VN")} ₫`;

/** rows of ONE append (as `buildRows` made them) → drafts. Rows that do not match the template's width are skipped (the caller refuses the draft before this). */
export function cashbookJournalDrafts(rows: readonly (readonly string[])[], template: LedgerTemplate): JournalDraft[] {
  const cols = CASHBOOK_COLUMNS[template];
  const at = (r: readonly string[], c: string): string => r[cols.indexOf(c)] ?? "";
  const out: JournalDraft[] = [];
  for (const r of rows) {
    if (r.length < cols.length - (template === "cashbook_v2" ? 2 : 0)) continue;
    const id = at(r, "record_id");
    const type = at(r, "type");
    const amount = Number(at(r, "amount"));
    if (!/^cb_[0-9a-f]{16}$/.test(id) || (type !== "income" && type !== "expense") || !Number.isSafeInteger(amount) || amount <= 0) continue;
    const who = at(r, "counterparty") || at(r, "category") || at(r, "description");
    const reverses = at(r, "reverses");
    const card: Record<string, string | number> = { type, amount, currency: at(r, "currency") || "VND" };
    for (const k of ["category", "counterparty", "description", "reverses"] as const) if (at(r, k) !== "") card[k] = at(r, k);
    if (at(r, "status") !== "" && at(r, "status") !== "active") card.status = at(r, "status"); // "reversal": the report must be able to leave the pair out (K1c)
    const title = `${reverses ? "Đảo " : ""}${type === "income" ? "Thu" : "Chi"} ${vnd(amount)}${who ? ` — ${who}` : ""}`.slice(0, 255);
    out.push({
      contract: "journal-entry@1.1.0",
      kind: CASH_KIND,
      title,
      doc_date: at(r, "occurred_at"),
      summary: title,
      state: "captured",
      card,
      source_type: "job",
      source_ref: id,
      idempotency_key: `job:${id}`,
      origin: { surface: "job", ref: at(r, "job_id") || at(r, "source_ref") },
      mirror: { sheet: "pending" },
    });
  }
  return out;
}

/* ---------------- K1d (2026-10-18): the other four books, same shape ---------------- */
// [2026-10-18 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1d — debts · progress · checklist · plan are journal-first too (doc 66 §9)

export const DEBT_KIND = "fin.debt";
export const PROGRESS_KIND = "task.progress";
export const TODO_KIND = "task.todo";
export const PLAN_KIND = "fin.plan";

type Cols = readonly string[];
const getter = (cols: Cols) => (r: readonly string[], c: string): string => r[cols.indexOf(c)] ?? "";
const draft = (kind: string, title: string, docDate: string, card: Record<string, string | number>, sourceRef: string, key: string, originRef: string): JournalDraft => ({
  contract: "journal-entry@1.1.0",
  kind,
  title: title.slice(0, 255),
  doc_date: docDate,
  summary: title.slice(0, 255),
  state: "captured",
  card,
  source_type: "job",
  source_ref: sourceRef,
  idempotency_key: key,
  origin: { surface: "job", ref: originRef },
  mirror: { sheet: "pending" },
});
const put = (card: Record<string, string | number>, r: readonly string[], g: (r: readonly string[], c: string) => string, keys: readonly string[]): void => {
  for (const k of keys) if (g(r, k) !== "") card[k] = g(r, k);
};

export function debtsJournalDrafts(rows: readonly (readonly string[])[]): JournalDraft[] {
  const g = getter(DEBT_COLUMNS);
  const out: JournalDraft[] = [];
  for (const r of rows) {
    const id = g(r, "record_id");
    const type = g(r, "type");
    const dir = g(r, "direction");
    const amount = Number(g(r, "amount"));
    if (r.length < DEBT_COLUMNS.length || !/^debt_[0-9a-f]{16}$/.test(id) || (type !== "open" && type !== "settle") || (dir !== "receivable" && dir !== "payable") || !Number.isSafeInteger(amount) || amount <= 0) continue;
    const party = g(r, "party");
    const who = dir === "receivable" ? (type === "open" ? `${party} NỢ mình` : `${party} TRẢ mình`) : type === "open" ? `mình NỢ ${party}` : `mình TRẢ ${party}`;
    const card: Record<string, string | number> = { type, direction: dir, party, amount, currency: g(r, "currency") || "VND" };
    put(card, r, g, ["due_date", "note"]);
    out.push(draft(DEBT_KIND, `${who} ${vnd(amount)}`, g(r, "occurred_at"), card, id, `job:${id}`, g(r, "job_id") || g(r, "source_ref")));
  }
  return out;
}

const PROGRESS_LABEL: Record<string, string> = { planned: "chưa bắt đầu", doing: "đang làm", blocked: "đang vướng", done: "xong" };
export function progressJournalDrafts(rows: readonly (readonly string[])[]): JournalDraft[] {
  const g = getter(PROGRESS_COLUMNS);
  const out: JournalDraft[] = [];
  for (const r of rows) {
    const id = g(r, "record_id");
    const pct = Number(g(r, "percent"));
    const status = g(r, "status");
    if (r.length < PROGRESS_COLUMNS.length || !/^prog_[0-9a-f]{16}$/.test(id) || !Number.isInteger(pct) || pct < 0 || pct > 100 || !(status in PROGRESS_LABEL) || g(r, "subject") === "") continue;
    const card: Record<string, string | number> = { subject: g(r, "subject"), percent: pct, status };
    put(card, r, g, ["assignee", "due_date", "note"]);
    out.push(draft(PROGRESS_KIND, `${g(r, "subject")}: ${pct}% (${PROGRESS_LABEL[status]})`, g(r, "occurred_at"), card, id, `job:${id}`, g(r, "job_id") || g(r, "source_ref")));
  }
  return out;
}

/** every VERSION of a task is one journal row (key `job:<task id>.v<version>`): the journal keeps the history, the report reads the newest */
export function checklistJournalDrafts(rows: readonly (readonly string[])[]): JournalDraft[] {
  const g = getter(CHECKLIST_COLUMNS);
  const out: JournalDraft[] = [];
  for (const r of rows) {
    const id = g(r, "record_id");
    const ver = Number(g(r, "version"));
    const done = g(r, "done");
    if (r.length < CHECKLIST_COLUMNS.length || !/^task_[0-9a-f]{16}$/.test(id) || !Number.isInteger(ver) || ver < 1 || (done !== "0" && done !== "1") || g(r, "title") === "") continue;
    const card: Record<string, string | number> = { title: g(r, "title"), done: Number(done), version: ver, priority: g(r, "priority") || "normal", status: g(r, "status") || "active" };
    put(card, r, g, ["assignee", "due_date", "note"]);
    const day = (g(r, "updated_at") || g(r, "created_at")).slice(0, 10);
    out.push(draft(TODO_KIND, `${done === "1" ? "☑" : "☐"} ${g(r, "title")}${g(r, "status") === "void" ? " (đã bỏ)" : ""}`, /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : g(r, "created_at"), card, id, `job:${id}.v${ver}`, g(r, "job_id") || g(r, "source_ref")));
  }
  return out;
}

const METRIC_LABEL: Record<string, string> = { income: "THU", expense: "CHI (tối đa)", net: "LÃI" };
export function planJournalDrafts(rows: readonly (readonly string[])[]): JournalDraft[] {
  const g = getter(PLAN_COLUMNS);
  const out: JournalDraft[] = [];
  for (const r of rows) {
    const id = g(r, "record_id");
    const target = Number(g(r, "target"));
    const metric = g(r, "metric");
    if (r.length < PLAN_COLUMNS.length || !/^plan_[0-9a-f]{16}$/.test(id) || !(metric in METRIC_LABEL) || !Number.isSafeInteger(target) || target <= 0 || g(r, "name") === "") continue;
    const card: Record<string, string | number> = { name: g(r, "name"), metric, target, period_start: g(r, "period_start"), period_end: g(r, "period_end") };
    if (g(r, "status") !== "" && g(r, "status") !== "active") card.status = g(r, "status");
    put(card, r, g, ["note"]);
    out.push(draft(PLAN_KIND, `${g(r, "status") === "void" ? "Hủy kế hoạch" : "Kế hoạch"} “${g(r, "name")}”: ${METRIC_LABEL[metric]} ${vnd(target)} · ${g(r, "period_start")} → ${g(r, "period_end")}`, g(r, "period_start"), card, id, `job:${id}`, g(r, "job_id") || g(r, "source_ref")));
  }
  return out;
}

/** rows of ONE write → drafts, by the family the record ids say (cb_ · debt_ · prog_ · task_ · plan_). Mixed or unknown rows ⇒ []. Pure. */
export function journalDraftsOfRows(rows: readonly (readonly string[])[]): JournalDraft[] {
  const first = rows[0]?.[0] ?? "";
  const prefix = /^([a-z]+)_[0-9a-f]{16}$/.exec(first)?.[1] ?? "";
  if (!rows.every((r) => (r[0] ?? "").startsWith(prefix + "_"))) return [];
  switch (prefix) {
    case "cb":
      return cashbookJournalDrafts(rows, (rows[0]?.length ?? 0) === 15 ? "cashbook_v2" : "cashbook_v1");
    case "debt":
      return debtsJournalDrafts(rows);
    case "prog":
      return progressJournalDrafts(rows);
    case "task":
      return checklistJournalDrafts(rows);
    case "plan":
      return planJournalDrafts(rows);
    default:
      return [];
  }
}

/**
 * [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c (R-JN-23) — the EXPORT mapper: journal items → rows in the column order of a book template, so a Google Sheet tab or an Excel
 * sheet is BUILT FROM the journal. Column J (`source_ref`) carries the RECORD id (+ `.v<n>` for a checklist version): exporting again appends only what the
 * sheet does not have yet. Pure; an item that is not an object becomes nothing (export, not a report: no bad-row listing needed).
 */
const TYPE_OF_TEMPLATE: Record<string, string> = { progress_v1: "progress", checklist_v1: "task", plan_v1: "plan" };
export function journalItemsToTemplateRows(items: readonly unknown[], columns: readonly string[], template: string): string[][] {
  const out: string[][] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as { source_ref?: unknown; doc_date?: unknown; card?: unknown; created_at?: unknown; updated_at?: unknown; origin?: { ref?: unknown } };
    const card = (it.card && typeof it.card === "object" ? it.card : {}) as Record<string, unknown>;
    const s = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
    const ref = s(it.source_ref);
    const id = ref.replace(/\.v\d+$/, "");
    const version = s(card.version);
    out.push(
      columns.map((c) => {
        switch (c) {
          case "record_id":
            return id;
          case "occurred_at":
            return s(it.doc_date);
          case "created_at":
            return template === "checklist_v1" ? s(it.doc_date) : s(it.created_at);
          case "updated_at":
            return s(it.updated_at);
          case "type":
            return s(card.type) || TYPE_OF_TEMPLATE[template] || "";
          case "source":
            return "journal";
          case "source_ref":
            return template === "checklist_v1" && version ? `${id}.v${version}` : id;
          case "job_id":
            return s(it.origin?.ref);
          case "created_by":
            return "";
          case "currency":
            return s(card.currency) || "VND";
          case "status":
            return s(card.status) || "active";
          default:
            return s(card[c]);
        }
      }),
    );
  }
  return out;
}

/**
 * PHASE-0.117 S117-K1c (R-JN-16) — the INVERSE: journal items (`journal.find` answers of kind fin.cash) → rows in the cashbook_v2 column order, so the ONE adding-up function
 * (`summarize` in sheet-ledger.ts: pair-reversal, by day, by category, bad-row list) works on the journal exactly as on the Sheet. Pure; an item that is not a cash entry becomes a
 * deliberately broken row (so it is LISTED in bad_rows, never silently dropped or summed).
 */
export function journalItemsToCashRows(items: readonly unknown[]): string[][] {
  const cols = CASHBOOK_COLUMNS.cashbook_v2;
  const rows: string[][] = [[...cols]];
  for (const raw of items) {
    const it = (raw && typeof raw === "object" ? raw : {}) as { source_ref?: unknown; doc_date?: unknown; card?: unknown; created_at?: unknown; origin?: { ref?: unknown } };
    const card = (it.card && typeof it.card === "object" ? it.card : {}) as Record<string, unknown>;
    const s = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
    const row = cols.map(() => "");
    const set = (c: string, v: string): void => { row[cols.indexOf(c)] = v; };
    if (!raw || typeof raw !== "object") {
      set("record_id", "invalid"); // not an object at all: still a LISTED bad row
      set("type", "invalid");
      rows.push(row);
      continue;
    }
    set("record_id", s(it.source_ref));
    set("occurred_at", s(it.doc_date));
    set("type", s(card.type));
    set("amount", s(card.amount));
    set("currency", s(card.currency) || "VND");
    for (const k of ["category", "description", "counterparty", "reverses", "status"] as const) set(k, s(card[k]));
    set("job_id", s(it.origin?.ref));
    set("created_at", s(it.created_at));
    rows.push(row);
  }
  return rows;
}

/** what the cell tells the site AFTER the read-back: the mirror of those journal rows is ok (with the range) or failed (with a code). Pure shape. */
export type MirrorReport = { idempotency_keys: string[]; sheet: "ok" | "failed"; row_ref?: string; error_code?: string };

export function mirrorReport(drafts: readonly JournalDraft[], outcome: { ok: true; range: string } | { ok: false; code: string }): MirrorReport {
  const keys = drafts.map((d) => d.idempotency_key);
  return outcome.ok ? { idempotency_keys: keys, sheet: "ok", row_ref: outcome.range.slice(0, 120) } : { idempotency_keys: keys, sheet: "failed", error_code: /^[a-z0-9_]{1,40}$/.test(outcome.code) ? outcome.code : "write_failed" };
}
