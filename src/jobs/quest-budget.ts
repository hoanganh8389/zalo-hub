/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5 — new file. The job's token budget split by step, so the step that makes the product
// always gets its turn (case job_mvjp…a9 2026-10-22 22:44: the research step spent 364 357 of 300 000 and the Word step was stopped before it started).
//
// Before a step: cap = budget − spent − reserve of the steps still to run after it (a product step reserves more). The cap stops the step's tool loop
// (agent-loop `tongTokenVuot`) and the turn hands over what it has. When the budget is already spent, the LAST product step still runs once with its
// reserve (grace, ≤ 1.5 × budget in total) — the owner gets the file, with the limit stated. PURE.

export const STEP_CAP_MIN = 30_000;
export const PRODUCT_RESERVE_SHARE = 0.2;
export const OTHER_RESERVE_SHARE = 0.08;
export const RESERVE_MAX_SHARE = 0.6;
export const GRACE_LIMIT_SHARE = 1.5;

export type StepBudget = { run: boolean; cap: number; reason: "ok" | "grace" | "exceeded"; reserve: number };

export function stepTokenPlan(i: { budget: number; spent: number; isProduct: boolean; laterProducts: number; laterOthers: number }): StepBudget {
  const budget = Math.max(0, i.budget);
  const rp = Math.max(40_000, Math.round(budget * PRODUCT_RESERVE_SHARE));
  const ro = Math.max(15_000, Math.round(budget * OTHER_RESERVE_SHARE));
  const reserve = Math.min(Math.round(budget * RESERVE_MAX_SHARE), i.laterProducts * rp + i.laterOthers * ro);
  if (i.spent < budget) return { run: true, cap: Math.max(STEP_CAP_MIN, budget - i.spent - reserve), reason: "ok", reserve };
  if (i.isProduct && i.laterProducts === 0 && i.spent < budget * GRACE_LIMIT_SHARE) return { run: true, cap: rp, reason: "grace", reserve: 0 };
  return { run: false, cap: 0, reason: "exceeded", reserve };
}
