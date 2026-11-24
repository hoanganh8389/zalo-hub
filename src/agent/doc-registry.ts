// @axis twin-agent-axis@1 pack doc_index
// [2026-10-17 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-2 (S121-A2, doc 76 T0) — the person's document register in the prompt.
//
// Answer ladder (R-JN-21): T0 = this block (code, title, date, one-line summary, key card fields) — most "where is / when /
// how much" questions stop here with no site call. Deeper ⇒ notebook_search with doc_code (T2, L1 passages of ONE document),
// read_document (T3, the full text), send_document (T5, the file). Pure: no DB, no env.
import { Bm25Index, foldVi } from "../brain-core/knowledge/bm25.js";
import type { DocIndexDocItem, DocIndexItem, DocIndexJobItem, DocIndexNotebookItem, DocIndexSheetItem, DocIndexSkillItem } from "../brain-core/packs/store.js";

/** Whole block ≤ this many characters (part of the cell's 5 % share, R-MEMORY-5-95). */
export const REGISTRY_BLOCK_MAX_CHARS = 1800;
/** Lines listed when nothing in the question matches. */
export const REGISTRY_BLOCK_MAX_LINES = 12;

const CODE_IN_TEXT = /\b(TL|JE|OUT)[\s-]?(\d{1,12})\b/gi;

export function docRows(items: readonly DocIndexItem[]): DocIndexDocItem[] {
  return items.filter((r): r is DocIndexDocItem => r.row === "doc");
}

/** Codes written in the question ("TL-123", "tl 123"). */
export function codesInText(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(CODE_IN_TEXT)) out.add(`${m[1].toUpperCase()}-${m[2]}`);
  return [...out];
}

function docText(d: DocIndexDocItem): string {
  return [d.title, d.summary ?? "", d.kind.replace(/[._]/g, " "), ...(d.tags ?? []), ...Object.values(d.key ?? {})].join(" ");
}

/**
 * Top-k documents for the question: exact codes first, then BM25 over title / summary / kind / tags / key values
 * (accent-insensitive — "hd thue nha" finds "Hợp đồng thuê nhà"). Returns codes.
 */
export function matchRegistry(query: string, docs: readonly DocIndexDocItem[], k = 3): string[] {
  const have = new Set(docs.map((d) => d.code));
  const out = codesInText(query).filter((c) => have.has(c));
  if (out.length >= k || docs.length === 0) return out.slice(0, k);
  const idx = new Bm25Index(docs.map((d) => ({ id: d.code, text: docText(d), title: d.title })), { titleWeight: 2 });
  for (const hit of idx.search(expandAbbrev(query), k + out.length)) {
    if (hit.score > 0 && !out.includes(hit.id)) out.push(hit.id);
    if (out.length >= k) break;
  }
  return out;
}

/** Common Vietnamese shorthand in owner messages ("hđ", "hd" = hợp đồng; "hđơn" = hoá đơn). */
function expandAbbrev(q: string): string {
  return foldVi(q).replace(/\bhd\b/g, "hop dong").replace(/\bhdon\b/g, "hoa don").replace(/\bbh\b/g, "bao hanh");
}

function fmtDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

function line(d: DocIndexDocItem): string {
  const parts = [d.code, d.title || "(không tên)"];
  const date = fmtDate(d.doc_date);
  if (date) parts.push(date);
  const end = d.key?.end_date ? fmtDate(d.key.end_date) : "";
  if (end) parts.push(`hết hạn ${end}`);
  for (const [k, v] of Object.entries(d.key ?? {})) {
    if (k !== "end_date" && v) parts.push(`${k}: ${v}`);
  }
  if (d.summary) parts.push(`"${d.summary}"`);
  if (d.state === "failed") parts.push("(lưu lỗi)");
  else if (d.state === "verified") parts.push("(đã xác minh)");
  return `- ${parts.join(" · ")}`;
}

/**
 * The "Sổ của anh/chị" block. Matching documents first (when the question points at some), then the pack order
 * (pinned → contracts ending within 30 days → newest). '' when the pack has no documents.
 */
export function renderRegistryBlock(items: readonly DocIndexItem[], query = "", maxChars = REGISTRY_BLOCK_MAX_CHARS): string {
  const docs = docRows(items);
  // [2026-10-21 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-9) — open jobs (JB-) ride in the same block: "việc X tới đâu" needs no tool
  const jobs = jobBlock(items, query);
  // [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 — the books / notebooks / skills that EXIST (labels from the site's doc-index@3 shelves) ride before the jobs
  const shelves = shelfBlock(items, query);
  const extra = [shelves, jobs].filter(Boolean);
  if (docs.length === 0) return extra.length === 0 ? "" : `${extra.join("\n")}\n${jobs ? JOB_TAIL : ROUTE_TAIL}`;
  return [renderDocs(docs, query, maxChars - extra.reduce((n, b) => n + b.length + 1, 0)), ...extra].join("\n");
}

// ── [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 (doc 05 §4, doc 00 §4) — the answer ROUTE and the label shelves ─────────────
/**
 * The route table of doc 05 §4 in one short paragraph: which source answers which kind of question. L1 / L2 / L3 are the maturity of a DOCUMENT; a figure or a quote never comes from the knowledge graph.
 * The site already filtered the pack for the person asking (brain-access@1) — the cell adds no audience of its own.
 */
// [2026-10-25 04:02 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-28/29 — the ledger (journal_find) is the next door when this register is not enough (time window, not listed here); notebook_search = deep only
export const ROUTE_TAIL =
  "Chọn đường: có gì / bao nhiêu / ở đâu / bản nào / của ai ⇒ trả từ sổ này (tức thì); sổ này không đủ, hoặc hỏi theo khoảng thời gian ⇒ journal_find (sổ cái: from / to, loại, chủ đề) TRƯỚC mọi công cụ khác. Nội dung, điều khoản bên trong ⇒ notebook_search với doc_code (tìm sâu), trích mã + trang. " +
  "Ai / cái gì liên quan cái gì ⇒ tra quan hệ rồi mở lại tài liệu gốc lấy chữ. Số tiền, tổng, hạn ⇒ thẻ trong sổ hoặc sổ Twin Sheet (twinsheet_aggregate), KHÔNG lấy từ đồ thị tri thức.";

/** Next tier a document offers: only a document that is already embedded (L2) or graphed (L3) has something deeper than its register line. */
export function nextTier(d: DocIndexDocItem): "detail" | "graph" | null {
  if (d.tier === "L3") return "graph";
  if (d.tier === "L2") return "detail";
  return null;
}

/** The hint line (D126-10): after an instant answer about a document that has a deeper tier, offer ONE more step. Only for documents named by the question; '' when none has a deeper tier. */
export function nextTierHint(hits: readonly DocIndexDocItem[]): string {
  const deeper = hits.filter((d) => nextTier(d) !== null).slice(0, 2);
  if (deeper.length === 0) return "";
  return `Gợi ý tầng kế: ${deeper.map((d) => d.code).join(", ")} đã học nội dung ⇒ sau khi trả lời từ sổ, hỏi thêm MỘT câu "Boss muốn em xem chi tiết trong tài liệu không?".`;
}

const SHEET_MAX = 8;
const NB_MAX = 6;
const SKILL_MAX = 6;

export function shelfRows(items: readonly DocIndexItem[]): { sheets: DocIndexSheetItem[]; notebooks: DocIndexNotebookItem[]; skills: DocIndexSkillItem[] } {
  return {
    sheets: items.filter((r): r is DocIndexSheetItem => r.row === "sheet"),
    notebooks: items.filter((r): r is DocIndexNotebookItem => r.row === "notebook"),
    skills: items.filter((r): r is DocIndexSkillItem => r.row === "skill"),
  };
}

/** "Sổ · Notebook · Kỹ năng" of the person: labels and counts only — a figure is read with the sheet tools, a skill body with skills.get. Rows named in the question come first. Pure. */
export function shelfBlock(items: readonly DocIndexItem[], query = ""): string {
  const { sheets, notebooks, skills } = shelfRows(items);
  const q = foldVi(query);
  const isNamed = (label: string): boolean => q !== "" && q.includes(foldVi(label));
  const named = <T>(rows: readonly T[], label: (r: T) => string): T[] => [...rows.filter((r) => isNamed(label(r))), ...rows.filter((r) => !isNamed(label(r)))];
  const lines: string[] = [];
  if (sheets.length) lines.push(`- Sổ: ${named(sheets, (s) => s.label).slice(0, SHEET_MAX).map((s) => `${s.label} (${s.sheet_key}${s.rows > 0 ? `, ${s.rows} dòng` : ""})`).join("; ")}`);
  if (notebooks.length) lines.push(`- Notebook: ${named(notebooks, (n) => n.title).slice(0, NB_MAX).map((n) => `${n.ref} ${n.title}`).join("; ")}`);
  if (skills.length) lines.push(`- Kỹ năng: ${named(skills, (s) => s.name).slice(0, SKILL_MAX).map((s) => `${s.name} v${s.ver}`).join("; ")}`);
  return lines.length ? ["Bộ não có:", ...lines].join("\n") : "";
}

/** Open = not done / failed. Lines, the one named in the question first, ≤ 4. Pure. */
export const REGISTRY_JOB_MAX_LINES = 4;
const JOB_STATUS_VI: Record<string, string> = { pending: "chờ bắt đầu", running: "đang làm", reviewing: "chờ Boss duyệt", blocked: "đang vướng" };
const JOB_TAIL = 'Hỏi việc tới đâu ⇒ trả lời từ dòng việc ở trên; cần từng bước / tệp của việc ⇒ journal_find với job="JB-…".';

export function jobRows(items: readonly DocIndexItem[]): DocIndexJobItem[] {
  return items.filter((r): r is DocIndexJobItem => r.row === "job");
}

export function jobBlock(items: readonly DocIndexItem[], query = ""): string {
  const open = jobRows(items).filter((j) => JOB_STATUS_VI[j.status]);
  if (open.length === 0) return "";
  const named = new Set([...query.matchAll(/\bjb[\s-]?(\d{1,12})\b/gi)].map((m) => `JB-${m[1]}`));
  const ordered = [...open.filter((j) => named.has(j.ref)), ...open.filter((j) => !named.has(j.ref))].slice(0, REGISTRY_JOB_MAX_LINES);
  const lines = ordered.map((j) => {
    const parts = [j.ref, j.goal || "(việc)", JOB_STATUS_VI[j.status]!];
    if (j.steps[1] > 0) parts.push(`${j.steps[0]}/${j.steps[1]} bước`);
    if (j.output_refs.length) parts.push(`sản phẩm ${j.output_refs.slice(0, 4).join(", ")}`);
    return `- ${parts.join(" · ")}`;
  });
  return [`Việc đang mở (${open.length}):`, ...lines].join("\n");
}

function renderDocs(docs: readonly DocIndexDocItem[], query: string, maxChars: number): string {
  const hits = query.trim() ? matchRegistry(query, docs) : [];
  const ordered = [...hits.map((c) => docs.find((d) => d.code === c)!).filter(Boolean), ...docs.filter((d) => !hits.includes(d.code))];
  const head = [
    `Sổ tài liệu của Boss (${docs.length} mục${hits.length ? `; khớp câu hỏi: ${hits.join(", ")}` : ""}):`,
  ];
  const hitDocs = hits.map((c) => docs.find((d) => d.code === c)).filter((d): d is DocIndexDocItem => !!d);
  // the TOP hit only: a weaker BM25 neighbour ("họp" also folds into "hợp đồng") is not the document being answered
  const hint = nextTierHint(hitDocs.slice(0, 1));
  const tail =
    "Trả lời từ sổ này trước khi gọi công cụ (mã, ngày, hạn, tóm tắt). Cần nội dung bên trong một tài liệu ⇒ notebook_search với doc_code; " +
    "cần nguyên văn ⇒ read_document; chủ muốn nhận file ⇒ send_document. Không đoán mã không có trong sổ, không dán link. " +
    "Số tiền, tổng, hạn lấy từ thẻ / sổ, không từ đồ thị tri thức; quan hệ giữa các tài liệu mới dùng đồ thị rồi mở lại tài liệu gốc." +
    (hint ? `\n${hint}` : "");
  const lines: string[] = [];
  let used = head[0].length + tail.length + 2;
  for (const d of ordered.slice(0, Math.max(REGISTRY_BLOCK_MAX_LINES, hits.length))) {
    const l = line(d);
    if (used + l.length + 1 > maxChars) break;
    lines.push(l);
    used += l.length + 1;
  }
  if (lines.length === 0) return "";
  return [...head, ...lines, tail].join("\n");
}

// ── [2026-10-18 03:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) ─────────────────────────────────────────────
export type AnswerRung = "T1" | "T2" | "T3" | "T4" | "T5";

/**
 * Highest rung of the answer ladder a turn used (doc 76): T5 send_document · T4 notebook_search WITHOUT codes (wide search) ·
 * T3 read_document · T2 notebook_search with doc_codes · T1 the register block alone answered (no document tool). null = the turn
 * had no register block and touched no document tool (not a document question). Pure; names + one flag, never content.
 */
export function answerRung(calls: readonly { toolName: string; input?: unknown }[], registryShown: boolean): AnswerRung | null {
  const has = (name: string, pred: (i: Record<string, unknown>) => boolean = () => true) =>
    calls.some((c) => c.toolName === name && pred(c.input && typeof c.input === "object" ? (c.input as Record<string, unknown>) : {}));
  const withCodes = (i: Record<string, unknown>) => Array.isArray(i.doc_codes) && i.doc_codes.length > 0;
  if (has("send_document") || has("send_documents")) return "T5"; // [2026-10-27 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B5 — several original files sent is T5 too
  if (has("notebook_search", (i) => !withCodes(i))) return "T4";
  if (has("read_document")) return "T3";
  if (has("notebook_search", withCodes)) return "T2";
  return registryShown ? "T1" : null;
}
