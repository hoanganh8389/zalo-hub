/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-20 (doc 30 §7, chủ "ok, em làm đi") — need@1: "lượt này cần TÌM gì", read by CODE while the Turn Context
// is built (before the intent layer, which runs ~1400 lines later in agent-loop). One object instead of four parallel readers (intent groups · scopeIntent ·
// query-expand · keywordsOf). PURE: no model, no DB, no env, `now` injected. Empty / deixis ⇒ the Turn Context never searches (doc 30 §6 L1/L2).
import { expandFindQuery, personOf } from "../../brain-api/query-expand.js";
import { fold } from "../../brain-api/entry-meta.js";
import { nfc, STATUS_RE, REVIVE_RE } from "./route.js";

export const NEED_CONTRACT = "need@1";

export type NeedTime = { from: string; to: string; said: string };
export type Need = {
  contract: typeof NEED_CONTRACT;
  /** phrases for journal.find v2 `terms` (synonyms expanded, as written in the group) */
  terms: string[];
  match: "all" | "any";
  person?: string;
  /** journal kinds (photo · document · debt …) */
  kinds: string[];
  time?: NeedTime;
  /** TL- / JB- codes written in the message (those are T1 refs: never searched) */
  codes: string[];
  /** "bản đó / file này / vừa gửi / ở trên" — the person points at what is already on screen */
  deixis: boolean;
  /** search worth one journal.find: something to look for, nothing pointed at, no code */
  search: boolean;
};

const W = (body: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, "iu");
/** pointing at what is on screen — a search would only add noise (doc 30 §6 L1) */
export const DEIXIS_RE = W(
  "(?:bản|file|tệp|tài liệu|hợp đồng|ảnh|cái|văn bản) (?:đó|này|kia|ấy|trên|vừa (?:gửi|rồi|nãy)|lúc nãy|em vừa (?:gửi|làm|soạn))|vừa gửi|ở trên|phía trên|cái vừa rồi",
);
/** a sentence that looks for / works on something stored (not chit-chat) */
const LOOKUP_RE = W(
  "tìm|kiếm|tra|đâu|lấy|xem lại|gửi lại|mở lại|còn (?:nợ|bao nhiêu)|bao nhiêu|mẫu|hồ sơ|tài liệu|văn bản|biên bản|file|tệp|ảnh|hình|hợp đồng|báo giá|bảng giá|hoá đơn|hóa đơn|biên lai|công nợ|sổ|soạn|làm|lập|viết|tạo|dựa (?:trên|theo)|theo mẫu",
);
/** command / filler words a search does not need (they would become terms of their own) */
const DROP = new Set(
  ["soạn", "làm", "lập", "viết", "tạo", "dựng", "chuẩn", "bị", "gửi", "lại", "giúp", "giùm", "dùm", "hộ", "cho", "anh", "chị", "em", "mình", "tôi", "boss", "sếp", "nhé", "nha", "với", "đi", "cái", "chiếc", "một", "bản", "ơi", "ạ", "dựa", "theo", "trên", "mới", "luôn", "ngay", "nhanh", "thử", "còn", "bao", "nhiêu", "mấy", "đâu"]
    .map((w) => w.normalize("NFC")),
);
const DEBT_RE = W("(?:còn |khoản |công )?nợ|ghi nợ|chưa trả");
const LEDGER_RE = W("sổ thu chi|thu chi|sổ quỹ|chi tiêu");
const CODE_RE = /\b(?:TL|JB)-\d{1,12}\b/gi;

const pad = (n: number): string => String(n).padStart(2, "0");
const ymd = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
/** calendar arithmetic on the LOCAL date (tz offset in minutes, e.g. 420 for Asia/Ho_Chi_Minh) — pure */
function localDay(now: Date, tzOffsetMin: number): Date {
  const t = new Date(now.getTime() + tzOffsetMin * 60_000);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
}
const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86_400_000);

/** the time words of a lookup ⇒ a [from, to] date range (local calendar). Pure. */
export function timeOf(text: string, now: Date, tzOffsetMin = 420): NeedTime | undefined {
  const t = nfc(text).toLowerCase();
  const day = localDay(now, tzOffsetMin);
  const r = (from: Date, to: Date, said: string): NeedTime => ({ from: ymd(from), to: ymd(to), said });
  const dow = (day.getUTCDay() + 6) % 7; // Monday = 0
  const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth();
  if (W("hôm qua").test(t)) return r(addDays(day, -1), addDays(day, -1), "hôm qua");
  if (W("hôm kia").test(t)) return r(addDays(day, -2), addDays(day, -2), "hôm kia");
  if (W("hôm nay|sáng nay|chiều nay|tối nay").test(t)) return r(day, day, "hôm nay");
  if (W("tuần trước|tuần rồi").test(t)) return r(addDays(day, -dow - 7), addDays(day, -dow - 1), "tuần trước");
  if (W("tuần này").test(t)) return r(addDays(day, -dow), day, "tuần này");
  if (W("tháng trước|tháng rồi").test(t)) return r(monthStart(y, m - 1), addDays(monthStart(y, m), -1), "tháng trước");
  if (W("tháng này").test(t)) return r(monthStart(y, m), day, "tháng này");
  if (W("năm ngoái|năm trước|năm rồi").test(t)) return r(new Date(Date.UTC(y - 1, 0, 1)), new Date(Date.UTC(y - 1, 11, 31)), "năm ngoái");
  if (W("năm nay").test(t)) return r(new Date(Date.UTC(y, 0, 1)), day, "năm nay");
  const mm = /(?<![\p{L}\p{N}])tháng\s+(\d{1,2})(?:\s*(?:\/|năm)\s*(\d{4}))?(?![\p{L}\p{N}])/iu.exec(t);
  if (mm) {
    const mon = Number(mm[1]);
    if (mon >= 1 && mon <= 12) {
      const yy = mm[2] ? Number(mm[2]) : mon - 1 > m ? y - 1 : y; // "tháng 11" said in October ⇒ last year's November
      return r(monthStart(yy, mon - 1), addDays(monthStart(yy, mon), -1), `tháng ${mon}${mm[2] ? `/${yy}` : ""}`);
    }
  }
  return undefined;
}

/** the time / command words left out of the terms (they are the `time` field, or nothing to match) */
function stripForTerms(text: string): string {
  let t = nfc(text);
  t = t.replace(CODE_RE, " ");
  t = t.replace(W("hôm qua|hôm kia|hôm nay|sáng nay|chiều nay|tối nay|tuần trước|tuần rồi|tuần này|tháng trước|tháng rồi|tháng này|năm ngoái|năm trước|năm rồi|năm nay|tháng\\s+\\d{1,2}(?:\\s*(?:/|năm)\\s*\\d{4})?"), " ");
  return t
    .split(/\s+/)
    .filter((w) => w && !DROP.has(w.toLowerCase().normalize("NFC")))
    .join(" ");
}

/** One message ⇒ need@1. Pure. */
export function needOf(text: string, now: Date, tzOffsetMin = 420): Need {
  const raw = nfc(String(text ?? "")).slice(0, 300);
  const codes = [...new Set((raw.match(CODE_RE) ?? []).map((c) => c.toUpperCase()))];
  const deixis = DEIXIS_RE.test(raw);
  const time = timeOf(raw, now, tzOffsetMin);
  // the person is read on the RAW text ("chị Lan": the honorific marks the name), then taken out of what the terms are made from
  const person = personOf(raw) || undefined;
  // [2026-10-25 03:58 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-30 — need@1 only SCOPES a Turn Context lookup; it never ROUTES a question to a tool. A keyword "listing"
  // detector was tried here (ca web 15:21) and removed on the owner's order: routing "có gì / đã lưu gì / tháng này / mới nhất" to journal_find is the fast router + tool rules.
  const base = stripForTerms(raw);
  const ex = expandFindQuery(person ? base.split(/\s+/).filter((w) => !person.split(/\s+/).includes(w)).join(" ") : base);
  // a single folded word under 3 letters ("ok", "dạ") is never a term
  const terms = ex.terms.filter((x) => fold(x).replace(/\s+/g, "").length >= 3);
  const kinds = [...(ex.kinds ?? [])];
  // "còn nợ bao nhiêu": a debt question even without the words "công nợ" (query-expand keeps "nợ" from triggering alone — "no" is ASCII "no")
  if (DEBT_RE.test(raw)) for (const k of ["fin.debt", "fin.cash"]) if (!kinds.includes(k)) kinds.push(k);
  // [2026-10-25 12:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 T-8 (scope-eval ca ledger-month) — "sổ thu chi" left only the term "thu" (which also hits "Thủ Đức"):
  // a cash-book question carries its kind and the whole phrase instead
  if (LEDGER_RE.test(raw)) {
    if (!kinds.includes("fin.cash")) kinds.push("fin.cash");
    const i = terms.findIndex((x) => fold(x).trim() === "thu");
    if (i >= 0) terms.splice(i, 1);
    if (!terms.some((x) => fold(x).trim() === "thu chi")) terms.unshift("thu chi");
  }
  const something = terms.length > 0 || kinds.length > 0 || !!person;
  const lookup = LOOKUP_RE.test(raw) || kinds.length > 0 || ex.expanded;
  const search = something && lookup && !deixis && codes.length === 0 && !STATUS_RE.test(raw) && !REVIVE_RE.test(raw);
  return { contract: NEED_CONTRACT, terms, match: ex.match, ...(person ? { person } : {}), kinds, ...(time ? { time } : {}), codes, deixis, search };
}

/** one T6 candidate (doc 30 §8.2): a code the lookup found for need@1, its kind, a 0..1 score and why codes (^[a-z_]+:[a-z_]+$) */
export type RetrievedRow = { ref: string; kind: "document" | "job" | "notebook" | "sheet" | "skill" | "other"; score: number; why: string[] };
export const RETRIEVED_MAX = 3;
/** a row below this is noise (one short synonym hit on a long list) */
export const RETRIEVED_MIN_SCORE = 0.34;

const kindOfLayer = (layer: string, kind: string): RetrievedRow["kind"] =>
  layer === "job" || kind === "job" ? "job" : layer === "notebook" ? "notebook" : layer === "twin_sheet" || layer === "sheet" ? "sheet" : layer === "skill" ? "skill" : layer === "document" || layer === "output" ? "document" : "other";

/**
 * Rank the rows a doc_index / journal lookup returned for need@1 (the pack has no score of its own). Score = share of the need's main terms the row's
 * title + summary hold (synonyms count once) + person 0.25 + kind 0.1 + date 0.1, capped at 1. Rows already on screen (`skip`) are left out. Pure.
 */
export function rankRetrieved(
  need: Pick<Need, "terms" | "person" | "kinds" | "time">,
  rows: readonly { ref_code?: unknown; kind?: unknown; title?: unknown; summary?: unknown; layer?: unknown; doc_date?: unknown }[],
  skip: ReadonlySet<string> = new Set(),
  max = RETRIEVED_MAX,
): RetrievedRow[] {
  const terms = need.terms.map((t) => fold(t).trim()).filter((t) => t.length >= 3);
  const main = Math.max(1, Math.min(3, terms.length));
  const person = need.person ? fold(need.person) : "";
  const out: RetrievedRow[] = [];
  for (const r of rows) {
    const ref = String(r.ref_code ?? "").toUpperCase();
    if (!/^(?:TL|JB|NB|SO|JE|CS)-\d{1,12}$/.test(ref) || skip.has(ref)) continue;
    const hay = ` ${fold(`${String(r.title ?? "")} ${String(r.summary ?? "")}`).replace(/[^a-z0-9]+/g, " ")} `;
    // [2026-10-25 12:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 T-8 (scope-eval doc-sample / minutes-company) — a many-word term was a hit only as a contiguous phrase, so
    // "mau thue nha" missed "Hợp đồng thuê nhà mẫu": the phrase counts 1, else the share of its words the row holds (more than half, words ≥ 2 letters)
    const hits = terms.reduce((sum, t) => {
      const p = t.replace(/[^a-z0-9]+/g, " ").trim();
      if (hay.includes(` ${p} `)) return sum + 1;
      const words = p.split(" ").filter((x) => x.length >= 2);
      if (words.length < 2) return sum;
      const share = words.filter((x) => hay.includes(` ${x} `)).length / words.length;
      return share > 0.5 ? sum + share : sum;
    }, 0);
    const why: string[] = [];
    let score = Math.min(1, hits / main) * 0.6;
    if (hits) why.push("retrieve:terms");
    if (person && hay.includes(` ${person} `)) (score += 0.25), why.push("retrieve:person");
    const kind = String(r.kind ?? "");
    if (need.kinds.length && need.kinds.some((k) => kind === k || kind.startsWith(k.split(".")[0]! + "."))) (score += 0.1), why.push("retrieve:kind");
    const day = String(r.doc_date ?? "").slice(0, 10);
    if (need.time && day && day >= need.time.from && day <= need.time.to) (score += 0.1), why.push("retrieve:time");
    score = Math.round(Math.min(1, score) * 100) / 100;
    if (score < RETRIEVED_MIN_SCORE) continue;
    out.push({ ref, kind: kindOfLayer(String(r.layer ?? ""), kind), score, why });
  }
  // equal score: the document before the job that made it (T-8 doc-person — "tìm lại hợp đồng" wants the contract, not "Soạn hợp đồng" JB-…)
  const order: Record<RetrievedRow["kind"], number> = { document: 0, sheet: 1, notebook: 2, skill: 3, other: 4, job: 5 };
  return out.sort((a, b) => b.score - a.score || order[a.kind] - order[b.kind] || a.ref.localeCompare(b.ref)).slice(0, max);
}

/** does a reference title match the need (so a window ref already answers it and nothing is searched)? folded, ≥ 1 term contained. Pure. */
export function needMatchesTitle(need: Pick<Need, "terms">, title: string): boolean {
  const t = ` ${fold(title).replace(/[^a-z0-9]+/g, " ")} `;
  return need.terms.some((x) => {
    const f = fold(x).replace(/[^a-z0-9]+/g, " ").trim();
    return f.length >= 3 && t.includes(` ${f} `);
  });
}
