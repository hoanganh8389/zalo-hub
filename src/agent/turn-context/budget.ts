/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 (TC-9) — the token budget of one TurnContext: estimate = chars / 4; the OLDEST messages go first;
// the `preserveLatest` newest messages and the current message are never dropped; the document is re-rendered after each drop, so a cut never lands inside a tag.

export const CHARS_PER_TOKEN = 4;
/** one message body never carries more than this many characters (a 40-page paste stays a pointer, not the paste) */
export const MESSAGE_TEXT_MAX = 1200;
/** a preserved message is shrunk to this when even the preserved set is over budget */
export const MESSAGE_TEXT_MIN = 240;

export function estimateTokens(s: string): number {
  return Math.ceil(s.length / CHARS_PER_TOKEN);
}

/** "…" cut on a character boundary (never mid surrogate pair) */
export function clipText(s: string, max: number): { text: string; clipped: boolean } {
  const chars = Array.from(s);
  if (chars.length <= max) return { text: s, clipped: false };
  return { text: `${chars.slice(0, Math.max(1, max - 1)).join("")}…`, clipped: true };
}

export type FitOptions<T> = {
  budget: number;
  preserveLatest: number;
  /** render the whole document with these items kept (oldest → newest) */
  render: (kept: readonly T[], truncated: boolean) => string;
  /** pinned items (the current message) are never dropped and never counted in `preserveLatest` */
  isPinned?: (item: T) => boolean;
  /** last resort when the preserved set alone is over budget: a shorter copy of one item */
  shrink?: (item: T) => T;
};
export type FitResult<T> = { kept: T[]; xml: string; truncated: boolean; tokens: number };

/**
 * THUẦN: drop the oldest droppable items until the rendered document fits `budget` tokens.
 * Droppable = not pinned and not among the `preserveLatest` newest non-pinned items. Order is kept.
 */
export function fitBudget<T>(items: readonly T[], o: FitOptions<T>, startTruncated = false): FitResult<T> {
  const pinned = (t: T): boolean => !!o.isPinned?.(t);
  let kept = [...items];
  let truncated = startTruncated;
  let xml = o.render(kept, truncated);
  const keepN = Math.max(0, Math.trunc(o.preserveLatest));
  const protectedSet = (): Set<T> => {
    const s = new Set<T>();
    let n = 0;
    for (let i = kept.length - 1; i >= 0; i--) {
      const t = kept[i]!;
      if (pinned(t)) s.add(t);
      else if (n < keepN) {
        s.add(t);
        n++;
      }
    }
    return s;
  };
  while (estimateTokens(xml) > o.budget) {
    const prot = protectedSet();
    const idx = kept.findIndex((t) => !prot.has(t));
    if (idx < 0) break;
    kept.splice(idx, 1);
    truncated = true;
    xml = o.render(kept, truncated);
  }
  if (estimateTokens(xml) > o.budget && o.shrink) {
    kept = kept.map((t) => (pinned(t) ? t : o.shrink!(t)));
    truncated = true;
    xml = o.render(kept, truncated);
  }
  return { kept, xml, truncated, tokens: estimateTokens(xml) };
}
