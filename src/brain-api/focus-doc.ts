/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 (Context, D131-8 — "đúng nguồn"; ca Zalo 02:04–02:07: chủ gửi hợp đồng rồi nhắn "tóm tắt cho anh"
// ⇒ cell hỏi "Anh gửi mã tài liệu trong sổ (dạng TL-123…)", planner hỏi "Anh gửi hợp đồng…" dù file đã ở trong sổ TL-7215). The document the person is talking about =
// the newest file THEY sent in THIS conversation (not one the assistant made) within FOCUS_DOC_WINDOW_MS, resolved to its register code: the doc_index pack first
// (no site call), then one journal.find on the site. Read-only, never a model call; a miss ⇒ null and everything behaves as before.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { find } from "./find.js";
import type { BrainAxisFacts, JournalRow } from "./types.js";

export const FOCUS_DOC_WINDOW_MS = 30 * 60_000;
export const FOCUS_DOC_SITE_MS = 1500;

export type SentDoc = { fileName: string; savedAt: number; generated?: boolean };
export type FocusDoc = { code: string; title: string; fileName: string; savedAt: number; source: "pack" | "site" };

const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
/** "Rieng-tu-hop-dong_v2_sửa.docx" ⇒ "rieng tu hop dong v2 sua" */
export function normDocName(name: string): string {
  return fold(name.replace(/\.[a-z0-9]{1,5}$/i, ""))
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** THUẦN: the newest file the person sent here within the window (files the assistant generated are not "what they are talking about") */
export function latestSentDoc(docs: readonly SentDoc[], nowMs: number, windowMs = FOCUS_DOC_WINDOW_MS): SentDoc | null {
  let best: SentDoc | null = null;
  for (const d of docs) {
    if (d.generated || !d.fileName || d.savedAt < nowMs - windowMs || d.savedAt > nowMs + 60_000) continue;
    if (!best || d.savedAt > best.savedAt) best = d;
  }
  return best;
}

/** THUẦN: the register row of a file name — same name (extension and punctuation aside), or one contains the other (≥ 8 chars); only document codes TL- / JE- */
export function matchRegisterRow(fileName: string, rows: readonly Pick<JournalRow, "ref_code" | "title">[]): { code: string; title: string } | null {
  const want = normDocName(fileName);
  if (want.length < 3) return null;
  let loose: { code: string; title: string } | null = null;
  for (const r of rows) {
    const code = String(r.ref_code ?? "");
    if (!/^(TL|JE)-\d{1,12}$/.test(code)) continue;
    const t = normDocName(String(r.title ?? ""));
    if (!t) continue;
    if (t === want) return { code, title: String(r.title) };
    if (!loose && ((t.includes(want) && want.length >= 8) || (want.includes(t) && t.length >= 8))) loose = { code, title: String(r.title) };
  }
  return loose;
}

/** THUẦN: the words journal.find needs (every word must be in the title): ≤ 5 words of ≥ 3 chars from the file name, accents kept as written */
export function findWordsOf(fileName: string): string {
  return fileName
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3)
    .slice(0, 5)
    .join(" ");
}

export type FocusDeps = { find?: typeof find; now?: () => number };

/**
 * The document the person is talking about in this conversation, with its register code — or null.
 * `docs` = the files kept for this thread (media store), `scope` = the MCP scope of the turn (null ⇒ pack only).
 */
export async function focusDocument(docs: readonly SentDoc[], axis: BrainAxisFacts, scope: SiteToolScope | null, deps: FocusDeps = {}): Promise<FocusDoc | null> {
  const nowMs = (deps.now ?? Date.now)();
  const doc = latestSentDoc(docs, nowMs);
  if (!doc) return null;
  const text = findWordsOf(doc.fileName);
  if (!text) return null;
  const f = deps.find ?? find;
  const q = { text, layers: ["document" as const], limit: 10 };
  // 1. the pack the cell already holds (no site call)
  const fromPack = await f(null, q, { axis }).catch(() => null);
  const hitPack = fromPack && fromPack.ok ? matchRegisterRow(doc.fileName, fromPack.items) : null;
  if (hitPack) return { ...hitPack, fileName: doc.fileName, savedAt: doc.savedAt, source: "pack" };
  // 2. the site (the pack may be older than the file: the receipt of TL-… arrives after the upload)
  if (!scope) return null;
  const fromSite = await f(scope, q, { axis, timeoutMs: FOCUS_DOC_SITE_MS }).catch(() => null);
  const hitSite = fromSite && fromSite.ok ? matchRegisterRow(doc.fileName, fromSite.items) : null;
  return hitSite ? { ...hitSite, fileName: doc.fileName, savedAt: doc.savedAt, source: "site" } : null;
}

/** One line for the prompt / the planner: what "file này", "hợp đồng này", "tóm tắt" points at */
export function focusDocLine(f: FocusDoc, tz = "Asia/Ho_Chi_Minh"): string {
  const hm = new Intl.DateTimeFormat("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(f.savedAt));
  return `Tài liệu người dùng vừa gửi trong cuộc trò chuyện này (lúc ${hm}): ${f.code} «${f.title}». "File này", "tài liệu này", "hợp đồng này", "tóm tắt / đọc / theo dõi hạn" mà không nêu tên khác = tài liệu ${f.code}: dùng đúng mã này (read_document / notebook_search / schedule_task doc_code), KHÔNG hỏi người dùng mã hay bảo họ gửi lại file.`;
}

// ── PHASE-0.132 S132-B3 — every file of the turn's window, not only the newest ───────────────────────────────────────────────────────────────────────────
// [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B3 (TC-3/TC-8, D132-4) — each file the person sent (or the assistant delivered) inside the Turn Context
// window resolves to its register code + version: the doc_index@3 pack first (`ver`), then ONE site journal.find for everything still unresolved (≤ 1.5 s, through brainApi).
// Two different register rows for one file name ⇒ `ambiguous` (the turn asks, never guesses — R-ASK-SUGGEST); several versions of the SAME root ⇒ the highest n (Q132-5).

export const RESOLVE_SITE_MS = FOCUS_DOC_SITE_MS;

export type AttachmentAsk = { fileName: string; savedAt?: number | null; generated?: boolean };
export type ResolvedAttachment = { fileName: string; code: string | null; title: string | null; version: number | null; root_ref: string | null; ambiguous: boolean; source: "pack" | "site" | null };
type RegisterMatch = { code: string; title: string; version: number | null; root: string | null; exact: boolean };

const versionOf = (r: Record<string, unknown>): { n: number | null; root: string | null } => {
  const v = r.version as { n?: unknown; root_ref?: unknown } | number | undefined;
  if (typeof v === "number") return { n: Number.isInteger(v) && v > 0 ? v : null, root: null };
  const n = typeof v?.n === "number" && Number.isInteger(v.n) && v.n > 0 ? v.n : typeof r.ver === "number" && r.ver > 0 ? (r.ver as number) : null;
  const root = typeof v?.root_ref === "string" && /^(TL|JE)-\d{1,12}$/.test(v.root_ref) ? v.root_ref : null;
  return { n, root };
};

/** THUẦN: every register row a file name matches (exact first; containment ≥ 8 chars only when nothing is exact); document codes TL- / JE- only */
export function matchRegisterRows(fileName: string, rows: readonly JournalRow[]): RegisterMatch[] {
  const want = normDocName(fileName);
  if (want.length < 3) return [];
  const exact: RegisterMatch[] = [];
  const loose: RegisterMatch[] = [];
  for (const r of rows) {
    const code = String(r.ref_code ?? "");
    if (!/^(TL|JE)-\d{1,12}$/.test(code)) continue;
    const t = normDocName(String(r.title ?? ""));
    if (!t) continue;
    const v = versionOf(r);
    const m = { code, title: String(r.title), version: v.n, root: v.root, exact: t === want };
    if (m.exact) exact.push(m);
    else if ((t.includes(want) && want.length >= 8) || (want.includes(t) && t.length >= 8)) loose.push(m);
  }
  const pick = exact.length ? exact : loose;
  const seen = new Set<string>();
  return pick.filter((m) => (seen.has(m.code) ? false : (seen.add(m.code), true)));
}

/** THUẦN: one answer out of the matches — same root (or one code) ⇒ the highest version; ≥ 2 different documents ⇒ ambiguous (the newest is kept as the suggestion) */
export function pickRegisterMatch(matches: readonly RegisterMatch[]): { match: RegisterMatch | null; ambiguous: boolean } {
  if (!matches.length) return { match: null, ambiguous: false };
  const rootOf = (m: RegisterMatch): string => m.root ?? m.code;
  const roots = new Set(matches.map(rootOf));
  const best = [...matches].sort((a, b) => (b.version ?? 0) - (a.version ?? 0) || Number(b.code.split("-")[1]) - Number(a.code.split("-")[1]))[0]!;
  return { match: best, ambiguous: roots.size > 1 };
}

/**
 * The register code of each file (same order as `docs`). `scope` null (preview / dry run / no MCP eligibility) ⇒ the pack only, never a site call.
 * Never throws; a miss leaves `code: null` (the file is newer than the register — the receipt of TL-… arrives after the upload).
 */
export async function resolveAttachments(docs: readonly AttachmentAsk[], axis: BrainAxisFacts, scope: SiteToolScope | null, deps: FocusDeps = {}): Promise<ResolvedAttachment[]> {
  const f = deps.find ?? find;
  const out: ResolvedAttachment[] = docs.map((d) => ({ fileName: d.fileName, code: null, title: null, version: null, root_ref: null, ambiguous: false, source: null }));
  const layersOf = (d: AttachmentAsk) => (d.generated ? (["document", "output"] as const) : (["document"] as const));
  const apply = (i: number, rows: readonly JournalRow[], source: "pack" | "site"): boolean => {
    const { match, ambiguous } = pickRegisterMatch(matchRegisterRows(docs[i]!.fileName, rows));
    if (!match) return false;
    out[i] = { fileName: docs[i]!.fileName, code: match.code, title: match.title, version: match.version, root_ref: match.root, ambiguous, source };
    return true;
  };
  // 1. the pack the cell already holds (no site call) — one read per distinct file name
  for (let i = 0; i < docs.length; i++) {
    const text = findWordsOf(docs[i]!.fileName);
    if (!text) continue;
    const r = await f(null, { text, layers: [...layersOf(docs[i]!)], limit: 10 }, { axis }).catch(() => null);
    if (r && r.ok) apply(i, r.items, "pack");
  }
  // 2. ONE site journal.find for what is still unresolved: one file ⇒ its words; several ⇒ the newest register rows (no words), matched by name in code
  const todo = out.map((o, i) => (o.code ? -1 : i)).filter((i) => i >= 0 && findWordsOf(docs[i]!.fileName) !== "");
  if (!scope || !todo.length) return out;
  const q = todo.length === 1 ? { text: findWordsOf(docs[todo[0]!]!.fileName), layers: [...layersOf(docs[todo[0]!]!)], limit: 10 } : { layers: ["document", "output"] as const, limit: 20 };
  const site = await f(scope, { ...q, layers: [...q.layers] }, { axis, timeoutMs: RESOLVE_SITE_MS }).catch(() => null);
  if (site && site.ok) for (const i of todo) apply(i, site.items, "site");
  return out;
}
