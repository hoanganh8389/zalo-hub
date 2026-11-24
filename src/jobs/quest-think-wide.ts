// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-6 (R-PROMPT-CHAIN PC-11 "nghĩ rộng hơn, không nghĩ lâu hơn") — new file.
//
// THINK WIDE, by CODE: a research step that needs many sources (the step / goal says "≥ N nguồn", or the skill demands them) is split into N independent
// ANGLES that run in one wave (R0, same executor, same tools) plus ONE merge step that keeps the original id / out (so later steps change nothing); the
// merge goes through G1 (count of sources = what it lists, no duplicate DOI) and the fixed rubric. Only when: think.wide ≠ off · the number's parallel
// cap > 1 · the plan stays ≤ PLAN_MAX_STEPS. Never for a step that writes / sends / pays (those have ONE road, ONE key — PC-11).

import { PLAN_MAX_STEPS, planProblems, type Plan, type PlanStep, type RegistryLookup } from "./quest-contracts.js";
import { countSaid, roleOf } from "./quest-chain.js";
import type { ThinkConfig } from "../config/agent-config.js";

export const THINK_WIDE_CONTRACT = "think-wide@1.0.0";
export type ThinkWide = { contract: typeof THINK_WIDE_CONTRACT; source_step: string; angles: string[]; merge_step: string; why: string };

/** the angle each researcher takes (the hint goes into `do`; the model still uses the same tools) */
const ANGLES = ["nguồn học thuật có DOI (bài báo, tổng quan)", "hướng dẫn / tài liệu chính thức của cơ quan, hiệp hội", "bài tổng quan hoặc nghiên cứu mới nhất 2 năm gần đây"];

/** sources the step is asked for: "10 nguồn" in its `do`, or the skill's required count (null = not said) */
export function sourcesWanted(step: Pick<PlanStep, "do">, plan: Pick<Plan, "goal">, skillSources: number | null): number | null {
  return countSaid(step.do) ?? countSaid(plan.goal) ?? skillSources;
}

/** which research steps qualify (pure) */
export function wideCandidates(plan: Plan, cfg: ThinkConfig, parallel: number, skillSources: number | null): PlanStep[] {
  if (cfg.wide === "off" || parallel < 2) return [];
  return plan.steps.filter((s) => s.agent.executor && roleOf(s) === "research" && !s.product && !s.review && (s.risk === "R0" || s.risk === "R1") && (sourcesWanted(s, plan, skillSources) ?? 0) >= cfg.min_sources);
}

/** split ONE research step into N angles + a merge that keeps its id (pure; null = not applied) */
export function fanOutResearch(plan: Plan, cfg: ThinkConfig, parallel: number, skillSources: number | null, lookup?: RegistryLookup): { plan: Plan; wide: ThinkWide } | null {
  const target = wideCandidates(plan, cfg, parallel, skillSources)[0];
  if (!target) return null;
  const n = Math.min(cfg.fanout, parallel, ANGLES.length);
  if (plan.steps.length + n > PLAN_MAX_STEPS) return null;
  const angles: PlanStep[] = Array.from({ length: n }, (_, k) => ({
    ...target,
    id: `${target.id}_g${k + 1}`.slice(0, 40),
    do: `${target.do} — góc ${k + 1}/${n}: ${ANGLES[k]}`.slice(0, 240),
    out: `${target.out ?? target.id}_g${k + 1}`.slice(0, 40),
    depends_on: [...target.depends_on],
    in: [...target.in],
    review: false,
    product: undefined,
    agent: { ...target.agent, max_steps: Math.min(target.agent.max_steps, 6) },
  }));
  const merge: PlanStep = {
    ...target,
    do: `Gộp kết quả ${n} góc tìm thành một danh sách nguồn: giữ mọi nguồn, bỏ trùng (cùng DOI / URL), KHÔNG tìm thêm — ${target.do}`.slice(0, 240),
    in: angles.map((a) => a.out!),
    depends_on: angles.map((a) => a.id),
    agent: { ...target.agent, max_steps: 3 },
  };
  const steps: PlanStep[] = [];
  for (const s of plan.steps) {
    if (s.id === target.id) steps.push(...angles, merge);
    else steps.push(s);
  }
  const next: Plan = { ...plan, steps: steps.map((s, i) => ({ ...s, n: i + 1 })) };
  // the code check of plan@1 must still pass (inputs from dependencies, order, review rule…) — else the plan stays as it was
  if (planProblems(next, lookup).length) return null;
  const wide: ThinkWide = { contract: THINK_WIDE_CONTRACT, source_step: target.id, angles: angles.map((a) => a.id), merge_step: target.id, why: `cần ≥ ${cfg.min_sources} nguồn · song song ${parallel} · ${n} góc` };
  return { plan: next, wide };
}
