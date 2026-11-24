// @axis twin-agent-axis@1 surface zalo_personal
import type { DelegationPiece } from "../skills/skill-delegation.js";
import type { Plan, PlanStep } from "./quest-contracts.js";
import type { RubricItem } from "./quest-chain.js";

/**
 * [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B20 (doc 57 §2.2) — the CODE check that a plan follows the skill's `delegation`:
 *   each piece ⇔ the first unused plan step of the SAME group, in plan order (adjacent pieces of one group may share a step — "gộp mảnh liền nhau");
 *   a piece with no step ⇒ `delegation_piece_missing:<piece>` (the planner gets one repair round, like every plan problem);
 *   each matched step gets the piece's rubric as `dlg_<piece>_<n>` (fixed at plan time, R-PROMPT-CHAIN PC-4), the group rubric is cut first to stay ≤ 6.
 * Pure: no DB, no model.
 */
export const DELEGATION_PIECE_MISSING = "delegation_piece_missing";
export const RUBRIC_MAX = 6;

export type DelegationMatch = { problems: string[]; pieceOf: Record<string, string[]>; rubric: Record<string, RubricItem[]> };

export function matchDelegation(plan: Pick<Plan, "steps">, pieces: readonly DelegationPiece[]): DelegationMatch {
  const pieceOf: Record<string, string[]> = {};
  const problems: string[] = [];
  let at = 0; // pieces map onto the plan in order
  let last: { step: PlanStep; group: string } | null = null;
  for (const p of pieces) {
    const k = plan.steps.findIndex((s, i) => i >= at && s.agent.group === p.group);
    if (k < 0) {
      // no later step of this group: an ADJACENT piece of the same group shares the previous step (merged pieces)
      if (last && last.group === p.group) {
        pieceOf[last.step.id]!.push(p.piece);
        continue;
      }
      problems.push(`${DELEGATION_PIECE_MISSING}:${p.piece}`);
      continue;
    }
    const step = plan.steps[k]!;
    (pieceOf[step.id] ??= []).push(p.piece);
    last = { step, group: p.group };
    at = k + 1;
  }
  const rubric: Record<string, RubricItem[]> = {};
  for (const [stepId, ids] of Object.entries(pieceOf)) {
    rubric[stepId] = ids.flatMap((id) => (pieces.find((p) => p.piece === id)?.rubric ?? []).map((ask, n) => ({ id: `dlg_${id}_${n + 1}`, ask: ask.slice(0, 160) })));
  }
  return { problems, pieceOf, rubric };
}

/** the step's fixed rubric with the piece items: piece items are kept, the group items are cut first (total ≤ RUBRIC_MAX) */
export function mergeRubric(group: readonly RubricItem[], piece: readonly RubricItem[]): RubricItem[] {
  const keep = Math.max(1, RUBRIC_MAX - piece.length); // "dung_viec" always stays
  return [...group.slice(0, keep), ...piece].slice(0, RUBRIC_MAX);
}
