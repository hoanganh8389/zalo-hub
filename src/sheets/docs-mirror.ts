/**
 * [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (S121-R5, I-5, I-8, Q121-14) — the document register's Google Sheet mirror.
 *
 * The site already wrote the journal rows (the book). When its second-brain receipt carries `register_rows`, the cell:
 *   1. looks up the SENDER's own `docs_v1` book (binding from the workspace bundle — never from the model). No book ⇒ nothing
 *      (the journal is enough; R-JN-15). Having created / bound that book IS the one-time consent (Q121-14): no per-row approval.
 *   2. writes through the SAME `sheets.append` kind as every book (dedupe on source_ref, append, read-back, metering, audit):
 *      a draft proposed and approved by the cell itself on that person's behalf (actor `auto:docs_v1`).
 *   3. tells the site how the mirror went (`journal.mirror`, by entry_ids) — never changes the receipt, never throws.
 */
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { createLogger } from "../shared/logger.js";
import { brainApi, JOURNAL_TOOL } from "../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2
import type { RegisterRow } from "./docs-register.js";

const log = createLogger("docs-mirror");

export const DOCS_MIRROR_ACTOR = "auto:docs_v1";
export const DOCS_MIRROR_MAX_ROWS = 20;

export type DocsMirrorOutcome =
  | { state: "no_rows" | "no_book" | "skipped" }
  | { state: "mirrored"; range: string; entryIds: number[] }
  | { state: "failed"; code: string; entryIds: number[] };

type Svc<T> = { ok: true; data: T } | { ok: false; status?: number; code: string; message?: string };
type ActionView = { id: string; status: string; result_ref?: string; error_code?: string };
type WhoLike = { tenantId: number; userRef: string; admin: boolean; interactive: boolean };

export type DocsMirrorDeps = {
  binding: (tenantId: number, who: WhoLike, template: string) => Promise<{ spreadsheet_id: string; tab: string } | null>;
  propose: (tenantId: number, kind: string, input: unknown, requestedBy: string, who: WhoLike) => Promise<Svc<ActionView>>;
  approve: (tenantId: number, id: string, actor: string, who: WhoLike) => Promise<Svc<ActionView>>;
  mirror: (scope: SiteToolScope, args: Record<string, unknown>) => Promise<boolean>;
};

async function realDeps(): Promise<DocsMirrorDeps> {
  const svc = await import("../composio/composio-service.js");
  return {
    binding: (t, w, tpl) => svc.bizcitySheetBinding(t, w, tpl),
    propose: (t, k, i, by, w) => svc.bizcityComposioPropose(t, k, i, by, "", "", w) as Promise<Svc<ActionView>>,
    approve: (t, id, actor, w) => svc.bizcityComposioDecide(t, id, "approve", actor, null, "", null, w) as Promise<Svc<ActionView>>,
    // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.mirror through brain-api (the rows exist on the site, so the door is taken as ready)
    mirror: async (scope, args) => (await brainApi.mirror(scope, args, { seq: 1, axis: { siteTools: [{ name: JOURNAL_TOOL.mirror }] } })).ok,
  };
}

/** Rows we may write: a valid code and a journal entry id (the site's own rows), at most one receipt's worth. Pure. */
export function usableRegisterRows(rows: unknown): RegisterRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r): r is RegisterRow => !!r && typeof r === "object" && /^(TL|JE|OUT)-\d{1,12}$/.test(String((r as RegisterRow).doc_code ?? "").toUpperCase()) && Number((r as RegisterRow).entry_id) > 0)
    .slice(0, DOCS_MIRROR_MAX_ROWS);
}

export async function bizcityMirrorRegisterRows(
  c: { tenantId: number; accountId: string; userHash: string; rows: unknown; traceId?: string },
  deps?: DocsMirrorDeps,
): Promise<DocsMirrorOutcome> {
  const rows = usableRegisterRows(c.rows);
  if (rows.length === 0 || !/^[0-9a-f]{64}$/.test(c.userHash)) return { state: "no_rows" };
  const d = deps ?? (await realDeps());
  const who: WhoLike = { tenantId: c.tenantId, userRef: c.userHash, admin: false, interactive: false };
  const book = await d.binding(c.tenantId, who, "docs_v1").catch(() => null);
  if (!book) return { state: "no_book" };
  const entryIds = rows.map((r) => Number(r.entry_id));
  const scope: SiteToolScope = { keyId: c.tenantId, accountId: c.accountId, principalHash: c.userHash, turnId: c.traceId ?? `docs-mirror:${entryIds[0]}` };
  const report = async (args: Record<string, unknown>): Promise<void> => {
    const ok = await d.mirror(scope, { entry_ids: entryIds, ...args }).catch(() => false);
    if (!ok) log.warn({ tenantId: c.tenantId, n: entryIds.length }, `${JOURNAL_TOOL.mirror} không báo được — dòng sổ giữ pending, site đối soát`);
  };
  const p = await d.propose(c.tenantId, "sheets.append", { template: "docs_v1", entries: rows, source_ref: String(rows[0]!.doc_code).toUpperCase(), source: "second_brain" }, DOCS_MIRROR_ACTOR, who);
  if (!p.ok) {
    await report({ sheet: "failed", error_code: (p.code || "propose_failed").replace(/[^a-z0-9_]/g, "_").slice(0, 40) });
    return { state: "failed", code: p.code, entryIds };
  }
  const a = await d.approve(c.tenantId, p.data.id, DOCS_MIRROR_ACTOR, who);
  if (!a.ok || a.data.status === "failed") {
    const code = a.ok ? a.data.error_code || "write_failed" : a.code;
    await report({ sheet: "failed", error_code: code.replace(/[^a-z0-9_]/g, "_").slice(0, 40) });
    return { state: "failed", code, entryIds };
  }
  const range = a.data.result_ref ?? "";
  if (range === "already_recorded") {
    await report({ sheet: "ok" });
    return { state: "skipped" };
  }
  await report({ sheet: "ok", ...(range ? { row_ref: range.slice(0, 120) } : {}) });
  return { state: "mirrored", range, entryIds };
}
