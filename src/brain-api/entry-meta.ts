/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 / S133-Mb — new file: entry-meta@1 on the cell side, PURE (doc 81 §2, R-ENTRY-META).
// The site's journal.meta.set is STRICT (unknown top-level key / too many items ⇒ 400 entry_meta_invalid), so the cell sends only known keys, already clipped.
// Model output is untrusted data: parsed defensively (no eval, one bounded JSON slice), every field type-checked, every list capped.
// [2026-10-25 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B11 (D140-5) — entry-meta@1.1: + optional doc · read · points (doc-meta.ts). clipEntryMeta stays the 1.0 clip;
// the 1.1 keys are added by withMeta11() and dropped again by meta10() when the site still answers 1.0 (unknown_field ⇒ resend the 1.0 part).
import type { DocMeta, ReadMeta } from "./doc-meta.js";

export const ENTRY_META_LIMITS = { title: 80, about: 600, caption: 500, ocr: 4000, keywords: 20, keyword: 40, topics: 5, entities: 30, entityText: 120, people: 10, name: 80, amounts: 10, label: 40 } as const;
const ENTITY_TYPES = new Set(["person", "org", "place", "date", "amount", "product", "topic", "other"]);
/** what the cell may send (site-owned: file, source, rev, locked, contract) */
export type EntryMeta = {
  /** [2026-10-28 01:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — the name the assistant chose for a photo (site entry-meta@1 already holds `title`, ≤ 200; a person's rename locks it) */
  title?: string;
  about?: string;
  caption?: string;
  ocr?: { text: string; chars: number; truncated: boolean; lang: string; pages: number };
  keywords?: string[];
  topics?: string[];
  entities?: { type: string; text: string; value?: string }[];
  people?: { name: string; role: string }[];
  amounts?: { value: number; currency: string; label: string }[];
  by?: { actor: "cell"; model: string; at: string; op: string; confidence?: number };
  status?: "done" | "pending" | "failed" | "skipped";
  error?: { code: string; message: string; hint: string };
  /** entry-meta@1.1 (PHASE-0.140) */
  doc?: DocMeta;
  read?: ReadMeta;
  points?: string[];
  /** [2026-10-27 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.143 S143-B4 (entry-meta@1.1 additive): ≤ 5 questions the file can answer = the welcome card's chips */
  questions?: string[];
};

/** the 1.0 meta + the 1.1 keys that are present. Pure. */
export function withMeta11(meta: EntryMeta, x: { doc?: DocMeta | null; read?: ReadMeta | null; points?: readonly string[]; questions?: readonly string[] }): EntryMeta {
  return { ...meta, ...(x.doc ? { doc: x.doc } : {}), ...(x.read ? { read: x.read } : {}), ...(x.points?.length ? { points: [...x.points] } : {}), ...(x.questions?.length ? { questions: [...x.questions] } : {}) };
}
/** the same meta without the 1.1 keys (a site still on entry-meta@1.0). Pure. */
export function meta10(meta: EntryMeta): EntryMeta {
  const { doc: _d, read: _r, points: _p, questions: _q, ...rest } = meta;
  return rest;
}
/**
 * true when a site refusal is "this door does not know the 1.1 keys". By the MESSAGE only (unknown_field:doc|read|points): on production the code arrives as `query_invalid`
 * (brain-api maps it), not `entry_meta_invalid` — the first deploy (2026-10-25 10:50 PM) failed every read against the 1.0 site because the code was compared. Pure.
 */
export const isUnknown11 = (_code: unknown, message: unknown): boolean => /unknown_field:(doc|read|points|questions)/.test(String(message ?? ""));

/** lower case, no diacritics, đ ⇒ d, single spaces (the same fold as the site's find_text). Pure. */
export function fold(s: string): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const clean = (v: unknown, max: number): string => (typeof v === "string" || typeof v === "number" ? String(v) : "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);

/**
 * [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B8 (doc 20 §2, same algorithm as the site normalize) — NFC ⇒ trim ⇒ one space ⇒ compare on fold(casefold): "Hợp đồng",
 * "hợp  đồng" (NFD from a Mac / iOS paste) and "hop dong" are ONE keyword; the FIRST nicely spelled form is kept — a form WITH diacritics replaces an earlier plain one in place
 * ("hop dong", "Hợp đồng" ⇒ ["Hợp đồng"]). Exported for tests. Pure.
 */
export function strList(v: unknown, maxItems: number, maxLen: number): string[] {
  const out: string[] = [];
  const at = new Map<string, number>();
  const plain = (s: string): boolean => fold(s) === s.toLowerCase().replace(/\s+/g, " ").trim();
  for (const x of Array.isArray(v) ? v : []) {
    const t = clean(typeof x === "string" ? x.normalize("NFC").replace(/\s+/g, " ") : x, maxLen);
    const k = fold(t);
    if (!t || !k) continue;
    const i = at.get(k);
    if (i !== undefined) {
      if (plain(out[i]!) && !plain(t)) out[i] = t;
      continue;
    }
    if (out.length >= maxItems) continue; // full: a later diacritic form may still replace a plain one above
    at.set(k, out.length);
    out.push(t);
  }
  return out;
}

/**
 * [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B8 (doc 10 B-12) — on a person's "Đọc lại" a done pass with no keyword sends `keywords: []` EXPLICITLY: the site merge
 * (BizCity_Journal_Entry_Meta::merge) replaces the whole array and keeps a field the owner locked, so the old automatic keywords no longer survive a re-read. Otherwise unchanged. Pure.
 */
export function withRereadKeywords(meta: EntryMeta, reread: boolean): EntryMeta {
  return reread && meta.status === "done" && meta.keywords === undefined ? { ...meta, keywords: [] } : meta;
}

/** Any object (model JSON, vision body) ⇒ entry-meta@1 with known keys only, every limit applied. Absent / empty parts are left out. Pure. */
export function clipEntryMeta(raw: Record<string, unknown>): EntryMeta {
  const L = ENTRY_META_LIMITS;
  const out: EntryMeta = {};
  const title = clean(raw.title, L.title); // PHASE-0.145 (28/10: "em đặt tên ảnh")
  if (title) out.title = title;
  const about = clean(raw.about, L.about);
  if (about) out.about = about;
  const caption = clean(raw.caption, L.caption);
  if (caption) out.caption = caption;
  const o = raw.ocr && typeof raw.ocr === "object" && !Array.isArray(raw.ocr) ? (raw.ocr as Record<string, unknown>) : null;
  const full = o ? (typeof o.text === "string" ? o.text : "").replace(/\r/g, "").trim() : "";
  if (full) {
    const lang = clean(o?.lang, 8).toLowerCase().replace(/[^a-z-]/g, "");
    const pages = Number(o?.pages);
    out.ocr = { text: full.slice(0, L.ocr), chars: full.length, truncated: full.length > L.ocr || o?.truncated === true, lang, pages: Number.isInteger(pages) && pages > 0 ? Math.min(pages, 9999) : 1 };
  }
  const kw = strList(raw.keywords, L.keywords, L.keyword);
  if (kw.length) out.keywords = kw;
  const tp = strList(raw.topics, L.topics, L.keyword);
  if (tp.length) out.topics = tp;
  const ents: NonNullable<EntryMeta["entities"]> = [];
  for (const e of Array.isArray(raw.entities) ? raw.entities : []) {
    if (ents.length >= L.entities) break;
    const obj = e && typeof e === "object" && !Array.isArray(e) ? (e as Record<string, unknown>) : ({ text: e } as Record<string, unknown>);
    const text = clean(obj.text ?? obj.name, L.entityText);
    if (!text) continue;
    const type = typeof obj.type === "string" && ENTITY_TYPES.has(obj.type) ? obj.type : "other";
    const value = clean(obj.value, 60);
    ents.push({ type, text, ...(value ? { value } : {}) });
  }
  if (ents.length) out.entities = ents;
  const people: NonNullable<EntryMeta["people"]> = [];
  for (const p of Array.isArray(raw.people) ? raw.people : []) {
    if (people.length >= L.people) break;
    const obj = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : ({ name: p } as Record<string, unknown>);
    const name = clean(obj.name, L.name);
    // R-CID-11: a name only — never a phone / uid, never a contact_ref from model words
    if (!name || /\d{6,}/.test(name)) continue;
    const role = clean(obj.role, 20).toLowerCase().replace(/[^a-z_]/g, "") || "mentioned";
    people.push({ name, role });
  }
  if (people.length) out.people = people;
  const amounts: NonNullable<EntryMeta["amounts"]> = [];
  for (const a of Array.isArray(raw.amounts) ? raw.amounts : []) {
    if (amounts.length >= L.amounts) break;
    if (!a || typeof a !== "object") continue;
    const obj = a as Record<string, unknown>;
    const n = typeof obj.value === "number" ? obj.value : Number(String(obj.value ?? "").replace(/[.,\s](?=\d{3}\b)/g, ""));
    if (!Number.isFinite(n) || Math.abs(n) > 1e15) continue;
    const currency = clean(obj.currency, 3).toUpperCase().replace(/[^A-Z]/g, "") || "VND";
    amounts.push({ value: Math.round(n), currency, label: clean(obj.label, L.label) });
  }
  if (amounts.length) out.amounts = amounts;
  return out;
}

/** The first JSON object of a model answer (fences stripped, one `{…}` slice); null ⇒ not JSON. Pure. */
export function parseModelJson(text: string): Record<string, unknown> | null {
  const s = String(text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const tryParse = (x: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(x) as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(s);
  if (direct) return direct;
  const a = s.indexOf("{");
  const z = s.lastIndexOf("}");
  return a >= 0 && z > a && z - a < 200_000 ? tryParse(s.slice(a, z + 1)) : null;
}

const CONFIDENCE: Record<string, number> = { high: 0.9, medium: 0.7, low: 0.4 };
export const confidenceOf = (v: unknown): number | undefined => (typeof v === "number" && v >= 0 && v <= 1 ? v : typeof v === "string" ? CONFIDENCE[v] : undefined);

/** `by` of one automatic pass. Pure. */
export function byOf(model: string, op: string, at: Date, confidence?: number): NonNullable<EntryMeta["by"]> {
  return { actor: "cell", model: model.replace(/[^A-Za-z0-9_.:/-]/g, "").slice(0, 80), at: at.toISOString(), op, ...(confidence !== undefined ? { confidence } : {}) };
}

/** a failed / skipped pass: the four-field error (help_code is added by the site). Pure. */
export function errorMeta(status: "failed" | "skipped", code: string, message: string, hint: string, by: NonNullable<EntryMeta["by"]>): EntryMeta {
  return { status, error: { code: code.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40) || "entry_meta_failed", message: message.slice(0, 200), hint: hint.slice(0, 200) }, by };
}

/** The visible text of a vision answer (the gateway body: `ocr_text[]`, or our own `ocr.text`) as ONE block, reading order kept. Pure. */
export function ocrTextOf(model: Record<string, unknown>, gatewayBody: Record<string, unknown>): string {
  const own = model.ocr && typeof model.ocr === "object" ? (model.ocr as Record<string, unknown>).text : undefined;
  if (typeof own === "string" && own.trim() && !/^\[NO_TEXT_DETECTED\]$/.test(own.trim())) return own.trim();
  const lines = Array.isArray(gatewayBody.ocr_text) ? gatewayBody.ocr_text.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  return lines.join("\n").trim();
}

export const QUESTIONS_MAX = 5;
export const QUESTION_MAX_CHARS = 200;
/** model `questions` ⇒ ≤ 5 one-line questions ≤ 200 chars, bullets stripped, no duplicates, each ending in "?" (PHASE-0.143 S143-B4: the welcome card's chips). Pure. */
export function clipQuestions(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/\r?\n/) : [];
  const out: string[] = [];
  for (const x of list) {
    if (out.length >= QUESTIONS_MAX) break;
    let q = clean(x, 600).replace(/^(?:[-•*·]+|\d{1,2}[.)])\s*/, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    if (q.length < 6) continue;
    if (q.length > QUESTION_MAX_CHARS) q = q.slice(0, QUESTION_MAX_CHARS - 1).trimEnd();
    if (!q.endsWith("?")) q = `${q.replace(/[.!…]+$/, "")}?`;
    if (out.some((o) => o.toLowerCase() === q.toLowerCase())) continue;
    out.push(q);
  }
  return out;
}

// [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — the summary points of a document (one model call serves the card AND the chat summary).
// NOT an entry-meta@1 key: they never reach journal.meta.set (strict door); only EntryMetaResult carries them to a caller.
export const POINTS_MAX = 5;
export const POINTS_MAX_CHARS = 600;
/** model `points` (array, or one string with lines) ⇒ ≤ 5 clean lines, ≤ 600 chars in total (the last one cut with "…"), bullets stripped, no duplicates. Pure. */
export function clipPoints(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/\r?\n/) : [];
  const out: string[] = [];
  let used = 0;
  for (const x of list) {
    if (out.length >= POINTS_MAX) break;
    let p = clean(x, 1000).replace(/^(?:[-•*·]+|\d{1,2}[.)])\s*/, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    if (!p || out.some((o) => o.toLowerCase() === p.toLowerCase())) continue;
    const room = POINTS_MAX_CHARS - used;
    if (p.length > room) {
      if (room < 20) break;
      p = `${p.slice(0, room - 1).trimEnd()}…`;
    }
    out.push(p);
    used += p.length;
  }
  return out;
}

/**
 * [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — a JSON answer cut by the output cap ("{"about": "…", "points": ["a", "b…") ⇒ the string `about`
 * and the complete strings of `points` (bounded, non-backtracking patterns); null when the text does not start like a JSON object. Pure.
 */
export function salvageModelJson(text: string): Record<string, unknown> | null {
  const s = String(text ?? "").slice(0, 20_000).replace(/^\s*```(?:json)?\s*/i, "");
  if (!s.startsWith("{")) return null;
  const str = (lit: string): string => {
    try {
      return JSON.parse(`"${lit}"`) as string;
    } catch {
      return "";
    }
  };
  const out: Record<string, unknown> = {};
  const about = /"about"\s*:\s*"((?:[^"\\]|\\.){0,2000})"/.exec(s);
  if (about) out.about = str(about[1]!);
  const pts = /"points"\s*:\s*\[([^\]]{0,4000})/.exec(s);
  if (pts) out.points = [...pts[1]!.matchAll(/"((?:[^"\\]|\\.){0,600})"/g)].map((m) => str(m[1]!)).filter(Boolean);
  return out;
}
