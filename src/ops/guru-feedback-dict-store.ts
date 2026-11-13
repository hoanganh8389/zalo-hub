/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — bộ sửa từ điển khen / chê ngay trên màn "⑩ Khen & chê" (doc 30 BM-9: "Từ khoá nào hay bắt nhầm
// thì sửa từ điển ngay từ màn này"; doc 35 C-BM3 `guru-feedback-dict@1`) — tệp mới.
//
//   • đọc: từ điển ĐANG DÙNG (bản sửa `<DATA_DIR>/guru-feedback-dict.json` hợp lệ, hoặc bản đóng gói) + nguồn (`builtin` | `data_dir`) + số lần mỗi term trúng
//     trong 30 ngày (đếm trường `term` của audit `guru.feedback` — chỉ mã, không chữ của khách);
//   • ghi: kiểm CHẶT (từ chối, không lặng lẽ cắt như sanitizeDict của bộ đọc) trong giới hạn bộ đọc chấp nhận ⇒ ghi nguyên tử (tệp tạm + rename) ⇒ xoá cache
//     bộ đọc (áp dụng ngay ở tiến trình này; tiến trình cell khác đọc lại ≤ 5 phút) ⇒ MỘT dòng audit `guru.dict.updated` {v, by, added, removed} (chỉ mã + số);
//   • về mặc định: xoá bản sửa ⇒ bản đóng gói (cùng dòng audit, thêm `reset: true`).
// Cụm là CHUỖI LITERAL: bộ so khớp (guru-feedback-detect.ts) đã escape mọi ký tự regex; ở đây còn từ chối hẳn ký tự điều khiển + ký tự regex
// `\ ^ $ * + ? ( ) [ ] { } |` và `< >` để không ai nhầm từ điển là chỗ viết regex.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { getDb } from "../db/index.js";
import { audit } from "../tenant/audit-log.js";
import { BUNDLED_DICT, DEFAULT_MAX_CHARS, TERM_ID_RE, type DictTerm, type GuruFeedbackDict } from "./guru-feedback-detect.js";
import { GURU_FEEDBACK_ACTION, guruDictPath, readGuruDictOverride, resetGuruDictCache } from "./guru-feedback.js";

export const GURU_DICT_CONTRACT = "guru-feedback-dict@1";
export const GURU_DICT_UPDATED_ACTION = "guru.dict.updated";
/** số ngày đếm lượt trúng của mỗi term */
export const DICT_HIT_DAYS = 30;
/**
 * Giới hạn của bản sửa — nằm TRONG giới hạn bộ đọc (sanitizeDict: chuỗi ≤ 60 ký tự, ≤ 80 chuỗi / danh sách) để bộ đọc không bao giờ phải cắt bớt.
 *   str_max 40 ký tự / cụm · list_max 80 cụm / danh sách của một term · kind_max 300 cụm (phrases + accented + emoji) / loại · terms_max 100 term.
 */
export const DICT_LIMITS = { str_max: 40, list_max: 80, kind_max: 300, terms_max: 100, negations_max: 80, body_max_chars: 200_000 } as const;
const LISTS = ["phrases", "accented", "emoji", "except"] as const;
type ListKey = (typeof LISTS)[number];

export type DictSource = "builtin" | "data_dir";
export type DictError = { ok: false; code: string; error: string; at?: string };
export type DictValid = { ok: true; dict: GuruFeedbackDict };

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const REGEX_META_RE = /[\\^$*+?()[\]{}|<>]/;

/** THUẦN — một cụm: NFC, gộp khoảng trắng; lỗi ⇒ mã (không ném) */
export function cleanDictString(v: unknown): { ok: true; value: string } | { ok: false; code: string } {
  if (typeof v !== "string") return { ok: false, code: "not_string" };
  if (CONTROL_RE.test(v)) return { ok: false, code: "control_char" };
  const s = v.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!s) return { ok: false, code: "empty" };
  if ([...s].length > DICT_LIMITS.str_max) return { ok: false, code: "too_long" };
  if (REGEX_META_RE.test(s)) return { ok: false, code: "regex_char" };
  return { ok: true, value: s };
}

const ERR_TEXT: Record<string, string> = {
  not_object: "Từ điển phải là một object JSON.",
  bad_contract: `contract phải là ${GURU_DICT_CONTRACT}.`,
  no_terms: "Cần ít nhất một term.",
  too_many_terms: `Tối đa ${DICT_LIMITS.terms_max} term.`,
  bad_term: "Term phải là object.",
  bad_id: "id term chỉ gồm chữ thường a-z, số, gạch dưới (2–40 ký tự), bắt đầu bằng chữ; không dùng tiền tố rft_.",
  dup_id: "id term bị trùng.",
  bad_kind: "kind phải là praise hoặc complaint.",
  bad_list: "phrases / accented / emoji / except phải là mảng chuỗi.",
  list_too_long: `Tối đa ${DICT_LIMITS.list_max} cụm trong một danh sách.`,
  kind_too_big: `Tối đa ${DICT_LIMITS.kind_max} cụm cho mỗi loại (khen / chê).`,
  empty_term: "Term không còn cụm nào (phrases / accented / emoji) — xoá term đó.",
  bad_short_only: "short_only phải là true / false.",
  bad_max_chars: "max_chars phải là số nguyên 10–500.",
  bad_negations: `negations phải là mảng ≤ ${DICT_LIMITS.negations_max} chuỗi.`,
  not_string: "Cụm phải là chuỗi.",
  control_char: "Cụm có ký tự điều khiển / xuống dòng.",
  empty: "Cụm rỗng.",
  too_long: `Cụm dài quá ${DICT_LIMITS.str_max} ký tự.`,
  regex_char: "Cụm là chữ literal — không dùng ký tự \\ ^ $ * + ? ( ) [ ] { } | < >.",
  too_big: "Từ điển quá lớn.",
};
const fail = (code: string, at?: string): DictError => ({ ok: false, code, error: ERR_TEXT[code] ?? code, ...(at ? { at } : {}) });

function cleanList(v: unknown, at: string, max: number): { ok: true; list: string[] } | DictError {
  if (v === undefined || v === null) return { ok: true, list: [] };
  if (!Array.isArray(v)) return fail("bad_list", at);
  if (v.length > max) return fail("list_too_long", at);
  const seen = new Set<string>();
  const list: string[] = [];
  for (let k = 0; k < v.length; k++) {
    const c = cleanDictString(v[k]);
    if (!c.ok) return fail(c.code, `${at}[${k}]`);
    const key = c.value.toLowerCase();
    if (seen.has(key)) continue; // trùng ⇒ giữ một
    seen.add(key);
    list.push(c.value);
  }
  return { ok: true, list };
}

/**
 * THUẦN — kiểm CHẶT một từ điển gửi lên (cùng hình dạng bộ đọc chấp nhận: {contract?, max_chars?, negations?, terms:[{id, kind, phrases?, accented?, emoji?,
 * short_only?, except?}]}). Sai ⇒ từ chối kèm mã + vị trí; đúng ⇒ bản đã làm sạch (NFC, gộp khoảng trắng, bỏ cụm trùng). Thiếu negations / max_chars ⇒ của bản đóng gói.
 */
export function validateGuruDict(raw: unknown): DictValid | DictError {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return fail("not_object");
  try {
    if (JSON.stringify(o).length > DICT_LIMITS.body_max_chars) return fail("too_big");
  } catch {
    return fail("not_object");
  }
  if (o.contract !== undefined && o.contract !== GURU_DICT_CONTRACT) return fail("bad_contract");
  if (!Array.isArray(o.terms) || o.terms.length === 0) return fail("no_terms");
  if (o.terms.length > DICT_LIMITS.terms_max) return fail("too_many_terms");
  const ids = new Set<string>();
  const perKind = { praise: 0, complaint: 0 };
  const terms: DictTerm[] = [];
  for (let k = 0; k < o.terms.length; k++) {
    const at = `terms[${k}]`;
    const t = o.terms[k] && typeof o.terms[k] === "object" && !Array.isArray(o.terms[k]) ? (o.terms[k] as Record<string, unknown>) : null;
    if (!t) return fail("bad_term", at);
    if (typeof t.id !== "string" || !TERM_ID_RE.test(t.id) || t.id.startsWith("rft_")) return fail("bad_id", `${at}.id`);
    if (ids.has(t.id)) return fail("dup_id", `${at}.id`);
    ids.add(t.id);
    if (t.kind !== "praise" && t.kind !== "complaint") return fail("bad_kind", `${at}.kind`);
    if (t.short_only !== undefined && typeof t.short_only !== "boolean") return fail("bad_short_only", `${at}.short_only`);
    const lists = {} as Record<ListKey, string[]>;
    for (const l of LISTS) {
      const r = cleanList(t[l], `${at}.${l}`, DICT_LIMITS.list_max);
      if (!r.ok) return r;
      lists[l] = r.list;
    }
    const n = lists.phrases.length + lists.accented.length + lists.emoji.length;
    if (n === 0) return fail("empty_term", at);
    perKind[t.kind] += n;
    if (perKind[t.kind] > DICT_LIMITS.kind_max) return fail("kind_too_big", at);
    const term: DictTerm = { id: t.id, kind: t.kind };
    for (const l of LISTS) if (lists[l].length) term[l] = lists[l];
    if (t.short_only === true) term.short_only = true;
    terms.push(term);
  }
  let maxChars = BUNDLED_DICT.max_chars ?? DEFAULT_MAX_CHARS;
  if (o.max_chars !== undefined) {
    const m = Number(o.max_chars);
    if (typeof o.max_chars !== "number" || !Number.isInteger(m) || m < 10 || m > 500) return fail("bad_max_chars");
    maxChars = m;
  }
  let negations = [...(BUNDLED_DICT.negations ?? [])];
  if (o.negations !== undefined) {
    const r = cleanList(o.negations, "negations", DICT_LIMITS.negations_max);
    if (!r.ok) return { ...r, code: r.code === "list_too_long" || r.code === "bad_list" ? "bad_negations" : r.code, error: r.code === "list_too_long" || r.code === "bad_list" ? ERR_TEXT.bad_negations! : r.error };
    negations = r.list;
  }
  return { ok: true, dict: { contract: GURU_DICT_CONTRACT, max_chars: maxChars, negations, terms } };
}

/** THUẦN — tập "mục" của một từ điển để đếm thêm / bớt (chỉ để đếm, không ghi ra ngoài) */
function entriesOf(d: GuruFeedbackDict): Set<string> {
  const s = new Set<string>();
  for (const t of d.terms) {
    s.add(`${t.id}|kind|${t.kind}`);
    if (t.short_only) s.add(`${t.id}|short_only`);
    for (const l of LISTS) for (const v of t[l] ?? []) s.add(`${t.id}|${l}|${v.normalize("NFC").toLowerCase()}`);
  }
  for (const n of d.negations ?? []) s.add(`neg|${n.normalize("NFC").toLowerCase()}`);
  s.add(`max_chars|${d.max_chars ?? DEFAULT_MAX_CHARS}`);
  return s;
}

/** THUẦN — số mục thêm / bớt giữa hai từ điển (detail của audit guru.dict.updated) */
export function dictDiff(before: GuruFeedbackDict, after: GuruFeedbackDict): { added: number; removed: number } {
  const a = entriesOf(before);
  const b = entriesOf(after);
  let added = 0;
  let removed = 0;
  for (const x of b) if (!a.has(x)) added++;
  for (const x of a) if (!b.has(x)) removed++;
  return { added, removed };
}

/** ghi NGUYÊN TỬ: tệp tạm cùng thư mục ⇒ rename đè (đọc giữa chừng không bao giờ thấy nửa tệp) */
export function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { encoding: "utf8" });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* giữ lỗi gốc */
    }
    throw err;
  }
}

export type DictView = {
  contract: typeof GURU_DICT_CONTRACT;
  source: DictSource;
  /** có tệp bản sửa nhưng hỏng ⇒ đang dùng bản đóng gói */
  override_invalid: boolean;
  updated_at: string | null;
  dict: { max_chars: number; negations: string[]; terms: DictTerm[] };
  /** term ⇒ số lần trúng (audit guru.feedback) trong `hits_days` ngày */
  hits: Record<string, number>;
  hits_days: number;
  limits: typeof DICT_LIMITS;
};

/** số lần mỗi term trúng trong N ngày (toàn cell — từ điển là của cell) */
export async function dictTermHits(days = DICT_HIT_DAYS, nowMs = Date.now()): Promise<Record<string, number>> {
  const rows = await getDb().all<{ detail: string }>("SELECT detail FROM audit_log WHERE action = ? AND created_at >= ? ORDER BY id DESC LIMIT 100000", [GURU_FEEDBACK_ACTION, new Date(nowMs - days * 86_400_000).toISOString()]);
  const out: Record<string, number> = {};
  for (const r of rows) {
    try {
      const t = (JSON.parse(r.detail) as { term?: unknown }).term;
      if (typeof t === "string" && /^[a-z][a-z0-9_]{1,39}$/.test(t)) out[t] = (out[t] ?? 0) + 1;
    } catch {
      /* dòng hỏng: bỏ */
    }
  }
  return out;
}

/** từ điển đang dùng (đọc thẳng đĩa, không qua cache 5 phút) + nguồn */
export function effectiveGuruDict(dir: string = dataDir): { source: DictSource; override_invalid: boolean; updated_at: string | null; dict: GuruFeedbackDict } {
  const o = readGuruDictOverride(dir);
  if (o.dict) {
    let updated: string | null = null;
    try {
      const raw = JSON.parse(fs.readFileSync(guruDictPath(dir), "utf8")) as { updated_at?: unknown };
      updated = typeof raw.updated_at === "string" ? raw.updated_at : fs.statSync(guruDictPath(dir)).mtime.toISOString();
    } catch {
      updated = null;
    }
    return { source: "data_dir", override_invalid: false, updated_at: updated, dict: o.dict };
  }
  return { source: "builtin", override_invalid: o.present, updated_at: null, dict: BUNDLED_DICT };
}

const viewDict = (d: GuruFeedbackDict): DictView["dict"] => ({
  max_chars: d.max_chars ?? DEFAULT_MAX_CHARS,
  negations: [...(d.negations ?? [])],
  // bỏ trường rỗng / false cho gọn (sanitizeDict của bộ đọc điền `undefined` cho danh sách thiếu)
  terms: d.terms.map((t) => {
    const x: DictTerm = { id: t.id, kind: t.kind };
    for (const l of LISTS) if (t[l]?.length) x[l] = [...t[l]!];
    if (t.short_only) x.short_only = true;
    return x;
  }),
});

/** GET /api/ops/guru-feedback/dict */
export async function guruDictView(nowMs = Date.now(), dir: string = dataDir): Promise<DictView> {
  const e = effectiveGuruDict(dir);
  return { contract: GURU_DICT_CONTRACT, source: e.source, override_invalid: e.override_invalid, updated_at: e.updated_at, dict: viewDict(e.dict), hits: await dictTermHits(DICT_HIT_DAYS, nowMs), hits_days: DICT_HIT_DAYS, limits: DICT_LIMITS };
}

const cleanBy = (by: string): string => String(by || "cell_admin").replace(/[^A-Za-z0-9_.:@-]/g, "").slice(0, 40) || "cell_admin";

/** PUT: kiểm ⇒ ghi nguyên tử ⇒ xoá cache bộ đọc ⇒ audit guru.dict.updated {v, by, added, removed} */
export async function saveGuruDict(raw: unknown, by: string, dir: string = dataDir): Promise<(DictValid & { added: number; removed: number }) | DictError> {
  const v = validateGuruDict(raw);
  if (!v.ok) return v;
  const before = effectiveGuruDict(dir).dict;
  const now = new Date().toISOString();
  const file = { contract: GURU_DICT_CONTRACT, notes: "Bản sửa từ màn ⑩ Khen & chê của dashboard cell (PHASE-0.144 S144-CELL4). Xoá tệp này (hoặc bấm “Về mặc định”) ⇒ dùng lại từ điển đóng gói.", updated_at: now, ...viewDict(v.dict) };
  writeFileAtomic(guruDictPath(dir), `${JSON.stringify(file, null, 2)}\n`);
  resetGuruDictCache();
  const d = dictDiff(before, v.dict);
  const who = cleanBy(by);
  await audit({ tenantId: 0, actor: who, action: GURU_DICT_UPDATED_ACTION, detail: { v: 1, by: who, added: d.added, removed: d.removed } });
  return { ...v, ...d };
}

/** DELETE: xoá bản sửa ⇒ bản đóng gói; không có bản sửa ⇒ không ghi audit */
export async function resetGuruDict(by: string, dir: string = dataDir): Promise<{ ok: true; removed_override: boolean; added: number; removed: number }> {
  const file = guruDictPath(dir);
  if (!fs.existsSync(file)) {
    resetGuruDictCache();
    return { ok: true, removed_override: false, added: 0, removed: 0 };
  }
  const before = effectiveGuruDict(dir).dict;
  fs.rmSync(file, { force: true });
  resetGuruDictCache();
  const d = dictDiff(before, BUNDLED_DICT);
  const who = cleanBy(by);
  await audit({ tenantId: 0, actor: who, action: GURU_DICT_UPDATED_ACTION, detail: { v: 1, by: who, added: d.added, removed: d.removed, reset: true } });
  return { ok: true, removed_override: true, ...d };
}
