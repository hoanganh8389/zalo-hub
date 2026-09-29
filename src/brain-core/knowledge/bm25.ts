// BM25 thuần (không DB/env) cho truy hồi chunk tri thức tiếng Việt.
// Token hoá: giữ bản có dấu + phát thêm bản bỏ dấu ⇒ truy vấn gõ không dấu vẫn khớp.

const STOPWORDS: ReadonlySet<string> = new Set([
  "và", "là", "của", "có", "cho", "các", "những", "được", "với", "thì",
  "mà", "này", "đó", "em", "anh", "chị", "ạ", "nhé", "không", "gì",
  "nào", "thế", "vậy", "ko", "k", "ơi", "bạn", "mình", "tôi", "shop",
]);

const SPLIT_RE = /[^\p{L}\p{N}]+/u;
const DIGITS_RE = /^\p{N}+$/u;
const COMBINING_RE = /[̀-ͯ]/g;

/** Chữ thường + NFC. */
export function normalizeVi(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/** Chữ thường + bỏ dấu tiếng Việt (đ/Đ → d). */
export function foldVi(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(COMBINING_RE, "")
    .replace(/đ/g, "d")
    .normalize("NFC");
}

/** Token hoá: mỗi token giữ lại phát cả bản có dấu và bản bỏ dấu (dedupe khi trùng). */
export function tokenizeVi(text: string): string[] {
  const out: string[] = [];
  for (const tok of normalizeVi(text).split(SPLIT_RE)) {
    if (!tok) continue;
    if (tok.length === 1 && !DIGITS_RE.test(tok)) continue;
    if (STOPWORDS.has(tok)) continue;
    out.push(tok);
    const folded = foldVi(tok);
    if (folded !== tok) out.push(folded);
  }
  return out;
}

export type Bm25Doc = { id: string; text: string; title?: string };

export type Bm25Options = { k1?: number; b?: number; titleWeight?: number };

type Posting = { docIdx: number; tf: number };

export class Bm25Index {
  private readonly ids: string[];
  private readonly docLen: Float64Array;
  private readonly postings = new Map<string, Posting[]>();
  private readonly avgdl: number;
  private readonly k1: number;
  private readonly b: number;

  constructor(docs: Bm25Doc[], opts: Bm25Options = {}) {
    this.k1 = opts.k1 ?? 1.2;
    this.b = opts.b ?? 0.75;
    // titleWeight = số lần token tiêu đề được cộng vào token của doc
    const titleRepeat = Math.max(0, Math.round(opts.titleWeight ?? 1));
    this.ids = docs.map((d) => d.id);
    this.docLen = new Float64Array(docs.length);
    let total = 0;
    docs.forEach((doc, docIdx) => {
      const tokens = tokenizeVi(doc.text);
      if (doc.title && titleRepeat > 0) {
        const t = tokenizeVi(doc.title);
        for (let i = 0; i < titleRepeat; i++) tokens.push(...t);
      }
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const [term, n] of tf) {
        let list = this.postings.get(term);
        if (!list) this.postings.set(term, (list = []));
        list.push({ docIdx, tf: n });
      }
      this.docLen[docIdx] = tokens.length;
      total += tokens.length;
    });
    this.avgdl = docs.length > 0 ? total / docs.length : 0;
  }

  get size(): number {
    return this.ids.length;
  }

  /** Okapi BM25; chỉ duyệt postings của term trong truy vấn. */
  search(query: string, k = 4): { id: string; score: number }[] {
    const n = this.ids.length;
    if (n === 0 || k <= 0) return [];
    const terms = [...new Set(tokenizeVi(query))];
    const scores = new Map<number, number>();
    const { k1, b } = this;
    const avgdl = this.avgdl || 1;
    for (const term of terms) {
      const list = this.postings.get(term);
      if (!list) continue;
      const df = list.length;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      for (const { docIdx, tf } of list) {
        const norm = k1 * (1 - b + (b * this.docLen[docIdx]) / avgdl);
        const s = (idf * tf * (k1 + 1)) / (tf + norm);
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + s);
      }
    }
    const hits: { id: string; score: number }[] = [];
    for (const [docIdx, score] of scores) {
      if (score > 0) hits.push({ id: this.ids[docIdx], score });
    }
    hits.sort((x, y) => y.score - x.score || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    return hits.slice(0, k);
  }
}
