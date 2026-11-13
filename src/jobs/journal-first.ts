// @axis twin-agent-axis@1 surface channel
import { getDb } from "../db/index.js";
import { callSiteTool, listSiteTools, peekSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { brainApi, JOURNAL_TOOL } from "../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — one door to the journal
import { createLogger } from "../shared/logger.js";
import { journalDraftsOfRows, linkDraftsToJob, journalItemsToCashRows, mirrorReport, CASH_KIND, type JournalDraft } from "../sheets/journal-map.js";
import { summarize, type Summary } from "../sheets/sheet-ledger.js";

const log = createLogger("journal-first");

/**
 * PHASE-0.117 S117-K1b (R-JN-15, doc 66) — the cash book is journal-first: BEFORE a Job's rows reach the Google Sheet the cell puts ONE journal row per entry on the site
 * (`journal.record`, a CELL-system MCP tool), and AFTER the read-back it tells the site how the mirror went (`journal.mirror`).
 *
 *   capability   `auto`: the step runs only when the site lists `journal.record`; a site that does not (or cannot be listed and was never seen offering it) ⇒ the old path
 *                (Sheet only), logged — nothing to configure, nothing blocked.
 *   fail-closed  once the site IS known to offer it, a failed `journal.record` stops the write (the Sheet is a mirror and never leads): the action fails with `journal_failed`
 *                and the same words can be tried again — the key is the record id, so no second row is ever made.
 *   mirror       the report back is best-effort; a lost report leaves the row `pending` and the site reconciles (doc 72 §7).
 * The site scope (tenant, number, person) is rebuilt from the Job that owns the draft — the web approve route has no chat turn.
 */
// [2026-10-17 08:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1b

export const JOURNAL_RECORD_TOOL = JOURNAL_TOOL.record;
export const JOURNAL_MIRROR_TOOL = JOURNAL_TOOL.mirror;

export type JournalDeps = { list: typeof listSiteTools; peek: typeof peekSiteTools; call: typeof callSiteTool };
let deps: JournalDeps = { list: listSiteTools, peek: peekSiteTools, call: callSiteTool };
/** tests only: swap the door to the site */
export function bizcitySetJournalDeps(d: Partial<JournalDeps> | null): void {
  deps = d ? { ...deps, ...d } : { list: listSiteTools, peek: peekSiteTools, call: callSiteTool };
}

export type JournalGate =
  | { ok: true; state: "journaled"; drafts: JournalDraft[]; scope: SiteToolScope }
  | { ok: true; state: "skipped" | "unavailable"; drafts: null }
  | { ok: false; code: "journal_failed"; message: string };

type ActionLike = { kind: string; args: Record<string, unknown>; ownerUserRef: string };

/** the rows a draft is about to write (append / create-with-rows carry them in `values`; a checklist revision builds them at write time and calls `journalBeforeRows` itself) */
export function rowsOfAction(kind: string, args: Record<string, unknown>): string[][] | null {
  if (kind !== "sheets.append" && kind !== "sheets.create_book") return null;
  const rows = Array.isArray(args.values) ? (args.values as unknown[][]) : [];
  return rows.length > 0 && rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string")) ? (rows as string[][]) : null;
}

async function scopeOfAction(tenantId: number, actionId: string, ownerUserRef: string): Promise<SiteToolScope | null> {
  if (!/^[0-9a-f]{64}$/.test(ownerUserRef)) return null;
  const row = await getDb().get<{ job_id: string; contract_json: string }>(
    "SELECT j.job_id AS job_id, j.contract_json AS contract_json FROM assistant_job_attempts a JOIN assistant_jobs j ON j.job_id = a.job_id WHERE a.provider_request_ref = ? AND j.tenant_id = ? LIMIT 1",
    [actionId, tenantId],
  );
  if (!row) return null;
  let accountId = "";
  try {
    accountId = String((JSON.parse(row.contract_json) as { origin?: { account_id?: string } }).origin?.account_id ?? "");
  } catch {
    return null;
  }
  return /^\d{1,20}$/.test(accountId) ? { keyId: tenantId, accountId, principalHash: ownerUserRef, turnId: row.job_id } : null;
}

async function siteOffers(scope: SiteToolScope, tool: string): Promise<boolean> {
  const listed = await deps.list(scope).catch(() => null);
  if (listed?.ok) return listed.tools.some((t) => t.name === tool);
  const seen = deps.peek(scope.keyId, scope.accountId, scope.principalHash); // a stale listing is still proof the site offered it
  return !!seen?.ok && seen.tools.some((t) => t.name === tool);
}

/** before the Sheet is touched */
export async function journalBeforeSheetWrite(c: { tenantId: number; actionId: string; action: ActionLike }): Promise<JournalGate> {
  const rows = rowsOfAction(c.action.kind, c.action.args);
  if (!rows) return { ok: true, state: "skipped", drafts: null };
  return journalBeforeRows({ tenantId: c.tenantId, actionId: c.actionId, ownerUserRef: c.action.ownerUserRef, rows });
}

/** the same step for rows that are known only at write time (the checklist's new versions) */
export async function journalBeforeRows(c: { tenantId: number; actionId: string; ownerUserRef: string; rows: string[][] }): Promise<JournalGate> {
  const plain = journalDraftsOfRows(c.rows);
  if (plain.length === 0) return { ok: true, state: "skipped", drafts: null };
  const scope = await scopeOfAction(c.tenantId, c.actionId, c.ownerUserRef);
  if (!scope) return { ok: true, state: "unavailable", drafts: null }; // a draft that no Job owns has no number to reach the site through
  // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 — the scope's turnId IS the Job that owns the action: link every row to it (job-link@1)
  const drafts = linkDraftsToJob(plain, scope.turnId);
  if (!(await siteOffers(scope, JOURNAL_RECORD_TOOL))) {
    log.info({ tenantId: c.tenantId, actionId: c.actionId }, "Site chưa khai journal.record — ghi sổ Sheet theo đường cũ");
    return { ok: true, state: "unavailable", drafts: null };
  }
  // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.record through brain-api: same entries, same job:<record id> keys (no second row); the door was proven above (siteOffers) so a closed door here is a real failure
  const r = await brainApi.record(scope, { entries: drafts.map(({ contract: _c, state: _s, mirror: _m, ...entry }) => entry) }, { call: deps.call, seq: 1, axis: { siteTools: [{ name: JOURNAL_RECORD_TOOL }] } });
  if (!r.ok) {
    log.warn({ tenantId: c.tenantId, actionId: c.actionId, code: r.code, siteCode: r.site_code ?? "" }, `${JOURNAL_RECORD_TOOL} không thành công — không ghi Sheet`);
    return { ok: false, code: "journal_failed", message: "Sổ của bạn chưa ghi được nên chưa ghi bảng tính (sổ ghi trước, bảng tính là bản sao)." };
  }
  const got = r.entries.length;
  if (got !== drafts.length) {
    log.warn({ tenantId: c.tenantId, actionId: c.actionId, asked: drafts.length, got }, `${JOURNAL_RECORD_TOOL} trả thiếu dòng — không ghi Sheet`);
    return { ok: false, code: "journal_failed", message: "Sổ của bạn chưa ghi đủ các dòng nên chưa ghi bảng tính." };
  }
  return { ok: true, state: "journaled", drafts, scope };
}

/**
 * PHASE-0.117 S117-K1c (R-JN-16) — the cash report is answered from the JOURNAL first; the Sheet is the mirror. Safe by construction:
 *   · only when the call has a Zalo number + a person (the web route has none ⇒ the Sheet answers) and the site lists `journal.find`;
 *   · only when the journal is COMPLETE: its all-time count of cash rows ≥ the data rows in the Sheet (rows written before journal-first live only in the Sheet ⇒ gap ⇒ the Sheet answers);
 *   · at most 30 pages of 20 rows (more ⇒ the Sheet answers, it pages 300 at a time); any failure ⇒ the Sheet answers.
 * The adding-up is the SAME pure `summarize` the Sheet uses (rows rebuilt from the journal), so both give the same numbers.
 */
export type JournalCashResult = { ok: true; summary: Summary; journal_rows: number } | { ok: false; reason: "no_scope" | "not_offered" | "gap" | "too_many" | "error" };
const FIND_PAGE = 20;
const FIND_MAX_PAGES = 30;

export async function journalCashSummary(c: { tenantId: number; accountId: string | null | undefined; userRef: string; from: string; to: string; sheetDataRows: () => Promise<number | null> }): Promise<JournalCashResult> {
  const accountId = c.accountId ?? "";
  if (!/^\d{1,20}$/.test(accountId) || !/^[0-9a-f]{64}$/.test(c.userRef)) return { ok: false, reason: "no_scope" };
  const scope: SiteToolScope = { keyId: c.tenantId, accountId, principalHash: c.userRef, turnId: `rep-${Date.now().toString(36)}` };
  if (!(await siteOffers(scope, JOURNAL_TOOL.find))) return { ok: false, reason: "not_offered" };
  // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.find through brain-api; only the SITE's answer counts for a cash report (a pack is never added up)
  const find = async (args: { from?: string; to?: string; limit: number; offset?: number }, seq: number): Promise<{ items: unknown[]; total: number } | null> => {
    const r = await brainApi.find(scope, { kind: CASH_KIND, ...args }, { call: deps.call, seq, axis: { siteTools: [{ name: JOURNAL_TOOL.find }] } }).catch(() => null);
    if (!r || !r.ok || r.source !== "site") return null;
    return { items: r.items, total: r.total };
  };
  const all = await find({ limit: 1 }, 1);
  const sheetRows = await c.sheetDataRows();
  if (!all || sheetRows === null) return { ok: false, reason: "error" };
  if (all.total < sheetRows) return { ok: false, reason: "gap" };
  const items: unknown[] = [];
  for (let page = 0; page < FIND_MAX_PAGES; page++) {
    const got = await find({ from: c.from, to: c.to, limit: FIND_PAGE, offset: page * FIND_PAGE }, page + 2);
    if (!got) return { ok: false, reason: "error" };
    items.push(...got.items);
    if (got.items.length < FIND_PAGE || items.length >= got.total) {
      return { ok: true, summary: summarize(journalItemsToCashRows(items), "cashbook_v2", { from: c.from, to: c.to }), journal_rows: items.length };
    }
  }
  return { ok: false, reason: "too_many" };
}

/** after the read-back (or after a failure): tell the site how the mirror went. Never throws, never changes the result of the write. */
export async function journalMirrorAfter(gate: JournalGate | null, outcome: { ok: true; range: string } | { ok: false; code: string }): Promise<void> {
  if (!gate || !gate.ok || gate.state !== "journaled") return;
  try {
    const rep = mirrorReport(gate.drafts, outcome);
    // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.mirror through brain-api (best effort; the door was proven by the record that preceded it)
    const o = await brainApi.mirror(gate.scope, { idempotency_keys: rep.idempotency_keys, sheet: rep.sheet, ...(rep.row_ref ? { row_ref: rep.row_ref } : {}), ...(rep.error_code ? { error_code: rep.error_code } : {}) }, { call: deps.call, seq: 2, axis: { siteTools: [{ name: JOURNAL_MIRROR_TOOL }] } });
    if (!o.ok) log.warn({ keyId: gate.scope.keyId, code: o.code }, `${JOURNAL_MIRROR_TOOL} không báo được — dòng sổ giữ pending, site đối soát`);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, `${JOURNAL_MIRROR_TOOL} lỗi — dòng sổ giữ pending, site đối soát`);
  }
}
