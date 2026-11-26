/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:41 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — `find` (L1): "có gì liên quan?" ⇒ journal.find on the site; the site slow / unreachable ⇒ the
// person's doc_index@3 pack (Q131-1: `source: "pack"` + as_of); the door missing (MCP_TOOL_NOT_FOUND) ⇒ `door: "missing"` with the reason. context-scope@1 rides
// as `context_scope` (an older site ignores it). Matching in the pack is word by word on title + summary, like the site's `q`.
import { readPack, type DocIndexItem } from "../brain-core/packs/store.js";
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { callJournal } from "./call.js";
import { fold } from "./entry-meta.js";
import { noteBrainApi } from "./trace.js";
import { JOURNAL_TOOL, type BrainError, type BrainOpts, type ContextScope, type FindOk, type FindQuery, type FindResult, type JournalRow } from "./types.js";

const FIND_LIMIT_MAX = 20;
/** words journal.find does not need (it matches word by word on title + summary): verbs / fillers of "tìm tài liệu liên quan đến X cho anh" */
const STOP = new Set(["tìm", "tim", "kiếm", "kiem", "tra", "xem", "có", "co", "gì", "gi", "nào", "nao", "những", "nhung", "tài", "tai", "liệu", "lieu", "liên", "lien", "quan", "đến", "den", "tới", "toi", "về", "ve", "cho", "anh", "chị", "chi", "em", "mình", "minh", "tôi", "toi", "giúp", "giup", "giùm", "với", "voi", "hộ", "ho", "ơi", "oi", "nhé", "nhe", "nha", "ạ", "a", "đi", "lại", "lai", "lưu", "luu", "đã", "da", "file", "hồ", "sơ", "so", "bản", "ban", "trong", "sổ", "của", "cua", "và", "va", "hay", "hoặc", "hoac", "là", "la", "thì", "thi", "mà", "ma", "này", "nay", "kia", "đó", "do", "ở", "o", "đâu", "dau", "không", "khong", "chưa", "chua", "nhớ", "nho", "lần", "lan", "trước", "truoc"]);

/** "tìm tài liệu liên quan đến grok cho anh" ⇒ "grok"; ≤ 8 words; "" when nothing is left */
export function cleanFindText(q: string): string {
  const words = q
    .toLowerCase()
    .replace(/[“”"'`’‘,.;:!?()[\]{}<>«»/\\|*_~^#@$%&+=]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
  return words.slice(0, 8).join(" ");
}

/** the args of journal.find out of a FindQuery (+ context_scope) */
export function findArgs(q: FindQuery, ctx: ContextScope | undefined): Record<string, unknown> {
  const a: Record<string, unknown> = {};
  if (q.ref) a.ref = q.ref;
  if (q.text) a.q = q.text.slice(0, 200);
  if (q.layer) a.layer = q.layer;
  if (q.kind) a.kind = q.kind;
  if (q.kinds?.length) a.kinds = [...q.kinds];
  if (q.kind_prefix) a.kind_prefix = q.kind_prefix;
  if (q.job) a.job = q.job;
  if (q.tags?.length) a.tags = [...q.tags];
  if (q.subject_hash) a.subject_hash = q.subject_hash;
  if (q.output_id) a.output_id = q.output_id;
  if (q.from) a.from = q.from;
  if (q.to) a.to = q.to;
  // [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — saved-on day (site journal.find saved_from / saved_to); only a real YYYY-MM-DD is sent
  if (q.saved_from && /^\d{4}-\d{2}-\d{2}$/.test(q.saved_from)) a.saved_from = q.saved_from;
  if (q.saved_to && /^\d{4}-\d{2}-\d{2}$/.test(q.saved_to)) a.saved_to = q.saved_to;
  a.limit = Math.min(FIND_LIMIT_MAX, Math.max(1, Math.trunc(q.limit ?? 10)));
  if (q.offset) a.offset = Math.max(0, Math.trunc(q.offset));
  // [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — find v2 pass-through (site schema caps: terms ≤ 12 × 60, has ≤ 4); absent ⇒ unchanged args
  const terms = (q.terms ?? []).map((t) => String(t).trim().slice(0, 60)).filter(Boolean).slice(0, 12);
  if (terms.length) a.terms = terms;
  if (q.match === "any" || q.match === "all") a.match = q.match;
  const person = { ...(q.person?.name?.trim() ? { name: q.person.name.trim().slice(0, 80) } : {}), ...(q.person?.contact_ref?.trim() ? { contact_ref: q.person.contact_ref.trim().slice(0, 40) } : {}) };
  if (Object.keys(person).length) a.person = person;
  if (q.has?.length) a.has = [...new Set(q.has)].slice(0, 4);
  if (q.source_uuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(q.source_uuid)) a.source_uuid = q.source_uuid;
  const cs: ContextScope = { ...(ctx ?? {}), ...(q.layers?.length && !ctx?.layers ? { layers: q.layers } : {}) };
  if (Object.keys(cs).length) a.context_scope = cs;
  return a;
}

const words = (s: string): string[] => s.toLowerCase().split(/\s+/).filter(Boolean);

/** pack rows (doc / job / notebook) that match the query word by word on title + summary — pure */
export function findInPack(items: readonly DocIndexItem[], q: FindQuery): { items: JournalRow[]; total: number; undated?: number } {
  let undated = 0;
  const want = words(q.text ?? "");
  const needles = [...(q.terms ?? []), ...(q.person?.name ? [q.person.name] : [])].map(fold).filter(Boolean);
  const layers = new Set<string>(q.layers ?? (q.layer ? [q.layer] : []));
  const out: JournalRow[] = [];
  for (const it of items) {
    let row: JournalRow | null = null;
    if (it.row === "doc") {
      if (q.kind && it.kind !== q.kind) continue;
      if (q.kind_prefix && !it.kind.startsWith(q.kind_prefix)) continue;
      if (q.ref && it.code !== q.ref.toUpperCase()) continue;
      if (q.job && it.job_ref !== q.job) continue;
      const layer = it.layer ?? (it.kind.endsWith(".output") ? "output" : "document");
      if (layers.size && !layers.has(layer)) continue;
      row = { entry_id: it.entry_id, ref_code: it.code, kind: it.kind, title: it.title, doc_date: it.doc_date, summary: it.summary ?? "", layer, state: it.state, ...(it.ver ? { version: { n: it.ver } } : {}), ...(it.job_ref ? { job_ref: it.job_ref } : {}) };
    } else if (it.row === "job" && (!layers.size || layers.has("job")) && !q.kind) {
      if (q.job && it.ref !== q.job) continue;
      row = { entry_id: it.entry_id, ref_code: it.ref, kind: "job", title: it.goal, doc_date: it.updated_at ?? "", summary: `${it.status} · bước ${it.steps[0]}/${it.steps[1]}`, layer: "job", status: it.status };
    } else if (it.row === "notebook" && (!layers.size || layers.has("notebook")) && !q.kind) {
      row = { entry_id: it.nb, ref_code: it.ref, kind: "notebook", title: it.title, doc_date: "", summary: it.scope, layer: "notebook" };
    }
    if (!row) continue;
    if (want.length) {
      const hay = `${String(row.title ?? "")} ${String(row.summary ?? "")}`.toLowerCase();
      if (!want.every((w) => hay.includes(w))) continue;
    }
    // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — v2 terms / person on the pack (title + summary only, folded): never "every row" when q is empty
    if (needles.length) {
      const hay = fold(`${String(row.title ?? "")} ${String(row.summary ?? "")}`);
      const hit = (n: string): boolean => hay.includes(n);
      if (!(q.match === "any" ? needles.some(hit) : needles.every(hit))) continue;
    }
    // [2026-10-25 03:44 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28 (the ledger is the door; its pack fallback must filter like the site) — ca web 15:21 "Tháng này anh đã lưu những tài liệu gì?" (pack, 0 rows): the pack ignored from / to. A range keeps the rows whose
    // date (doc_date; a job's updated_at) is inside it; a row with no date cannot be placed ⇒ left out and COUNTED (`undated`), so "0 dòng" never hides them (web-76 review)
    // [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — the pack carries no saved-on time: a saved_from / saved_to question gets NO row from it (never "every row");
    // the caller then falls back the way it does when the site is down
    if (q.saved_from || q.saved_to) continue;
    if (q.from || q.to) {
      const d = String(row.doc_date ?? "").slice(0, 10);
      if (!d) {
        undated++;
        continue;
      }
      if ((q.from && d < q.from) || (q.to && d > q.to)) continue;
    }
    out.push(row);
  }
  // a range or a pure listing (no words to match) reads newest first, like the site; a word search keeps the pack's order
  if (q.from || q.to || (!want.length && !needles.length)) out.sort((a, b) => String(b.doc_date ?? "").localeCompare(String(a.doc_date ?? "")));
  const offset = Math.max(0, Math.trunc(q.offset ?? 0));
  const limit = Math.min(FIND_LIMIT_MAX, Math.max(1, Math.trunc(q.limit ?? 10)));
  return { items: out.slice(offset, offset + limit), total: out.length, ...(undated ? { undated } : {}) };
}

async function fromPack(scope: Pick<SiteToolScope, "keyId" | "accountId" | "turnId">, q: FindQuery, o: BrainOpts, t0: number, why: BrainError | null): Promise<FindResult> {
  const ax = o.axis;
  if (!ax?.role || !ax.userHash) return why ?? noPack(t0);
  const pack = await readPack<DocIndexItem>(scope.keyId, scope.accountId, "doc_index", { role: ax.role, modes: ax.modes ?? [], userHash: ax.userHash }).catch(() => null);
  if (!pack?.ok) return why ?? noPack(t0);
  const r = findInPack(pack.items, q);
  const ms = Date.now() - t0;
  noteBrainApi(scope.turnId, { fn: "find", tool: JOURNAL_TOOL.find, ms, rows: r.items.length, source: "pack", door: why?.door ?? "unread", gate: "pass" }, { q: q.text, code: why?.site_code ?? why?.code });
  const ok: FindOk = { ok: true, items: r.items, total: r.total, source: "pack", as_of: pack.pack.asOf, door: "ready", ms, ...(r.undated ? { undated: r.undated } : {}) };
  return ok;
}
const noPack = (t0: number): BrainError => ({ ok: false, code: "journal_unreachable", message: "Chưa có chỉ mục sổ ở máy chủ trả lời.", hint: "Thử lại khi website trả lời, hoặc đồng bộ gói doc_index.", help_code: "journal_find", door: "unread", answered: false, ms: Date.now() - t0 });

/**
 * find(scope, q): the site first; MCP_TOOL_NOT_FOUND ⇒ the door error (missing); site slow / unreachable (not a refusal) ⇒ the pack.
 * `scope` null (no MCP eligibility, e.g. a web turn without the Hub) ⇒ the pack alone.
 */
export async function find(scope: SiteToolScope | null, q: FindQuery, o: BrainOpts = {}): Promise<FindResult> {
  const t0 = Date.now();
  if (!scope) {
    const ax = o.axis;
    if (!ax?.userHash || !ax.tenantId || !ax.accountId) return noPack(t0);
    return fromPack({ keyId: ax.tenantId, accountId: ax.accountId, turnId: ax.traceId ?? "" }, q, o, t0, null);
  }
  let r = await callJournal(scope, "find", JOURNAL_TOOL.find, findArgs(q, o.context), { ...o, readOnly: true, q: q.text });
  // [2026-10-25 12:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C7 (D134-20, web-76 request: Guru vault_folders ⇒ context_scope.folder): a find narrowed by folder that returns nothing is asked again without the folder — a folder only ever narrows, it never turns "there is something" into "không có"
  let fellBack = false;
  if (r.ok && o.context?.folder && !(Array.isArray(r.data.items) && r.data.items.length)) {
    const { folder: _f, ...rest } = o.context;
    const again = await callJournal(scope, "find", JOURNAL_TOOL.find, findArgs(q, rest), { ...o, readOnly: true, q: q.text });
    if (again.ok) {
      r = again;
      fellBack = Array.isArray(again.data.items) && again.data.items.length > 0; // the flag says "rows came from the unfiltered find" — never set on an empty answer
    }
  }
  if (r.ok) {
    const items = Array.isArray(r.data.items) ? (r.data.items as JournalRow[]) : [];
    const total = typeof r.data.total === "number" ? r.data.total : items.length;
    return { ok: true, items, total, source: "site", as_of: null, door: "ready", ms: r.ms, raw: r.raw, ...(fellBack ? { folder_fallback: true } : {}) };
  }
  // the site answered (refusal, not found, bad query, door missing) ⇒ that IS the answer; could not answer ⇒ the pack
  if (r.answered) return r;
  return fromPack(scope, q, o, t0, r);
}
