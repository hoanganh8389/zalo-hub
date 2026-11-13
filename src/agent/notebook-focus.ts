/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P14 (doc 60 §2–3) — khoanh vùng 3–5 sổ theo luật bác sĩ: chấm điểm sổ + quyết định tìm thẳng hay hỏi. Thuần.
import { foldVi } from "../brain-core/knowledge/bm25.js";

/**
 * Doctor rule (R-BCB-9) applied to "which notebooks": score every candidate BEFORE searching (no model call), search
 * the ones at/over the number's threshold (fenced to 5, filled to 3), ask ONE question with ≤ 3 numbered options when
 * nothing is good enough, at most 2 rounds, never ask a customer. The mockup
 * `core/channel-gateway/docs/PHASE-0.99-NOTEBOOK-RESEARCH/mockups/PHASE-0.99-notebook-research-mockup.html` holds the
 * same functions in JS; fixture `contracts/fixtures/notebook-focus/1.0.0/cases.json` keeps them identical.
 */

export type FocusLayer = "L0" | "L1" | "L2";

export type FocusCandidate = {
  id: number;
  layer: FocusLayer;
  title: string;
  description?: string;
  sources?: string[];
  /** Ymd of a daily notebook */
  dayKey?: string;
  updatedAt: string;
  /** L1 only: passages of this notebook matching the question (BM25 on the cell copy) */
  hits?: number;
  /** S99-P31 notebook card from the site skeleton (absent = no skeleton yet) */
  topic?: string;
  summary?: string;
  tags?: string[];
};

export type ScoredNotebook = FocusCandidate & { n: number; c: number; r: number; ed: number; k: number; score: number };

export type FocusOption = { id: number; title: string };

export type FocusDecision =
  | { kind: "results"; rule: "F0" | "F1" | "F1/F2" | "F3" | "F3+bù" | "F4" | "F7" | "F8" | "F9"; ids: number[]; more?: number }
  | { kind: "need_choice"; rule: "F5" | "F6"; round: number; options: FocusOption[]; open: boolean };

export const FOCUS_MAX_NOTEBOOKS = 5;
export const FOCUS_MIN_NOTEBOOKS = 3;
export const FOCUS_MAX_OPTIONS = 3;
export const FOCUS_MAX_ROUNDS = 2;
export const FOCUS_DEFAULT_THRESHOLD = 60;

/** Same list as the mockup (folded). Question fillers that say nothing about WHICH notebook. */
const STOP: ReadonlySet<string> = new Set(["the", "nao", "roi", "cua", "va", "cho", "toi", "anh", "chi", "em", "la", "co", "khong", "gi", "trong", "tinh", "hinh", "ve", "nhu", "thi"]);
const L1_HINT = /\b(ghi chu|so tay|ghi nho|da ghi|da luu|nhan zalo)\b/;
const L2_HINT = /\b(tai lieu|file|bao cao|hop dong|ke hoach|quy trinh|so lieu)\b/;

const words = (s: string): Set<string> => new Set(foldVi(s).split(/[^a-z0-9]+/).filter(Boolean));

export function focusTerms(query: string): string[] {
  return [...new Set(foldVi(query).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t)))];
}

/** The number's doctor-rule threshold (consult minScore) clamped 40–90; none ⇒ 60 */
export function focusThreshold(minScore: number | undefined): number {
  return typeof minScore === "number" && Number.isFinite(minScore) ? Math.max(40, Math.min(90, Math.round(minScore))) : FOCUS_DEFAULT_THRESHOLD;
}

/**
 * doc 60 §2 — E/D = 100, else N + C + H + R + F (+ K), capped at 100; newest first on ties.
 * [2026-10-12 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P31 (doc 70 §3.3) — K = notebook card match: a term in the
 * card's topic or tags counts 1.0, in its summary 0.8. L1 (daily notebooks whose title is only a date) gets its own K (0–60,
 * tuned at code time: 0–45 left a daily notebook matching EVERY term at 50 < T, so the cell still asked); L0/L2 fold the card into N (title words ← topic/tags, description words ← summary), same cap. A
 * notebook without a card scores exactly as before (fixture notebook-focus/1.0.0 unchanged).
 */
export function scoreNotebooks(query: string, cands: readonly FocusCandidate[], ctx: { now: number; focus?: readonly number[]; dayKey?: string | null }): ScoredNotebook[] {
  const terms = focusTerms(query);
  const qf = foldVi(query);
  return cands
    .map((nb) => {
      const title = foldVi(nb.title);
      const cardHead = [nb.topic ?? "", ...(nb.tags ?? [])].join(" ");
      const cardBody = nb.summary ?? "";
      const l1 = nb.layer === "L1";
      const tw = words(l1 ? nb.title : `${nb.title} ${cardHead}`);
      const xw = words([nb.description ?? "", ...(nb.sources ?? []), l1 ? "" : cardBody].join(" "));
      const e = title.length > 3 && qf.includes(title) ? 100 : 0;
      const d = ctx.dayKey && nb.dayKey === ctx.dayKey ? 100 : 0;
      let w = 0;
      for (const t of terms) w += tw.has(t) ? 1 : xw.has(t) ? 0.8 : 0; // whole words, never substrings ("đó" ≠ "đồng")
      const ratio = terms.length ? w / terms.length : 0;
      const n = Math.round(ratio * (nb.layer === "L1" ? 45 : 75));
      let kw = 0;
      if (l1 && (cardHead || cardBody)) {
        const hw = words(cardHead);
        const bw = words(cardBody);
        for (const t of terms) kw += hw.has(t) ? 1 : bw.has(t) ? 0.8 : 0;
      }
      // 0–60: a card matching every term is as clear as an L2 name match (≥ T with recency ⇒ F3, no question); a partial one only gets offered
      const k = terms.length ? Math.round((kw / terms.length) * 60) : 0;
      const hits = nb.layer === "L1" ? Math.max(0, nb.hits ?? 0) : 0;
      const cHits = hits > 0 ? Math.min(56, 36 + 4 * hits) : 0; // one matching passage alone reaches T − 20 (= offered)
      const h = (nb.layer === "L1" && L1_HINT.test(qf)) || (nb.layer === "L2" && L2_HINT.test(qf)) ? 20 : 0;
      const age = (ctx.now - Date.parse(nb.updatedAt.length === 10 ? `${nb.updatedAt}T00:00:00Z` : nb.updatedAt)) / 86_400_000;
      const r = age <= 7 ? 10 : age <= 30 ? 5 : 0;
      const f = ctx.focus?.includes(nb.id) ? 15 : 0;
      const ed = e || d;
      return { ...nb, n, c: cHits + h, r, ed, k, score: Math.min(100, ed || n + k + cHits + h + r + f) };
    })
    .sort((a, b) => b.score - a.score || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** "1 và 3" / "cái thứ hai" / a notebook name / "tất cả gần đây" against the options offered last turn */
export function parsePick(pick: string | undefined, offered: readonly FocusOption[]): number[] | "all" | null {
  const p = foldVi(pick ?? "").trim();
  if (!p) return null;
  if (/tat ca|gan day/.test(p)) return "all";
  const ordinal: Record<string, number> = { nhat: 1, dau: 1, hai: 2, ba: 3 };
  const nums = (p.match(/\d+/g) ?? []).map(Number);
  for (const [w, n] of Object.entries(ordinal)) if (new RegExp(`\\b(thu|cai|so) ${w}\\b`).test(p)) nums.push(n);
  const ok = [...new Set(nums)].filter((n) => n >= 1 && n <= offered.length);
  if (ok.length) return ok.map((n) => offered[n - 1]!.id);
  const byName = offered.filter((o) => p.includes(foldVi(o.title).slice(0, 6)));
  return byName.length ? byName.map((o) => o.id) : null;
}

/** doc 60 §3 — F1…F9 */
export function decideFocus(
  scored: readonly ScoredNotebook[],
  o: { threshold: number; round: number; pick?: string; role: "owner" | "staff" | "customer"; offered?: readonly FocusOption[] },
): FocusDecision {
  const T = o.threshold;
  const take = (list: readonly ScoredNotebook[], n: number) => list.slice(0, n).map((x) => x.id);
  if (o.role === "customer") {
    const ok = scored.filter((x) => x.score >= T - 20);
    return { kind: "results", rule: "F9", ids: take(ok.length ? ok : scored, FOCUS_MAX_OPTIONS) };
  }
  const offered = o.offered ?? scored.slice(0, FOCUS_MAX_OPTIONS).map((x) => ({ id: x.id, title: x.title }));
  const picked = parsePick(o.pick, offered);
  if (picked === "all") return { kind: "results", rule: "F8", ids: take(scored, FOCUS_MAX_NOTEBOOKS) };
  if (Array.isArray(picked)) return { kind: "results", rule: "F1", ids: picked.slice(0, FOCUS_MAX_NOTEBOOKS) };
  const explicit = scored.filter((x) => x.ed === 100);
  if (explicit.length) return { kind: "results", rule: "F1/F2", ids: take(explicit, FOCUS_MAX_NOTEBOOKS) };
  // F0: ≤ 5 notebooks in all ⇒ searching every one is already inside the fence — asking "which one" would be noise
  if (scored.length <= FOCUS_MAX_NOTEBOOKS) return { kind: "results", rule: "F0", ids: take(scored, FOCUS_MAX_NOTEBOOKS) };
  const over = scored.filter((x) => x.score >= T);
  if (over.length >= 1 && over.length <= FOCUS_MAX_NOTEBOOKS) {
    // khoanh vùng 3–5: fewer than 3 over the threshold ⇒ fill with the next ones scoring ≥ T − 30
    const near = over.length < FOCUS_MIN_NOTEBOOKS ? scored.filter((x) => x.score < T && x.score >= T - 30).slice(0, FOCUS_MIN_NOTEBOOKS - over.length) : [];
    return { kind: "results", rule: near.length ? "F3+bù" : "F3", ids: take([...over, ...near], FOCUS_MAX_NOTEBOOKS) };
  }
  if (over.length > FOCUS_MAX_NOTEBOOKS) return { kind: "results", rule: "F4", ids: take(over, FOCUS_MAX_NOTEBOOKS), more: over.length - FOCUS_MAX_NOTEBOOKS };
  if (o.round >= FOCUS_MAX_ROUNDS) return { kind: "results", rule: "F7", ids: take(scored, FOCUS_MIN_NOTEBOOKS) };
  if (scored[0] && scored[0].score >= T - 20) {
    return { kind: "need_choice", rule: "F5", round: o.round + 1, options: scored.slice(0, FOCUS_MAX_OPTIONS).map((x) => ({ id: x.id, title: x.title })), open: false };
  }
  // F6 suggestions: notebooks with a real signal (name or content) first, the newest only to fill
  const signal = scored.filter((x) => x.n + x.c + x.k > 0);
  const newest = [...scored].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).filter((x) => !signal.includes(x));
  const opts = [...signal, ...newest].slice(0, FOCUS_MAX_OPTIONS);
  return { kind: "need_choice", rule: "F6", round: o.round + 1, options: opts.map((x) => ({ id: x.id, title: x.title })), open: true };
}

/** The one question of a need_choice (Vietnamese; the persona adjusts the pronoun) */
export function focusQuestion(d: Extract<FocusDecision, { kind: "need_choice" }>, hints: ReadonlyMap<number, string> = new Map()): string {
  const head = d.open ? "Boss muốn tìm trong sổ nào — tên tài liệu, chủ đề hay ngày ghi? Gợi ý:" : "Boss muốn em tra trong sổ nào ạ?";
  const lines = d.options.map((x, i) => `${i + 1}. ${x.title}${hints.get(x.id) ? ` — ${hints.get(x.id)}` : ""}`);
  return [head, ...lines, 'Chọn số (vd "1 và 2"), gõ tên sổ khác, hoặc "tất cả gần đây".'].join("\n");
}

// ── fact `notebook_focus` (doc 60 §4): working memory of the conversation, 30 min, never drives the flow ──

export const FOCUS_FACT_TTL_MS = 30 * 60_000;

export type FocusFact = { offered: FocusOption[]; round: number; chosen: number[]; at: number };

const facts = new Map<string, FocusFact>();

export function focusFactKey(tenantId: number, accountId: string, threadId: string, userHash: string): string {
  return `${tenantId}|${accountId}|${threadId}|${userHash}`;
}

export function readFocusFact(key: string, now = Date.now()): FocusFact | null {
  const f = facts.get(key);
  if (!f) return null;
  if (now - f.at > FOCUS_FACT_TTL_MS) {
    facts.delete(key);
    return null;
  }
  return f;
}

export function writeFocusFact(key: string, f: FocusFact): void {
  if (facts.size > 5_000) {
    const now = f.at;
    for (const [k, v] of facts) if (now - v.at > FOCUS_FACT_TTL_MS) facts.delete(k);
  }
  facts.set(key, f);
}

export function clearFocusFact(key: string): void {
  facts.delete(key);
}

export function resetFocusFacts(): void {
  facts.clear();
}

/** "đổi sổ" / "tra sổ khác" ⇒ forget the chosen set and score afresh */
export function asksToChangeNotebook(text: string | undefined): boolean {
  return /\b(doi so|so khac|tra so khac|tim so khac)\b/.test(foldVi(text ?? ""));
}
