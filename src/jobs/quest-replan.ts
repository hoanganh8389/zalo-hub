/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 10:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B14 (AC-8, D127-7, G127-6, doc 54 §3) — new file.
//
// REPLAN that really happens (until now `verdict: replan` / `add_step` existed only in the schema): when the reviewer of round 1 says the product
// misses a PIECE OF WORK the step cannot do with its own tools (e.g. a Word step that needs numbers nobody looked up), the Orchestrator ADDS one step
// of the right group BEFORE the reviewed step, makes the reviewed step depend on it, and runs on. Code decides everything the model does not:
//   the executor (catalog of the group, lowest risk, no product), the id, the numbering, the rubric, the tools, the acceptance, the contract hash.
//   The new plan must pass `planProblems` and the contract must match it (`jobMatchesPlan`) — else nothing changes and the old fix road is used.
//   At most PLAN_MAX_REPAIRS replans per job (plan_ref.round); R2 / R3 never get an added step; ≤ PLAN_MAX_STEPS steps.
import { getDb } from "../db/index.js";
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { createLogger } from "../shared/logger.js";
import { fillStep, questCatalog, stepTools, type CatalogEntry } from "./quest-catalog.js";
import { rubricOf, type RubricItem } from "./quest-chain.js";
import { jobContractV11Schema, jobMatchesPlan, planHash, planProblems, PLAN_MAX_REPAIRS, PLAN_MAX_STEPS, type JobContractV11, type Plan, type PlanStep, type Review } from "./quest-contracts.js";

const log = createLogger("quest-replan");
const SIDE = { R0: "read", R1: "draft", R2: "external_send", R3: "money" } as const;

/** the groups a reviewer may ask to add (the background-job catalog groups that can be done without the owner — no R2 / R3) */
export function replanGroupsOf(catalog: readonly CatalogEntry[]): string[] {
  return [...new Set(catalog.filter((e) => e.risk === "R0" || e.risk === "R1").map((e) => e.group))].sort();
}

/** the general finder of a group (an alphabetical pick would make "research" a code search) */
// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] S127-FB2: exported — the continuation's tool hint reads it
export const GROUP_DEFAULT: Record<string, string> = { research: "web.search.run", notebook: "notebook.search", document: "document.text.read", ledger: "twinsheet.read", contacts: "crm.customer.find", commerce: "commerce.search_products", media: "media.image.read" };

/**
 * the executor code picks for an added step of a group: one this plan already uses for that group (the planner chose it for this job),
 * then the group's general finder, then lowest risk / a finder (no product) before a maker
 */
export function executorForGroup(catalog: readonly CatalogEntry[], group: string, plan?: Plan): CatalogEntry | null {
  const ok = catalog.filter((e) => e.group === group && (e.risk === "R0" || e.risk === "R1"));
  const used = plan?.steps.map((s) => s.agent.executor).find((x) => x && ok.some((e) => e.id === x && !e.product));
  const pick = ok.find((e) => e.id === used) ?? ok.find((e) => e.id === GROUP_DEFAULT[group]);
  if (pick) return pick;
  const rank = (e: CatalogEntry) => (e.risk === "R0" ? 0 : 1) * 10 + (e.product ? 1 : 0);
  return [...ok].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0] ?? null;
}

export type ReplanResult = { ok: true; plan: Plan; added: PlanStep } | { ok: false; code: string };

/** pure: the plan with ONE added step before `stepId` (renumbered, the reviewed step depends on it) — or why not */
export function replanPlan(plan: Plan, stepId: string, fix: { group: string | null; instruction: string }, catalog: readonly CatalogEntry[], round: number): ReplanResult {
  if (round >= Math.min(PLAN_MAX_REPAIRS, plan.limits.max_repairs)) return { ok: false, code: "replan_limit" };
  if (plan.steps.length >= PLAN_MAX_STEPS) return { ok: false, code: "plan_full" };
  const at = plan.steps.findIndex((s) => s.id === stepId);
  const target = plan.steps[at];
  if (!target) return { ok: false, code: "step_unknown" };
  if (target.risk === "R2" || target.risk === "R3") return { ok: false, code: "step_needs_owner" };
  if (!fix.group) return { ok: false, code: "group_missing" };
  const e = executorForGroup(catalog, fix.group, plan);
  if (!e) return { ok: false, code: "group_not_in_catalog" };
  const base = `${fix.group.replace(/[^a-z0-9_]/g, "_")}_them${round + 1}`.slice(0, 40);
  const taken = new Set(plan.steps.map((s) => s.id));
  let id = base;
  for (let k = 2; taken.has(id); k++) id = `${base.slice(0, 37)}_${k}`;
  const added = fillStep({ id, do: fix.instruction.slice(0, 240), executor: e.id, depends_on: [...target.depends_on] }, target.n, catalog);
  if (!added) return { ok: false, code: "fill_failed" };
  const steps = [...plan.steps.slice(0, at), added, { ...target, depends_on: [...new Set([...target.depends_on, id])] }, ...plan.steps.slice(at + 1)].map((s, k) => ({ ...s, n: k + 1 }));
  const next: Plan = { ...plan, steps };
  const lookup = (x: string) => {
    const c = catalog.find((y) => y.id === x);
    return c ? { group: c.group, risk: c.risk } : undefined;
  };
  const problems = planProblems(next, lookup);
  if (problems.length) return { ok: false, code: `plan_${problems[0]}`.slice(0, 40) };
  return { ok: true, plan: next, added: steps.find((s) => s.id === id)! };
}

/** pure: the job contract for the new plan — same job, same inputs, the new step's tools / rubric / acceptance / executor, plan_ref round + 1 */
export function replanContract(c: JobContractV11, next: Plan, added: PlanStep, catalog: readonly CatalogEntry[], round: number, rubricExtra: { asks?: readonly { q: string }[]; skillColumns?: readonly string[] }): JobContractV11 | null {
  const inputs = c.inputs as Record<string, unknown> & { tools?: Record<string, string[]>; rubric?: Record<string, RubricItem[]> };
  const out: JobContractV11 = {
    ...c,
    plan_ref: { plan_id: next.plan_id, hash: planHash(next), round: round + 1 },
    steps: next.steps.map((s) => ({ step_id: s.id, position: s.n, executor: s.agent.executor ?? null, group: s.agent.group, depends_on: s.depends_on, side_effect: SIDE[s.risk], risk: s.risk, review: s.review, product_kind: s.product?.kind ?? null })),
    inputs: { ...inputs, plan: next, tools: { ...(inputs.tools ?? {}), [added.id]: stepTools(added, catalog) }, rubric: { ...(inputs.rubric ?? {}), [added.id]: rubricOf(added, rubricExtra) } },
    execution_policy: { ...c.execution_policy, allowed_executors: [...new Set([...c.execution_policy.allowed_executors, ...(added.agent.executor ? [added.agent.executor] : [])])].slice(0, 40) },
    acceptance: [...c.acceptance.filter((a) => a.step !== "assemble"), ...added.acceptance.map((need) => ({ step: added.id, need })), ...c.acceptance.filter((a) => a.step === "assemble")],
  };
  const p = jobContractV11Schema.safeParse(out);
  if (!p.success || jobMatchesPlan(p.data, next).length) return null;
  return p.data;
}

/** the catalog the runner uses for a replan: every executor of the registry with its own tools (the step turn still filters what the tenant may use) */
export function runtimeCatalog(): CatalogEntry[] {
  const ex = loadExecutorRegistry().executors;
  return questCatalog(ex, new Set(ex.flatMap((e) => e.cell_tools)));
}

/**
 * apply a replan to the stored job: contract (plan + tools + rubric + hash), a new step row in place (rows after it move down one position),
 * the reviewed step back to `pending` (its review round is kept, its next run reads the new step's result). One transaction-like sequence; any
 * failure leaves the job as it was (returns null). Returns the added step.
 */
export async function applyReplan(tenantId: number, jobId: string, c: JobContractV11, plan: Plan, reviewed: PlanStep, review: Review, rubricExtra: { asks?: readonly { q: string }[]; skillColumns?: readonly string[] }, catalog: readonly CatalogEntry[] = runtimeCatalog()): Promise<PlanStep | null> {
  const fix = review.fixes.find((f) => f.kind === "add_step");
  if (!fix) return null;
  const round = c.plan_ref?.round ?? 0;
  const r = replanPlan(plan, reviewed.id, { group: fix.group, instruction: fix.instruction }, catalog, round);
  if (!r.ok) {
    log.info({ jobId, step: reviewed.id, code: r.code }, "Không thêm được bước (replan) — dùng đường sửa cũ");
    return null;
  }
  const next = replanContract(c, r.plan, r.added, catalog, round, rubricExtra);
  if (!next) {
    log.warn({ jobId, step: reviewed.id }, "Hợp đồng sau replan không khớp kế hoạch — không đổi gì");
    return null;
  }
  const db = getDb();
  const row = await db.get<{ position: number }>("SELECT position FROM assistant_job_steps WHERE job_id = ? AND step_id = ?", [jobId, reviewed.id]);
  if (!row) return null;
  const now = new Date().toISOString();
  try {
    await db.withTx(async (tx) => {
      await tx.run("UPDATE assistant_jobs SET contract_json = ?, updated_at = ? WHERE tenant_id = ? AND job_id = ?", [JSON.stringify(next), now, tenantId, jobId]);
      await tx.run("UPDATE assistant_job_steps SET position = position + 1, updated_at = ? WHERE job_id = ? AND position >= ?", [now, jobId, row.position]);
      await tx.run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, '[]', ?)", [jobId, r.added.id, row.position, r.added.agent.executor ?? "model.compose.text", SIDE[r.added.risk], now]);
      await tx.run("UPDATE assistant_job_steps SET status = 'pending', updated_at = ? WHERE job_id = ? AND step_id = ?", [now, jobId, reviewed.id]);
    });
  } catch (err) {
    log.warn({ jobId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Lưu replan lỗi — không đổi gì");
    return null;
  }
  log.info({ jobId, step: reviewed.id, added: r.added.id, group: r.added.agent.group, executor: r.added.agent.executor, round: round + 1 }, "Đã thêm bước vào kế hoạch (replan)");
  return r.added;
}
