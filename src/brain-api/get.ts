/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — `get`: "nội dung / phiên bản?" ⇒ journal.get (the full card + version{n, of, root_ref} + belongs),
// then the row's LAYER tells the caller which real source holds the content (document ⇒ read_document / document.text.read, notebook ⇒ knowledge.search{entry_ids},
// twin_sheet ⇒ twinsheet.rows, job ⇒ find{job}). This module does not duplicate those tools — it returns row + layer; no content is ever guessed (doc 20 §1).
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { callJournal } from "./call.js";
import { BRAIN_LAYERS, JOURNAL_TOOL, type BrainLayer, type BrainOpts, type ContextScope, type GetResult } from "./types.js";

// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Ma — + view: "card" = the site's entry-card@1 (doc 81 §7); absent / "row" ⇒ unchanged
export type GetRef = { ref?: string; entry_id?: number; version?: string; view?: "row" | "card" };

/** ref prefix ⇒ layer (journal-kinds@1.5 `ref_codes`): TL/JE document · NB notebook · TC/CN/TD/VC/KH/SO/CS twin_sheet · KN skill · JB/EV job */
export function layerOfRef(ref: string): BrainLayer | null {
  const p = /^([A-Z]{2})-\d+$/i.exec(ref.trim())?.[1]?.toUpperCase();
  switch (p) {
    case "TL":
    case "JE":
      return "document";
    case "NB":
      return "notebook";
    case "TC":
    case "CN":
    case "TD":
    case "VC":
    case "KH":
    case "SO":
    case "CS":
      return "twin_sheet";
    case "KN":
      return "skill";
    case "JB":
    case "EV":
      return "job";
    default:
      return null;
  }
}

/** the layer of a row: its own `layer`, else from the kind (fin.* / data.* ⇒ twin_sheet, *.output ⇒ output, job.* ⇒ job), else from the ref code */
export function layerOfRow(row: Record<string, unknown>): BrainLayer | null {
  const own = typeof row.layer === "string" ? row.layer : "";
  if ((BRAIN_LAYERS as readonly string[]).includes(own)) return own as BrainLayer;
  const kind = typeof row.kind === "string" ? row.kind : "";
  if (/^(fin|data)\./.test(kind)) return "twin_sheet";
  if (/\.output$/.test(kind)) return "output";
  if (/^job\./.test(kind)) return "job";
  if (/^skill\./.test(kind)) return "skill";
  if (typeof row.ref_code === "string") return layerOfRef(row.ref_code);
  return null;
}

export function getArgs(r: GetRef, ctx: ContextScope | undefined): Record<string, unknown> | null {
  const a: Record<string, unknown> = {};
  if (r.entry_id && Number.isInteger(r.entry_id) && r.entry_id > 0) a.entry_id = r.entry_id;
  else if (r.ref?.trim()) a.ref = r.ref.trim().toUpperCase();
  else return null;
  if (r.view === "card") a.view = "card";
  const cs: ContextScope = { ...(ctx ?? {}), ...(r.version && r.version !== "current" ? { version: r.version } : {}) };
  if (Object.keys(cs).length) a.context_scope = cs;
  return a;
}

export async function get(scope: SiteToolScope, ref: GetRef, o: BrainOpts = {}): Promise<GetResult> {
  const args = getArgs(ref, o.context);
  if (!args) return { ok: false, code: "query_invalid", message: "Thiếu mã dòng sổ (ref) hoặc entry_id.", hint: "Truyền ref (TL-47 / JB-3…) hoặc entry_id.", help_code: "journal_get", door: "ready", answered: false, ms: 0 };
  const r = await callJournal(scope, "get", JOURNAL_TOOL.get, args, { ...o, readOnly: true, q: ref.ref ?? String(ref.entry_id ?? "") });
  if (!r.ok) return r;
  return { ok: true, row: r.data, layer: layerOfRow(r.data), ms: r.ms, raw: r.raw };
}
