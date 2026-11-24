// @axis twin-agent-axis@1 surface channel
import { extractUpdatedRange, extractValues, quoteTab, verifyReadBack } from "./sheet-ledger.js";
import { CHECKLIST_COLUMNS, applyChanges, latestRows, rowSatisfies, type ChecklistUpdate } from "./checklist.js";
import type { Exec, SetupOutcome } from "./book-setup.js";

/**
 * PHASE-0.117 S117-C1 (rev. 2026-10-17, owner: "đổi sang nối thêm") — change checklist items WITHOUT ever editing a cell: R-JN-15 says a Sheet is only APPENDED to.
 * A change is a NEW row for the same record_id with version+1 (the full state of the task); the report reads the newest version of each task.
 *   1  read the whole tab (paged), find the NEWEST row of every record_id — nothing is written until ALL items are found and at the version the editor saw
 *   2  a task that moved on (newest version differs) ⇒ REFUSE the whole draft (nobody's change is overwritten); a task whose newest row already holds the wanted values ⇒ done (idempotent retry)
 *   3  append ALL new rows in ONE call and READ THEM BACK; rows that cannot be proven ⇒ readBackFailed (never silently "ok")
 * No VALUES_UPDATE any more: the only write is the append that the cash book already uses.
 */
// [2026-10-17 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1

export const APPEND_SLUG = "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND";
const GET_SLUG = "GOOGLESHEETS_BATCH_GET";
const PAGE_ROWS = 300;
const MAX_PAGES = 60;
const LAST_COL = String.fromCharCode(64 + CHECKLIST_COLUMNS.length); // 16 ⇒ P

export type UpdateArgs = { spreadsheet_id: string; tab: string; items: ChecklistUpdate[]; source_ref: string };

const bad = (message: string): SetupOutcome => ({ ok: false, error: { kind: "bad_request", status: 0, message } });

/** `beforeAppend`: called with the NEW rows right before they are written (journal-first, R-JN-15): a non-empty answer stops the write with that message */
export async function runChecklistRevise(c: { args: UpdateArgs; exec: Exec; nowIso?: string; beforeAppend?: (rows: string[][]) => Promise<string> }): Promise<SetupOutcome> {
  const { spreadsheet_id: id, tab, items } = c.args;
  const nowIso = c.nowIso ?? new Date().toISOString();
  const all: string[][] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const first = page * PAGE_ROWS + 1;
    const g = await c.exec(GET_SLUG, { spreadsheet_id: id, ranges: [`${quoteTab(tab)}!A${first}:${LAST_COL}${first + PAGE_ROWS - 1}`] });
    if (!g.ok) return { ok: false, error: g.error };
    const rows = extractValues(g.data);
    all.push(...rows);
    if (rows.length < PAGE_ROWS) break;
    if (page === MAX_PAGES - 1) return bad("Sổ việc quá lớn để sửa an toàn — lưu trữ bớt rồi thử lại.");
  }
  const header = (all[0] ?? []).map((h) => h.trim());
  if (!CHECKLIST_COLUMNS.every((col, i) => header[i] === col)) return bad("Dòng 1 của tab không khớp mẫu sổ việc — không sửa.");
  const newest = latestRows(all);

  const next: string[][] = [];
  for (const u of items) {
    const cur = newest.get(u.record_id);
    if (!cur) return bad(`Không thấy việc ${u.record_id.slice(0, 9)}… trong sổ — lấy lại danh sách (sheets.report) rồi thử lại.`);
    if (rowSatisfies(cur.row, u.changes, u.expected_version)) continue; // a previous attempt already landed
    const ver = Number(cur.row[CHECKLIST_COLUMNS.indexOf("version")] ?? "");
    if (ver !== u.expected_version) return bad(`Việc ${u.record_id.slice(0, 9)}… đã được sửa sau lần bạn xem (phiên bản ${Number.isFinite(ver) ? ver : "?"}, bạn thấy ${u.expected_version}) — lấy lại danh sách rồi sửa lại, không ghi đè.`);
    next.push(applyChanges(cur.row, u.changes, nowIso, c.args.source_ref));
  }
  if (next.length === 0) return { ok: true, data: { spreadsheet_id: id, tab, updatedRange: "", created: false, already: true } };

  const stop = c.beforeAppend ? await c.beforeAppend(next) : "";
  if (stop !== "") return bad(stop);
  const put = await c.exec(APPEND_SLUG, { spreadsheet_id: id, range: `${quoteTab(tab)}!A1`, values: next, value_input_option: "RAW", insert_data_option: "INSERT_ROWS" });
  if (!put.ok) return { ok: false, error: put.error };
  const range = extractUpdatedRange(put.data);
  const back = range === "" ? null : await c.exec(GET_SLUG, { spreadsheet_id: id, ranges: [range] });
  if (!back || !back.ok || !verifyReadBack(next, extractValues(back.data))) return { ok: false, readBackFailed: true, stage: "rows", spreadsheet_id: id, tab };
  return { ok: true, data: { spreadsheet_id: id, tab, updatedRange: range, created: false, already: false } };
}
