/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 (doc 30 BM-9, D144-17) — mô hình THUẦN của view "⑩ Khen & chê": chuẩn hoá thân GET /api/ops/guru-feedback
// (máy chủ đã che SĐT / email / số tài khoản; ở đây che thêm một lần thứ hai cho chắc), dựng query lọc, nhãn loại / term. Không React — test được bằng node:test.

export type GfKind = "praise" | "complaint" | "redo";
export type GfItem = {
  id: number;
  at: string;
  day: string;
  tenant_id: number;
  account_id: string;
  guru_id: number;
  kind: GfKind;
  term: string;
  turn_ref: string | null;
  turn_id: number | null;
  customer_text: string | null;
  guru_reply: string | null;
  tools: string[];
  reviewed: boolean;
};
export type GfList = { days: number; total: number; counts: { praise: number; complaint: number; redo: number; reviewed: number }; terms: [string, number][]; gurus: number[]; items: GfItem[] };

export const KIND_LABEL: Record<GfKind, string> = { praise: "👏 Khen", complaint: "👎 Chê", redo: "↻ Làm lại" };
export const KIND_TONE: Record<GfKind, "green" | "red" | "amber"> = { praise: "green", complaint: "red", redo: "amber" };
export const GF_DAYS = [1, 7, 14, 30] as const;

const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LONG_NUM_RE = /(?<!\d)\d{9,19}(?!\d)/g;
/** che lần hai ở trình duyệt (máy chủ đã che bằng mask() của ops-feedback.ts) */
export function maskAgain(s: string | null | undefined, n = 600): string | null {
  if (s === null || s === undefined) return null;
  const t = String(s).replace(PHONE_RE, "***").replace(EMAIL_RE, "***@***").replace(LONG_NUM_RE, "***").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** nhãn gọn của term: p_cam_on ⇒ cam on · rft_redo ⇒ RFT redo */
export function termLabel(term: string): string {
  if (term.startsWith("rft_")) return `RFT ${term.slice(4)}`;
  return term.replace(/^[pc]_/, "").replace(/_/g, " ");
}

const int = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);

/** THUẦN — thân trả về ⇒ mô hình hiện; trường lạ / thiếu không làm vỡ trang */
export function normalizeGuruFeedback(raw: unknown): GfList {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const c = (o.counts && typeof o.counts === "object" ? o.counts : {}) as Record<string, unknown>;
  const terms = o.terms && typeof o.terms === "object" ? Object.entries(o.terms as Record<string, unknown>).map(([k, v]) => [k, int(v)] as [string, number]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) : [];
  const items: GfItem[] = (Array.isArray(o.items) ? o.items : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .filter((x) => x.kind === "praise" || x.kind === "complaint" || x.kind === "redo")
    .map((x) => {
      const ref = typeof x.turn_ref === "string" && /^agent_turns:\d+$/.test(x.turn_ref) ? x.turn_ref : null;
      return {
        id: int(x.id),
        at: String(x.at ?? ""),
        day: String(x.day ?? ""),
        tenant_id: int(x.tenant_id),
        account_id: String(x.account_id ?? ""),
        guru_id: int(x.guru_id),
        kind: x.kind as GfKind,
        term: String(x.term ?? ""),
        turn_ref: ref,
        turn_id: ref ? Number(ref.slice("agent_turns:".length)) : null,
        customer_text: maskAgain(x.customer_text as string | null),
        guru_reply: maskAgain(x.guru_reply as string | null),
        tools: Array.isArray(x.tools) ? x.tools.map(String).slice(0, 12) : [],
        reviewed: x.reviewed === true,
      };
    });
  return {
    days: int(o.days) || 7,
    total: int(o.total),
    counts: { praise: int(c.praise), complaint: int(c.complaint), redo: int(c.redo), reviewed: int(c.reviewed) },
    terms,
    gurus: Array.isArray(o.gurus) ? o.gurus.map(int) : [],
    items,
  };
}

/** THUẦN — query của GET /api/ops/guru-feedback (bỏ trường rỗng; 7 ngày là mặc định) */
export function guruFeedbackQuery(p: { days?: number; tenant?: string; guru?: string; kind?: string; term?: string; tool?: string }): string {
  const q = new URLSearchParams();
  if (p.days && p.days !== 7) q.set("days", String(p.days));
  for (const k of ["tenant", "guru", "kind", "term", "tool"] as const) if (p[k]) q.set(k, String(p[k]));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/* ───────── 📖 Từ điển khen / chê (S144-CELL4) ───────── */
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 (doc 30 BM-9 "từ khoá nào hay bắt nhầm thì sửa từ điển ngay từ màn này") — mô hình THUẦN của panel
// "📖 Từ điển khen / chê": chuẩn hoá thân GET /api/ops/guru-feedback/dict, thêm / bớt cụm (tự xếp vào phrases / accented / emoji), thân PUT, đếm thay đổi chưa lưu.
// Máy chủ kiểm lại CHẶT (guru-feedback-dict-store.ts) — ở đây chỉ chặn sớm để báo lỗi ngay trong ô nhập.

export type DictKind = "praise" | "complaint";
/** danh sách sửa được trên màn này (`except` giữ nguyên khi lưu) */
export type DictList = "phrases" | "accented" | "emoji";
export const DICT_LISTS: readonly DictList[] = ["phrases", "accented", "emoji"];
export type DictTermM = { id: string; kind: DictKind; phrases: string[]; accented: string[]; emoji: string[]; except: string[]; short_only: boolean };
export type DictLimits = { str_max: number; list_max: number; kind_max: number; terms_max: number };
export type DictModel = {
  source: "builtin" | "data_dir";
  override_invalid: boolean;
  updated_at: string | null;
  max_chars: number;
  negations: string[];
  terms: DictTermM[];
  hits: Record<string, number>;
  hits_days: number;
  limits: DictLimits;
};
export const DICT_KIND_LABEL: Record<DictKind, string> = { praise: "👏 Khen", complaint: "👎 Chê" };
export const DICT_LIST_HINT: Record<DictList, string> = { phrases: "khớp không dấu", accented: "chỉ khớp đúng dấu", emoji: "emoji / mã sticker" };
const DEFAULT_LIMITS: DictLimits = { str_max: 40, list_max: 80, kind_max: 300, terms_max: 100 };
const TERM_ID = /^[a-z][a-z0-9_]{1,39}$/;
const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f]");
const REGEX_META = /[\\^$*+?()[\]{}|<>]/;

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** THUẦN — thân GET /api/ops/guru-feedback/dict ⇒ mô hình; term sai id / kind bị bỏ, trường thiếu không làm vỡ panel */
export function normalizeDict(raw: unknown): DictModel {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = (o.dict && typeof o.dict === "object" ? o.dict : {}) as Record<string, unknown>;
  const l = (o.limits && typeof o.limits === "object" ? o.limits : {}) as Record<string, unknown>;
  const hits: Record<string, number> = {};
  if (o.hits && typeof o.hits === "object") for (const [k, v] of Object.entries(o.hits as Record<string, unknown>)) if (TERM_ID.test(k)) hits[k] = int(v);
  const terms: DictTermM[] = (Array.isArray(d.terms) ? d.terms : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .filter((x) => typeof x.id === "string" && TERM_ID.test(x.id) && (x.kind === "praise" || x.kind === "complaint"))
    .map((x) => ({ id: String(x.id), kind: x.kind as DictKind, phrases: strList(x.phrases), accented: strList(x.accented), emoji: strList(x.emoji), except: strList(x.except), short_only: x.short_only === true }));
  return {
    source: o.source === "data_dir" ? "data_dir" : "builtin",
    override_invalid: o.override_invalid === true,
    updated_at: typeof o.updated_at === "string" ? o.updated_at : null,
    max_chars: int(d.max_chars) || 80,
    negations: strList(d.negations),
    terms,
    hits,
    hits_days: int(o.hits_days) || 30,
    limits: { str_max: int(l.str_max) || DEFAULT_LIMITS.str_max, list_max: int(l.list_max) || DEFAULT_LIMITS.list_max, kind_max: int(l.kind_max) || DEFAULT_LIMITS.kind_max, terms_max: int(l.terms_max) || DEFAULT_LIMITS.terms_max },
  };
}

/** THUẦN — NFC + gộp khoảng trắng */
export const cleanPhrase = (s: string): string => String(s ?? "").normalize("NFC").replace(/\s+/g, " ").trim();

/** THUẦN — cụm mới vào danh sách nào: không có chữ / số ⇒ emoji; mã sticker `/-xxx` ⇒ emoji; có dấu tiếng Việt ⇒ accented (chỉ khớp đúng dấu); còn lại ⇒ phrases (khớp mọi cách gõ) */
export function phraseListOf(s: string): DictList {
  const t = cleanPhrase(s);
  if (!/[\p{L}\p{N}]/u.test(t)) return "emoji";
  if (/^\/-[a-z]+$/i.test(t)) return "emoji"; // mã sticker Zalo: /-strong, /-heart
  const lower = t.toLowerCase();
  const folded = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0111/g, "d");
  return folded !== lower ? "accented" : "phrases";
}

/** THUẦN — lỗi của một cụm (null = được); cùng luật máy chủ: literal, không ký tự regex / điều khiển, ≤ str_max ký tự */
export function phraseError(s: string, limits: DictLimits = DEFAULT_LIMITS): string | null {
  if (CONTROL.test(String(s ?? ""))) return "Cụm có ký tự điều khiển.";
  const t = cleanPhrase(s);
  if (!t) return "Nhập cụm cần thêm.";
  if ([...t].length > limits.str_max) return `Cụm dài quá ${limits.str_max} ký tự.`;
  if (REGEX_META.test(t)) return "Cụm là chữ thường (literal) — không dùng \\ ^ $ * + ? ( ) [ ] { } | < >.";
  return null;
}

/** id nhóm "từ thêm" của mỗi loại — nơi nhận cụm mới khi không chọn nhóm có sẵn */
export const customTermId = (kind: DictKind): string => (kind === "praise" ? "p_them" : "c_them");

const kindSize = (m: DictModel, kind: DictKind): number => m.terms.filter((t) => t.kind === kind).reduce((n, t) => n + t.phrases.length + t.accented.length + t.emoji.length, 0);

/**
 * THUẦN — thêm một cụm vào nhóm `termId` (rỗng ⇒ nhóm "từ thêm" của loại, tạo ở CUỐI nếu chưa có — term đứng trước thắng, nhóm mới không giành lời của nhóm cũ).
 * Trả mô hình mới (không sửa mô hình cũ) hoặc lỗi.
 */
export function addPhrase(m: DictModel, kind: DictKind, termId: string, text: string): { model: DictModel; error: string | null; list?: DictList } {
  const err = phraseError(text, m.limits);
  if (err) return { model: m, error: err };
  const value = cleanPhrase(text);
  const id = termId || customTermId(kind);
  const list = phraseListOf(value);
  const exists = m.terms.find((t) => t.id === id);
  if (exists && exists.kind !== kind) return { model: m, error: "Nhóm này thuộc loại khác." };
  const key = value.toLowerCase();
  const dup = m.terms.find((t) => t.kind === kind && DICT_LISTS.some((l) => t[l].some((x) => x.toLowerCase() === key)));
  if (dup) return { model: m, error: `Đã có trong nhóm ${termLabel(dup.id)}.` };
  if (exists && exists[list].length >= m.limits.list_max) return { model: m, error: `Nhóm đã đủ ${m.limits.list_max} cụm.` };
  if (kindSize(m, kind) >= m.limits.kind_max) return { model: m, error: `Mỗi loại tối đa ${m.limits.kind_max} cụm.` };
  if (!exists && m.terms.length >= m.limits.terms_max) return { model: m, error: `Tối đa ${m.limits.terms_max} nhóm.` };
  const terms: DictTermM[] = exists
    ? m.terms.map((t) => (t.id === id ? { ...t, [list]: [...t[list], value] } : t))
    : [...m.terms, { id, kind, phrases: [], accented: [], emoji: [], except: [], short_only: false, [list]: [value] }];
  return { model: { ...m, terms }, error: null, list };
}

/** THUẦN — bỏ một cụm (×). Nhóm hết cụm vẫn hiện tới khi lưu (dictPayload bỏ nhóm rỗng). */
export function removePhrase(m: DictModel, termId: string, list: DictList, value: string): DictModel {
  return { ...m, terms: m.terms.map((t) => (t.id === termId ? { ...t, [list]: t[list].filter((x) => x !== value) } : t)) };
}

/** THUẦN — thân PUT /api/ops/guru-feedback/dict (đúng hình dạng guru-feedback-dict@1; bỏ nhóm không còn cụm; bỏ trường rỗng) */
export function dictPayload(m: DictModel): { contract: "guru-feedback-dict@1"; max_chars: number; negations: string[]; terms: Record<string, unknown>[] } {
  const terms = m.terms
    .filter((t) => t.phrases.length + t.accented.length + t.emoji.length > 0)
    .map((t) => {
      const x: Record<string, unknown> = { id: t.id, kind: t.kind };
      for (const l of [...DICT_LISTS, "except"] as const) if (t[l].length) x[l] = [...t[l]];
      if (t.short_only) x.short_only = true;
      return x;
    });
  return { contract: "guru-feedback-dict@1", max_chars: m.max_chars, negations: [...m.negations], terms };
}

/** THUẦN — số cụm thêm / bớt so với bản đã lưu (nhãn "chưa lưu") */
export function dictChanges(saved: DictModel, draft: DictModel): { added: number; removed: number } {
  const set = (m: DictModel) => new Set(m.terms.flatMap((t) => DICT_LISTS.flatMap((l) => t[l].map((v) => `${t.id}|${l}|${v.toLowerCase()}`))));
  const a = set(saved);
  const b = set(draft);
  return { added: [...b].filter((x) => !a.has(x)).length, removed: [...a].filter((x) => !b.has(x)).length };
}

/** THUẦN — các nhóm của một loại theo THỨ TỰ từ điển (thứ tự quyết định term nào thắng) + số lần trúng */
export function termsOfKind(m: DictModel, kind: DictKind): { term: DictTermM; hits: number }[] {
  return m.terms.filter((t) => t.kind === kind).map((term) => ({ term, hits: m.hits[term.id] ?? 0 }));
}
