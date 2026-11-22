/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L3 (link-import@1, doc 20 §3.3) — new file: which links behind a page are worth reading.
// CODE scores (0–100), the model never does: internal +40 · official domain +30 · relevance to the page (shared words, ≤ 20) · https +5 · shallow path +5.
// Junk is out whatever its score; every link found is kept in the list with a reason (kept / dropped). Pure.
import { isInternal, junkReason } from "./link-url.js";

// externalMin 55 (not the 75 first proposed for Q153-L3): an external link can reach at most 30 + 20 + 5 + 5 = 60, so 75 kept none. 55 = an OFFICIAL domain that is also
// relevant (≥ 3 shared words); an ordinary external site tops out at 30 and is only listed.
export const LINK_LIMITS = { internalMin: 50, externalMin: 55, externalMax: 3, tier1Max: 8, tier2Max: 12, totalMax: 20 } as const;
export type LinkLimits = { -readonly [K in keyof typeof LINK_LIMITS]: number };
/** endings of an official domain (+ any the owner adds later) */
export const OFFICIAL_SUFFIXES = [".gov", ".gov.vn", ".edu", ".edu.vn", ".org.vn", ".ac.vn", ".int", ".mil"];

export type LinkCandidate = { url: string; text?: string; tier: 1 | 2 };
export type ScoredLink = LinkCandidate & { score: number; internal: boolean; kept: boolean; reason: string };

/** "Hoá đơn điện tử" ⇒ ["hoa","don","dien","tu"] (folded words ≥ 3 chars, digits kept). Pure. */
export function foldWords(s: string): string[] {
  const f = s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
  return f.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 || /^\d+$/.test(w));
}

/** the score of one link against the root page (its url + the words of its title / keywords). Pure. */
export function scoreLink(c: Pick<LinkCandidate, "url" | "text">, root: { url: string; words: readonly string[] }): { score: number; internal: boolean; junk: string | null } {
  const junk = junkReason(c.url);
  const internal = isInternal(c.url, root.url);
  if (junk) return { score: 0, internal, junk };
  let host = "";
  let path = "";
  let https = false;
  try {
    const u = new URL(c.url);
    host = u.hostname.toLowerCase();
    path = u.pathname;
    https = u.protocol === "https:";
  } catch {
    return { score: 0, internal, junk: "không hợp lệ" };
  }
  let score = internal ? 40 : 0;
  if (OFFICIAL_SUFFIXES.some((s) => host.endsWith(s))) score += 30;
  const rootWords = new Set(root.words);
  const mine = new Set([...foldWords(c.text ?? ""), ...foldWords(decodeURIComponent(path).replace(/[-_/]/g, " "))]);
  let shared = 0;
  for (const w of mine) if (rootWords.has(w)) shared++;
  score += Math.min(20, shared * 5);
  if (https) score += 5;
  if (path.split("/").filter(Boolean).length <= 3) score += 5;
  return { score: Math.min(100, score), internal, junk: null };
}

/**
 * Keep / drop every candidate: duplicates and junk out; internal ≥ internalMin; external ≥ externalMin and ≤ externalMax; tier 1 ≤ tier1Max, tier 2 ≤ tier2Max,
 * all ≤ totalMax − 1 (the root page counts). Best score first inside a tier. Pure.
 */
export function selectLinks(cands: readonly LinkCandidate[], root: { url: string; words: readonly string[] }, limits: LinkLimits = { ...LINK_LIMITS }): { kept: ScoredLink[]; dropped: ScoredLink[] } {
  const seen = new Set<string>([root.url]);
  const scored: ScoredLink[] = [];
  const dropped: ScoredLink[] = [];
  for (const c of cands) {
    const s = scoreLink(c, root);
    const row: ScoredLink = { ...c, score: s.score, internal: s.internal, kept: false, reason: "" };
    if (seen.has(c.url)) {
      dropped.push({ ...row, reason: "trùng" });
      continue;
    }
    seen.add(c.url);
    if (s.junk) dropped.push({ ...row, reason: `rác (${s.junk})` });
    else if (s.internal && s.score < limits.internalMin) dropped.push({ ...row, reason: "điểm thấp" });
    else if (!s.internal && s.score < limits.externalMin) dropped.push({ ...row, reason: "ngoài site, điểm thấp" });
    else scored.push(row);
  }
  scored.sort((a, b) => a.tier - b.tier || b.score - a.score || Number(b.internal) - Number(a.internal));
  const kept: ScoredLink[] = [];
  let external = 0;
  const perTier = { 1: 0, 2: 0 } as Record<1 | 2, number>;
  for (const r of scored) {
    const tierMax = r.tier === 1 ? limits.tier1Max : limits.tier2Max;
    if (kept.length >= limits.totalMax - 1 || perTier[r.tier] >= tierMax) {
      dropped.push({ ...r, reason: "quá trần" });
      continue;
    }
    if (!r.internal && external >= limits.externalMax) {
      dropped.push({ ...r, reason: "quá trần link ngoài" });
      continue;
    }
    if (!r.internal) external++;
    perTier[r.tier]++;
    kept.push({ ...r, kept: true, reason: "giữ" });
  }
  return { kept, dropped };
}
