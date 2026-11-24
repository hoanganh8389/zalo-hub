/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — nhận diện KHEN / CHÊ của khách sau câu trả lời của Guru (doc 35 C-BM3, doc 30 BM-5, D144-14) — tệp mới.
//
// THUẦN, không gọi LLM (rẻ, không rò rỉ): từ điển JSON (`guru-feedback-dict.json`, sửa được) + emoji. Không đọc DB, không đọc env — đường ghi
// (guru-feedback.ts) lo cửa sổ 30 phút, vai (chỉ khách), trần 3 lời khen / khách / ngày và guru_id.
//   • tin ngắn (≤ max_chars, mặc định 80): mọi term (cụm không dấu, cụm có dấu, emoji);
//   • tin dài hơn: chỉ cụm ≥ 2 từ và không `short_only` ("khớp nguyên cụm") — "cảm ơn" giữa một đoạn dài vẫn trúng, "tệ" / 👍 lẫn trong đoạn dài thì không;
//   • chê thắng khen trong cùng một tin ("cảm ơn nhưng sai rồi" ⇒ chê); lời khen đứng sau từ phủ định ("không tốt lắm") không tính;
//   • `classifyGuruFeedback` thêm tín hiệu `right-first-time@1` có sẵn (sửa / làm lại / 👎, `followupOf`) ⇒ kind `redo`, term `rft_<followup>`.
import bundled from "./guru-feedback-dict.json" with { type: "json" };
import { foldVi, followupOf } from "./right-first-time.js";

export type GuruFeedbackKind = "praise" | "complaint" | "redo";
export type GuruFeedbackHit = { kind: GuruFeedbackKind; term: string };

export type DictTerm = {
  id: string;
  kind: "praise" | "complaint";
  /** so khớp KHÔNG dấu (foldVi hai phía) */
  phrases?: string[];
  /** chỉ khớp khi gõ đúng dấu (chữ thường NFC) */
  accented?: string[];
  /** so nguyên ký tự, bỏ U+FE0F */
  emoji?: string[];
  short_only?: boolean;
  /** có cụm nào ở đây trong tin ⇒ term này không tính (so không dấu) */
  except?: string[];
};
export type GuruFeedbackDict = { contract?: string; max_chars?: number; negations?: string[]; terms: DictTerm[] };

export const DEFAULT_MAX_CHARS = 80;
export const TERM_ID_RE = /^[a-z][a-z0-9_]{1,39}$/;

/** từ điển đóng gói kèm bản build */
export const BUNDLED_DICT: GuruFeedbackDict = bundled as GuruFeedbackDict;

/** THUẦN — kiểm + làm sạch một từ điển (bản sửa ở DATA_DIR có thể hỏng): bỏ term sai id / sai kind; không còn term nào ⇒ null */
export function sanitizeDict(raw: unknown): GuruFeedbackDict | null {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.terms)) return null;
  const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0 && x.length <= 60).slice(0, 80) : undefined);
  const terms: DictTerm[] = [];
  for (const t of o.terms as unknown[]) {
    const x = t && typeof t === "object" ? (t as Record<string, unknown>) : null;
    if (!x || typeof x.id !== "string" || !TERM_ID_RE.test(x.id) || (x.kind !== "praise" && x.kind !== "complaint")) continue;
    terms.push({ id: x.id, kind: x.kind, phrases: strs(x.phrases), accented: strs(x.accented), emoji: strs(x.emoji), short_only: x.short_only === true, except: strs(x.except) });
  }
  if (!terms.length) return null;
  const max = Number(o.max_chars);
  return { contract: typeof o.contract === "string" ? o.contract : undefined, max_chars: Number.isInteger(max) && max >= 10 && max <= 500 ? max : DEFAULT_MAX_CHARS, negations: strs(o.negations) ?? [], terms };
}

const VS16 = /️/g;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lowerNfc = (s: string): string => String(s || "").normalize("NFC").toLowerCase();
const wordsOf = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/** vị trí mọi lần cụm `p` xuất hiện như một cụm từ đứng riêng (ranh giới chữ / số Unicode) trong `t` */
function hits(t: string, p: string): number[] {
  const body = p.trim().split(/\s+/).map(esc).join("\\s+");
  if (!body) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "gu");
  const out: number[] = [];
  for (let m = re.exec(t); m; m = re.exec(t)) {
    out.push(m.index);
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return out;
}

/** 1–2 từ ngay trước vị trí `at` có từ phủ định ("không tốt lắm", "chưa chuẩn lắm") */
function negatedAt(t: string, at: number, negs: ReadonlySet<string>): boolean {
  const before = t.slice(Math.max(0, at - 24), at).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(-2);
  return before.some((w) => negs.has(w));
}

type Prepared = { raw: string; folded: string; lower: string; short: boolean; negs: ReadonlySet<string> };

function termHit(term: DictTerm, x: Prepared): boolean {
  if (term.short_only && !x.short) return false;
  if (term.except?.some((e) => hits(x.folded, foldVi(e)).length > 0 || hits(x.lower, lowerNfc(e)).length > 0)) return false;
  const ok = (positions: number[], text: string) => positions.some((p) => term.kind !== "praise" || !negatedAt(text, p, x.negs));
  for (const p of term.phrases ?? []) {
    if (!x.short && wordsOf(p) < 2) continue;
    if (ok(hits(x.folded, foldVi(p)), x.folded)) return true;
  }
  for (const p of term.accented ?? []) {
    if (!x.short && wordsOf(p) < 2) continue;
    if (ok(hits(x.lower, lowerNfc(p)), x.lower)) return true;
  }
  if (x.short) for (const e of term.emoji ?? []) if (x.raw.includes(e.replace(VS16, ""))) return true;
  return false;
}

/**
 * THUẦN — lời khen / chê của một tin khách theo từ điển. Chê thắng khen; trong cùng loại, term đứng trước trong từ điển thắng. Không trúng ⇒ null.
 * Chỉ trả MÃ term (`p_cam_on`, `c_sai_roi`…) — không bao giờ trả chữ của khách.
 */
export function detectGuruFeedback(text: string, dict: GuruFeedbackDict = BUNDLED_DICT): { kind: "praise" | "complaint"; term: string } | null {
  const raw = String(text ?? "").replace(VS16, "").trim();
  if (!raw) return null;
  const negs = new Set((dict.negations ?? []).map((n) => foldVi(n)).concat((dict.negations ?? []).map(lowerNfc)));
  const x: Prepared = { raw, folded: foldVi(raw), lower: lowerNfc(raw), short: [...raw].length <= (dict.max_chars ?? DEFAULT_MAX_CHARS), negs };
  for (const kind of ["complaint", "praise"] as const) {
    for (const t of dict.terms) if (t.kind === kind && termHit(t, x)) return { kind, term: t.id };
  }
  return null;
}

/** RFT followup ⇒ kind `redo` (doc 35 C-BM3: "redo = tín hiệu right-first-time@1 có sẵn (sửa / làm lại / 👎)") */
const RFT_REDO = new Set(["redo", "correction", "thumbs_down"]);

/**
 * THUẦN — phân loại đầy đủ một tin của khách trong cửa sổ 30 phút sau câu trả lời của Guru:
 *   1) chê theo từ điển ⇒ `complaint` · 2) tín hiệu RFT (làm lại / sửa / 👎) ⇒ `redo` (term `rft_<followup>`) · 3) khen theo từ điển ⇒ `praise` · không ⇒ null.
 */
export function classifyGuruFeedback(text: string, dict: GuruFeedbackDict = BUNDLED_DICT): GuruFeedbackHit | null {
  const d = detectGuruFeedback(text, dict);
  if (d?.kind === "complaint") return d;
  const f = followupOf(text);
  if (RFT_REDO.has(f)) return { kind: "redo", term: `rft_${f}` };
  return d;
}
