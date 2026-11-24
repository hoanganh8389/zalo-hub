/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B17 (doc 30 §3, D140-9) — new file: the `<Facts>` of one attachment in turn-context@1.1, PURE.
// TC-3 stays: no file CONTENT goes into the XML — Facts are derived metadata (type, title, date, total, party, read state, book state), ≤ 300 chars per file, ≤ 3 files per turn,
// so "ghi sổ cái hoá đơn vừa gửi" books the right number without a journal_get, and "ok" never re-offers a file already booked.
import { DOC_TYPE_INFO, type DocMeta, type ReadMeta } from "./doc-meta.js";

export const FACTS_MAX_CHARS = 300;
export const FACTS_MAX_FILES = 3;
export type TcFacts = { doc_type: string; title?: string; doc_date?: string; total?: number; currency?: string; direction?: string; party?: string; read?: string; uncertain?: string; book_state?: string };

/** the Facts of one read file; null when nothing useful was understood. Sensitive papers: type + title + date only. Pure. */
export function bizcityFactsOf(r: { doc?: DocMeta | null; read?: ReadMeta | null } | null, bookState?: string | null, bookRefs?: readonly string[]): TcFacts | null {
  const d = r?.doc;
  if (!d) return null;
  const f: TcFacts = { doc_type: d.type };
  const cut = (s: string, n: number): string => s.replace(/["<>&\s]+/g, " ").trim().slice(0, n);
  if (d.title) f.title = cut(d.title, 90);
  if (d.date) f.doc_date = d.date;
  if (!d.sensitive && !DOC_TYPE_INFO[d.type].sensitive) {
    if (d.totals) {
      f.total = d.totals.amount;
      f.currency = d.totals.currency;
      if (d.totals.direction !== "unknown") f.direction = d.totals.direction;
    }
    const p = d.parties?.[0]?.name;
    if (p) f.party = cut(p, 60);
    if (d.uncertain?.length) f.uncertain = cut(d.uncertain.slice(0, 4).join(","), 60);
  }
  if (r?.read) f.read = r.read.status === "full" ? "full" : `partial:${r.read.pages_read}/${r.read.pages}`;
  const state = bookState ?? d.book?.state;
  if (state && state !== "none") f.book_state = state === "recorded" && (bookRefs?.length || d.book?.refs?.length) ? `recorded:${[...(bookRefs ?? d.book?.refs ?? [])].slice(0, 3).join("+")}` : state;
  // the 300-char budget: drop the least useful keys first
  const order: (keyof TcFacts)[] = ["uncertain", "party", "title"];
  let len = JSON.stringify(f).length;
  for (const k of order) {
    if (len <= FACTS_MAX_CHARS) break;
    delete f[k];
    len = JSON.stringify(f).length;
  }
  return f;
}

/** `<Facts …/>` as XML attributes (escaped). Pure. */
export function factsXml(f: TcFacts): string {
  const esc = (v: unknown): string => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<Facts ${Object.entries(f).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}/>`;
}
