// @axis twin-agent-axis@1 surface channel
import { getDb } from "../db/index.js";
import type { ComposioErrorKind, ComposioResult } from "../composio/composio-client.js";
import { extractUpdatedRange, extractValues, keyColumnRange, quoteTab, verifyReadBack } from "./sheet-ledger.js";
import { TEMPLATES } from "./book-templates.js";
import { FAMILY_OF, type TemplateId } from "./template-ids.js";

/**
 * PHASE-0.117 S117-S7/W1 — "no book yet? the assistant makes one": create a spreadsheet in the person's OWN Google Drive (or ADD A TAB to the workbook they already have),
 * write the template header, READ IT BACK, bind it, then (optionally) write the first entries — all inside ONE approved draft (`sheets.create_book`).
 *
 *   one book per person   an existing binding (site bundle or this table) ⇒ the draft is refused upstream; here `ready` ⇒ nothing is created again
 *   crash-safe            the file id is saved BEFORE the header is written (`creating`): a retry reuses that file — never a second spreadsheet
 *   proof                 header read back ⇒ `ready`; the first rows are deduped by SOURCE and read back like any ledger write
 * The Composio slugs / argument names are CANDIDATES until run on a real account (executor stays `coded`, not `verified`).
 */
// [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
// [2026-10-17 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — generalised from the cash book to every template (debts, …); add_tab mode

export const CREATE_SLUG = "GOOGLESHEETS_CREATE_GOOGLE_SHEET1";
const INFO_SLUG = "GOOGLESHEETS_GET_SPREADSHEET_INFO";
const GET_SLUG = "GOOGLESHEETS_BATCH_GET";
const ADD_TAB_SLUG = "GOOGLESHEETS_ADD_SHEET";
const APPEND_SLUG = "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND";

export type Exec = (slug: string, args: Record<string, unknown>) => Promise<ComposioResult<unknown>>;
/** `add_to` = the workbook the person ALREADY has: the book becomes a new tab of it (never a second file) */
export type SetupArgs = { title: string; template: TemplateId; tab: string; values: string[][]; source_ref: string; add_to?: { spreadsheet_id: string } };

export type CellBinding = { tenant_id: number; user_ref: string; template: TemplateId; spreadsheet_id: string; tab: string; state: "creating" | "ready"; adopted: number };
const now = () => new Date().toISOString();

export async function getCellBinding(tenantId: number, userRef: string, template?: string): Promise<CellBinding | null> {
  const rows = await getDb().all<CellBinding>("SELECT * FROM cell_sheet_bindings WHERE tenant_id = ? AND user_ref = ?" + (template ? " AND template = ?" : ""), template ? [tenantId, userRef, template] : [tenantId, userRef]);
  return rows[0] ?? null;
}

/** the binding the cell may USE for this person: ready and not yet adopted by the site. `selector` = one template id OR a whole family (newest template first) */
export async function usableCellBinding(tenantId: number, userRef: string, selector?: string): Promise<CellBinding | null> {
  const rows = await getDb().all<CellBinding>("SELECT * FROM cell_sheet_bindings WHERE tenant_id = ? AND user_ref = ? AND state = 'ready' AND adopted = 0 ORDER BY template DESC", [tenantId, userRef]);
  return rows.find((r) => !selector || r.template === selector || FAMILY_OF[r.template] === selector) ?? null;
}

/** the workbook (spreadsheet id) the cell created for this person, ready or half-made — a new book becomes a tab of it */
export async function cellWorkbookOf(tenantId: number, userRef: string): Promise<string> {
  const rows = await getDb().all<CellBinding>("SELECT * FROM cell_sheet_bindings WHERE tenant_id = ? AND user_ref = ? AND adopted = 0 ORDER BY created_at ASC", [tenantId, userRef]);
  return rows[0]?.spreadsheet_id ?? "";
}

async function saveBinding(tenantId: number, userRef: string, template: TemplateId, spreadsheetId: string, tab: string, state: "creating" | "ready"): Promise<void> {
  const t = now();
  const had = await getCellBinding(tenantId, userRef, template);
  if (had) await getDb().run("UPDATE cell_sheet_bindings SET spreadsheet_id = ?, tab = ?, state = ?, adopted = 0, updated_at = ? WHERE tenant_id = ? AND user_ref = ? AND template = ?", [spreadsheetId, tab, state, t, tenantId, userRef, template]);
  else await getDb().run("INSERT INTO cell_sheet_bindings (tenant_id, user_ref, template, spreadsheet_id, tab, state, adopted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)", [tenantId, userRef, template, spreadsheetId, tab, state, t, t]);
}

/** the site's bundle now carries these sheets ⇒ the site owns them; the cell stops using its own copy */
export async function markCellBindingsAdopted(tenantId: number, userRef: string, sheets: { template: string; spreadsheet_id: string }[]): Promise<void> {
  for (const s of sheets) await getDb().run("UPDATE cell_sheet_bindings SET adopted = 1, updated_at = ? WHERE tenant_id = ? AND user_ref = ? AND template = ? AND spreadsheet_id = ?", [now(), tenantId, userRef, s.template, s.spreadsheet_id]);
}

/* ---------- reading Composio's answers (the shape varies by tool version) ---------- */

export function extractSpreadsheetId(data: unknown): string {
  let found = "";
  const walk = (n: unknown, depth: number): void => {
    if (found || depth > 6 || n === null || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    for (const k of ["spreadsheetId", "spreadsheet_id"]) if (typeof o[k] === "string" && /^[A-Za-z0-9_-]{20,80}$/.test(o[k] as string)) { found = o[k] as string; return; }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  return found;
}

/** title of the first tab (`sheets[0].properties.title`) wherever the answer nests it; "" when absent */
export function extractFirstTab(data: unknown): string {
  let found = "";
  const walk = (n: unknown, depth: number): void => {
    if (found || depth > 6 || n === null || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (Array.isArray(o.sheets) && o.sheets.length > 0) {
      const p = (o.sheets[0] as { properties?: { title?: unknown } } | undefined)?.properties;
      if (p && typeof p.title === "string" && p.title.trim() !== "") { found = p.title.trim(); return; }
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  return /^[^[\]*?:\\/!']{1,60}$/.test(found) ? found : "";
}

/** every tab title of a spreadsheet-info answer */
export function extractTabs(data: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown, depth: number): void => {
    if (depth > 6 || n === null || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (Array.isArray(o.sheets)) {
      for (const sh of o.sheets) { const t = (sh as { properties?: { title?: unknown } } | null)?.properties?.title; if (typeof t === "string") out.push(t.trim()); }
      return;
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  return out;
}

export type SetupOutcome =
  | { ok: true; data: { spreadsheet_id: string; tab: string; updatedRange: string; created: boolean; already: boolean; tab_added?: boolean } }
  | { ok: false; error: { kind: ComposioErrorKind; status: number; message: string }; hint?: string }
  | { ok: false; readBackFailed: true; stage: "header" | "rows"; spreadsheet_id: string; tab: string };

const COLS = (t: TemplateId): readonly string[] => TEMPLATES[t].columns;
const lastCol = (t: TemplateId) => String.fromCharCode(64 + COLS(t).length);

async function headerOk(exec: Exec, id: string, tab: string, template: TemplateId): Promise<boolean | null> {
  const g = await exec(GET_SLUG, { spreadsheet_id: id, ranges: [`${quoteTab(tab)}!A1:${lastCol(template)}1`] });
  if (!g.ok) return null;
  const h = (extractValues(g.data)[0] ?? []).map((c) => c.trim());
  return COLS(template).every((c, i) => h[i] === c);
}

async function sourceAlreadyThere(exec: Exec, id: string, tab: string, sourceRef: string): Promise<boolean> {
  for (let from = 2, page = 0; page < 4; page++, from += 5000) {
    const g = await exec(GET_SLUG, { spreadsheet_id: id, ranges: [keyColumnRange(tab, from, 5000)] });
    if (!g.ok) return false; // cannot read ⇒ let the append decide; the read-back still proves it
    const col = extractValues(g.data).map((r) => r[0] ?? "");
    if (col.includes(sourceRef)) return true;
    if (col.length < 5000) break;
  }
  return false;
}

export async function runBookSetup(c: { tenantId: number; userRef: string; args: SetupArgs; exec: Exec }): Promise<SetupOutcome> {
  const { tenantId, userRef, args, exec } = c;
  const template = args.template;
  let row = await getCellBinding(tenantId, userRef, template);
  if (row?.adopted === 1) row = null; // the site owned this one and the person let it go: a NEW setup makes a new book, it does not silently re-bind the old one
  let created = false;

  // 1 — the file (reuse a half-made one; never a second)
  let id = row?.spreadsheet_id ?? "";
  let tab = row?.tab ?? "";
  let tabAdded = false;
  if (id === "" && args.add_to) {
    id = args.add_to.spreadsheet_id;
    const info = await exec(INFO_SLUG, { spreadsheet_id: id });
    if (!info.ok) return { ok: false, error: info.error };
    const tabs = extractTabs(info.data);
    const want = args.tab;
    const clash = tabs.find((t) => t.toLowerCase() === want.toLowerCase());
    if (clash) {
      // a tab with this name exists: usable ONLY when its header is already this template's (a retry after a crash); anything else is the person's own data — refuse
      if ((await headerOk(exec, id, clash, template)) !== true) return { ok: false, error: { kind: "bad_request", status: 0, message: `Bảng tính đã có tab “${clash}” không phải của sổ này — đổi tên tab đó hoặc chọn bảng tính khác` } };
      tab = clash;
    } else {
      const add = await exec(ADD_TAB_SLUG, { spreadsheet_id: id, properties: { title: want } });
      if (!add.ok) return { ok: false, error: add.error };
      tab = want;
      tabAdded = true;
    }
    await saveBinding(tenantId, userRef, template, id, tab, "creating");
  }
  if (id === "") {
    const made = await exec(CREATE_SLUG, { title: args.title });
    if (!made.ok) {
      const denied = made.error.kind === "permission" || made.error.kind === "bad_request";
      return { ok: false, error: made.error, ...(denied ? { hint: "Google chưa cho tạo bảng tính tự động. Anh tạo một bảng tính trống trong Google Drive, dán dòng tiêu đề mẫu vào ô A1 (hiện ở ô “Sổ thu chi” của Kết nối nhanh), rồi dán địa chỉ bảng tính vào ô đó." } : {}) };
    }
    id = extractSpreadsheetId(made.data);
    if (id === "") return { ok: false, error: { kind: "provider", status: 0, message: "Composio tạo xong nhưng không trả mã bảng tính" } };
    tab = extractFirstTab(made.data);
    created = true;
    await saveBinding(tenantId, userRef, template, id, tab, "creating"); // BEFORE the header: a crash after this point reuses the file
  }
  if (tab === "") {
    const info = await exec(INFO_SLUG, { spreadsheet_id: id });
    tab = info.ok ? extractFirstTab(info.data) : "";
    if (tab === "") tab = "Sheet1";
    await saveBinding(tenantId, userRef, template, id, tab, "creating");
  }

  // 2 — the header, proven by reading it back
  if (row?.state !== "ready") {
    const has = await headerOk(exec, id, tab, template);
    if (has !== true) {
      const put = await exec(APPEND_SLUG, { spreadsheet_id: id, range: `${quoteTab(tab)}!A1`, values: [[...COLS(template)]], value_input_option: "RAW", insert_data_option: "INSERT_ROWS" });
      if (!put.ok) return { ok: false, error: put.error };
      if ((await headerOk(exec, id, tab, template)) !== true) return { ok: false, readBackFailed: true, stage: "header", spreadsheet_id: id, tab };
    }
    await saveBinding(tenantId, userRef, template, id, tab, "ready");
    row = await getCellBinding(tenantId, userRef, template);
  }

  // 3 — the first entries (optional), deduped by SOURCE, read back
  const header = `${tab}!A1:${lastCol(template)}1`;
  if (args.values.length === 0) return { ok: true, data: { spreadsheet_id: id, tab, updatedRange: header, created, already: false, ...(tabAdded ? { tab_added: true } : {}) } };
  if (await sourceAlreadyThere(exec, id, tab, args.source_ref)) return { ok: true, data: { spreadsheet_id: id, tab, updatedRange: "", created, already: true, ...(tabAdded ? { tab_added: true } : {}) } };
  const put = await exec(APPEND_SLUG, { spreadsheet_id: id, range: `${quoteTab(tab)}!A1`, values: args.values, value_input_option: "RAW", insert_data_option: "INSERT_ROWS" });
  if (!put.ok) return { ok: false, error: put.error };
  const range = extractUpdatedRange(put.data);
  const back = range === "" ? null : await exec(GET_SLUG, { spreadsheet_id: id, ranges: [range] });
  if (!back || !back.ok || !verifyReadBack(args.values, extractValues(back.data))) return { ok: false, readBackFailed: true, stage: "rows", spreadsheet_id: id, tab };
  return { ok: true, data: { spreadsheet_id: id, tab, updatedRange: range, created, already: false, ...(tabAdded ? { tab_added: true } : {}) } };
}
