/**
 * [2026-10-18 03:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1, doc 76) — the answer-ladder report from turn traces:
 * how many document turns stopped at T1 (the register alone answered), the rung mix, and turn time p50 / p95 per rung
 * (`meta.spans.t_done`, ms from the first message to the last reply sent). Counts and milliseconds only — never content. Pure.
 */
export const LADDER_RUNGS = ["T1", "T2", "T3", "T4", "T5"] as const;
export type LadderRung = (typeof LADDER_RUNGS)[number];

export type LadderTurn = { rung: LadderRung; doneMs: number | null };
export type Pct = { p50: number | null; p95: number | null; n: number };
export type AnswerLadderReport = {
  turns: number;
  by_rung: Record<LadderRung, number>;
  stop_at_t1_pct: number | null;
  ms: Record<"all" | LadderRung, Pct>;
};

/** Nearest-rank percentile of a sorted list; null when empty. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1]!;
}

function pct(values: number[]): Pct {
  const s = [...values].sort((a, b) => a - b);
  return { p50: percentile(s, 50), p95: percentile(s, 95), n: s.length };
}

/** One stored `agent_turns.meta` JSON ⇒ a ladder turn, or null when the turn was not a document turn (no `answer_ladder`). */
export function ladderTurnOf(rawMeta: string | null): LadderTurn | null {
  if (!rawMeta) return null;
  try {
    const m = JSON.parse(rawMeta) as { answer_ladder?: { rung?: unknown }; spans?: { t_done?: unknown } };
    const rung = m.answer_ladder?.rung;
    if (typeof rung !== "string" || !(LADDER_RUNGS as readonly string[]).includes(rung)) return null;
    const done = m.spans?.t_done;
    return { rung: rung as LadderRung, doneMs: typeof done === "number" && Number.isFinite(done) && done >= 0 ? done : null };
  } catch {
    return null;
  }
}

export function answerLadderReport(turns: readonly LadderTurn[]): AnswerLadderReport {
  const by_rung = Object.fromEntries(LADDER_RUNGS.map((r) => [r, 0])) as Record<LadderRung, number>;
  const times: Record<"all" | LadderRung, number[]> = { all: [], T1: [], T2: [], T3: [], T4: [], T5: [] };
  for (const t of turns) {
    by_rung[t.rung]++;
    if (t.doneMs !== null) {
      times.all.push(t.doneMs);
      times[t.rung].push(t.doneMs);
    }
  }
  return {
    turns: turns.length,
    by_rung,
    stop_at_t1_pct: turns.length ? Math.round((by_rung.T1 / turns.length) * 1000) / 10 : null,
    ms: { all: pct(times.all), T1: pct(times.T1), T2: pct(times.T2), T3: pct(times.T3), T4: pct(times.T4), T5: pct(times.T5) },
  };
}
