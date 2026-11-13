/**
 * [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3 (S121-R5, doc 70 §4) — book `docs_v1`: tab "TaiLieu" of "Sổ của tôi", the Google
 * Sheet MIRROR of the person's document register (journal, R-JN-15). Rows come ONLY from the site's `doc-register@1` rows carried by the
 * second-brain receipt (job_result.job.register_rows) — never from the model's words. Append-only: a later state of the same document is a
 * new row with the same source_ref (J). No URL, no hash, no phone (the site row already carries none). Pure.
 */
import { createHash } from "node:crypto";
import type { Issue, Prepared, PrepareCtx } from "./debts.js";

export const DOCS_TAB = "TaiLieu";
export const DOCS_COLUMNS = [
  "record_id", "captured_at", "doc_date", "title", "file_name", "kind_label", "summary", "key_fields", "tags",
  "source_ref", "status", "verified", "sender_role", "notebook", "open", "created_at",
] as const;

/** one `doc-register@1` row as the site sends it (extra keys ignored) */
export type RegisterRow = {
  doc_code: string; entry_id: number; captured_at?: string; doc_date?: string; title?: string; file_name?: string; kind_label?: string;
  summary?: string; key_fields?: string; tags?: string; state?: string; verified?: string; sender_role?: string; notebook?: string; source_ref?: string;
};

const CODE_RE = /^(TL|JE|OUT)-\d{1,12}$/;
const cell = (v: unknown, max: number): string => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").slice(0, max);
/** a cell starting with = + - @ would be a formula in Sheets — neutralised like the site CSV export */
const safe = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v);

/** `doc_` + 16 hex of (owner | code | state): the same document in the same state is the same row (re-delivery appends nothing new). */
export function docsRecordId(ownerUserRef: string, code: string, state: string): string {
  return "doc_" + createHash("sha256").update(`${ownerUserRef}|${code}|${state}`).digest("hex").slice(0, 16);
}

export function docsRowOf(r: RegisterRow, ownerUserRef: string, nowIso: string): string[] {
  const code = cell(r.doc_code, 24).toUpperCase();
  const state = cell(r.state, 16) || "captured";
  return [
    docsRecordId(ownerUserRef, code, state),
    cell(r.captured_at, 25),
    cell(r.doc_date, 10),
    safe(cell(r.title, 200)),
    safe(cell(r.file_name, 200)),
    cell(r.kind_label, 80),
    safe(cell(r.summary, 300)),
    safe(cell(r.key_fields, 400)),
    cell(r.tags, 200),
    code,
    state,
    cell(r.verified, 3) === "yes" ? "yes" : "no",
    cell(r.sender_role, 12),
    cell(r.notebook, 20),
    `Nhắn "gửi ${code}" cho trợ lý`,
    nowIso.slice(0, 19),
  ];
}

/** TemplateDef.prepare: entries are register rows; anything without a valid code is refused (never invented). */
export function prepareDocs(entries: readonly unknown[], c: PrepareCtx): Prepared {
  const issues: Issue[] = [];
  const rows: string[][] = [];
  entries.forEach((e, i) => {
    const r = e && typeof e === "object" ? (e as RegisterRow) : null;
    const code = r ? cell(r.doc_code, 24).toUpperCase() : "";
    if (!r || !CODE_RE.test(code) || !(Number(r.entry_id) > 0)) return void issues.push({ path: [i, "doc_code"], message: "sổ tài liệu chỉ ghi dòng do website gửi (có mã TL-/JE-) — không ghi theo lời nhắn" });
    rows.push(docsRowOf(r, c.ownerUserRef, c.nowIso));
  });
  if (issues.length) return { ok: false, issues };
  return { ok: true, rows, count: rows.length };
}

export function previewDocs(rows: readonly string[][]): string {
  return rows.map((r) => `• ${r[9]} · ${r[3] || r[4] || "(không tên)"}${r[2] ? ` · ${r[2]}` : ""} · ${r[10]}`).join("\n");
}
