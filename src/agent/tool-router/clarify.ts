/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:41 PM Johnny Chu - Chu Hoàng Anh] doc 122 §5 (W3) — LÀM RÕ như bác sĩ: thẻ chọn `clarify@1` (1 câu + ≤ 4 lựa chọn đánh số), vòng xoáy tối đa 2 vòng. Thuần hàm + bộ nhớ trong tiến trình.

/**
 * Khi nào hỏi (R-ASK-DOCTOR): intent đủ tin cậy (≥ 0.6) nói `which_tool` hoặc `scope`, người dùng đang NHỜ LÀM (do / multi), chưa có tool nào TRỘI
 * (tool đầu hơn tool kế ≥ 3 điểm thì LÀM, không hỏi — bài học 12795), còn dưới 2 vòng, và dựng được ≥ 2 lựa chọn từ ứng viên THẬT của registry
 * (không để model bịa việc cell không làm được). `missing_slot` KHÔNG ở đây: thiếu tham số do bộ chọn tool hỏi (vòng 2 của xoáy).
 *
 * Vòng xoáy: vòng 1 = hỏi VIỆC GÌ (thẻ này); vòng 2 = hỏi CHI TIẾT còn thiếu (câu hỏi tham số của bộ chọn tool, `pending-ask`).
 * Hết 2 vòng mà vẫn mơ hồ ⇒ không hỏi nữa, làm theo phương án hợp lý nhất. Một việc đã CHẠY thật ⇒ xoáy bắt đầu lại.
 *
 * Trả lời thẻ do MÃ hiểu, không gọi model: "1", "số 2", "cái đầu", "1 và 3", "1,3", "tất cả", chữ riêng của một lựa chọn ("excel"), "thôi / không" = bỏ.
 */
import type { Intent } from "./intent.js";
import { fold, rankTools, type ToolEntry } from "./tool-index.js";

export type ClarifyOption = { n: number; /** "" = trả lời / tóm tắt ngay trong chat, không dùng công cụ */ tool: string; label: string };
export type ClarifyCard = { request: string; options: ClarifyOption[]; round: number; at: number };

export const CLARIFY_MAX_ROUNDS = 2;
export const CLARIFY_MAX_OPTIONS = 4;
export const DIRECT_ANSWER_LABEL = "Trả lời / tóm tắt ngay trong chat (không dùng công cụ)";
const TTL_MS = 15 * 60_000;

const cards = new Map<string, ClarifyCard>();
const rounds = new Map<string, { n: number; at: number }>();

export function rememberCard(key: string, c: Omit<ClarifyCard, "at">, now = Date.now()): void {
  cards.set(key, { ...c, at: now });
  if (cards.size > 2000) cards.delete(cards.keys().next().value!);
}
export function peekCard(key: string, now = Date.now()): ClarifyCard | undefined {
  const c = cards.get(key);
  return c && now - c.at <= TTL_MS ? c : undefined;
}
export function takeCard(key: string, now = Date.now()): ClarifyCard | undefined {
  const c = peekCard(key, now);
  cards.delete(key);
  return c;
}
export function roundsOf(key: string, now = Date.now()): number {
  const r = rounds.get(key);
  return r && now - r.at <= TTL_MS ? r.n : 0;
}
export function bumpRounds(key: string, now = Date.now()): number {
  const n = roundsOf(key, now) + 1;
  rounds.set(key, { n, at: now });
  if (rounds.size > 2000) rounds.delete(rounds.keys().next().value!);
  return n;
}
export function resetRounds(key: string): void {
  rounds.delete(key);
}
export function clearClarify(): void {
  cards.clear();
  rounds.clear();
}

/** lựa chọn dựng từ ứng viên THẬT: tool thuộc nhóm ý định (hoặc ứng viên bộ chọn), xếp theo điểm câu, bỏ trùng nhãn; `scope` thêm lối "trả lời ngay trong chat" */
export function buildOptions(i: {
  text: string;
  index: readonly ToolEntry[];
  groups: readonly string[];
  routerCandidates?: readonly string[];
  satisfied?: ReadonlySet<string>;
  blocked?: ReadonlySet<string>;
  intent: Intent;
}): ClarifyOption[] {
  const pool = i.index.filter(
    (e) => !i.blocked?.has(e.key) && e.requires.every((r) => i.satisfied?.has(r)) && ((e.group && i.groups.includes(e.group)) || (i.routerCandidates ?? []).includes(e.key)),
  );
  const labels = new Set<string>();
  const out: ClarifyOption[] = [];
  for (const r of rankTools(i.text, pool, 12, 0.5)) {
    const e = pool.find((x) => x.key === r.key)!;
    const label = e.label.trim();
    if (!label || labels.has(fold(label))) continue;
    labels.add(fold(label));
    out.push({ n: out.length + 1, tool: e.key, label });
    if (out.length >= CLARIFY_MAX_OPTIONS - (i.intent.ambiguity === "scope" ? 1 : 0)) break;
  }
  if (out.length > 0 && i.intent.ambiguity === "scope") out.push({ n: out.length + 1, tool: "", label: DIRECT_ANSWER_LABEL });
  return out.length >= 2 ? out : [];
}

/** hỏi hay làm: xem điều kiện ở đầu file */
export function shouldClarify(i: { intent: Intent | null; text: string; index: readonly ToolEntry[]; pool?: readonly string[]; rounds: number }): boolean {
  const it = i.intent;
  if (!it || i.rounds >= CLARIFY_MAX_ROUNDS) return false;
  if (it.kind !== "do" && it.kind !== "multi") return false;
  if (it.ambiguity !== "which_tool" && it.ambiguity !== "scope") return false;
  const top = rankTools(i.text, i.index.filter((e) => !i.pool || i.pool.includes(e.key)), 2, 3);
  return !(top.length > 0 && (top.length === 1 || top[0]!.score >= top[1]!.score + 3) && top[0]!.score >= 6);
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * [2026-10-21 12:35 PM Johnny Chu - Chu Hoàng Anh] R-ASK-SUGGEST (supreme, D125-17) — the card names its SUGGESTION: option 1 (the best-ranked direction) is marked
 * "em đề xuất" and "ok / ừ / đồng ý" picks it — the owner can just agree.
 */
export function cardText(request: string, options: readonly ClarifyOption[]): string {
  return (
    `Việc «${clip(request.replace(/\s+/g, " ").trim(), 70)}» em làm được theo mấy hướng, anh chọn giúp em nhé:\n` +
    options.map((o, k) => `${o.n}. ${o.label}${k === 0 ? " (em đề xuất)" : ""}`).join("\n") +
    `\nAnh nhắn "ok" hoặc "${options[0]?.n ?? 1}" là em làm theo đề xuất; số khác (vd: 1 và 3) hoặc nói rõ hơn việc cần làm cũng được ạ.`
  );
}

const AGREE = new Set(["ok", "oke", "okay", "okie", "oki", "ok em", "u", "uh", "um", "uk", "duoc", "dc", "duoc em", "dong y", "chot", "on", "on roi", "yes", "co", "lam theo de xuat", "theo de xuat", "lam di", "lam luon"]);
/** "ok / ừ / được / đồng ý / chốt" — agreement with the suggestion (R-ASK-SUGGEST AS-3); pure, no model */
export function isAgreeWord(text: string): boolean {
  return AGREE.has(fold(text.trim()).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim());
}

const ORDINAL: Record<string, number> = { mot: 1, dau: 1, "dau tien": 1, hai: 2, ba: 3, bon: 4, tu: 4 };
const NO = /^\s*(?:không|ko|khỏi|thôi|hủy|huỷ|đừng|chưa cần)(?=[\s.,!]|$)/iu;

export type ClarifyReply = { kind: "pick"; options: ClarifyOption[] } | { kind: "decline" } | { kind: "none" };

/** Hiểu câu trả lời thẻ. `none` = đây không phải câu trả lời thẻ (tin mới: bỏ thẻ, xử lý như tin thường). */
export function resolveReply(text: string, card: ClarifyCard): ClarifyReply {
  const t = text.trim();
  if (!t) return { kind: "none" };
  if (NO.test(t)) return { kind: "decline" };
  if (isAgreeWord(t) && card.options[0]) return { kind: "pick", options: [card.options[0]] }; // R-ASK-SUGGEST AS-3: "ok" = the suggestion
  const f = fold(t);
  if (t.length > 60) return { kind: "none" };
  if (/^(?:tat ca|ca \w+ (?:cai|y|viec))(?: nhe| nha| di| luon)?$/.test(f) || f === "tat ca") return { kind: "pick", options: [...card.options] };
  // số: "1", "số 2", "cái 3", "1 và 3", "1,3", "1+2", "1 với 2"
  const nums = [...f.matchAll(/(?<![0-9])([1-9])(?![0-9])/g)].map((m) => Number(m[1]));
  const onlyListy = /^(?:so |cai |y |phuong an |huong |chon )?(?:[1-9])(?:\s*(?:,|va|voi|\+|&|\s)\s*(?:so |cai |y )?[1-9])*(?: nhe| nha| di| luon| a)?$/.test(f);
  let picked = onlyListy ? nums : [];
  if (picked.length === 0) {
    // thứ tự bằng chữ: "cái đầu", "cái thứ hai", "ý ba"
    const m = /^(?:cai |y |phuong an |huong )?(?:thu )?(dau tien|dau|mot|hai|ba|bon|tu)(?: nhe| nha| di| luon| a)?$/.exec(f);
    if (m) picked = [ORDINAL[m[1]!]!];
  }
  if (picked.length === 0) {
    // chữ riêng của đúng MỘT lựa chọn ("excel", "tìm bài báo"): chữ ≥ 3 ký tự chỉ có ở nhãn đó
    const words = (s: string): string[] => fold(s).split(" ").filter((w) => w.length >= 3);
    const tw = new Set(words(t));
    const hits = card.options.filter((o) => {
      const mine = words(o.label);
      const others = new Set(card.options.filter((x) => x !== o).flatMap((x) => words(x.label)));
      return mine.some((w) => !others.has(w) && tw.has(w));
    });
    if (hits.length === 1 && tw.size <= 4) return { kind: "pick", options: hits };
    return { kind: "none" };
  }
  const uniq = [...new Set(picked)].filter((n) => card.options.some((o) => o.n === n));
  if (uniq.length === 0) return { kind: "none" };
  return { kind: "pick", options: uniq.map((n) => card.options.find((o) => o.n === n)!) };
}
