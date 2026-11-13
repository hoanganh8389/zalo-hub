// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B10 (doc 20 §4) — new file.
//
// plan@2 from plan@1, by CODE (W2: the planner still answers plan@1 JSON and sees the worker table + schema catalog; the code fills the worker, the
// output schema, the idempotency key and the final output — one source, no second guess by a model). `planV2Problems` is the code check of doc 20 §4.

import { PLAN_V2_CONTRACT, planV2Schema, type Plan, type PlanStep, type PlanV2 } from "./quest-contracts.js";
import { roleOf } from "./quest-chain.js";
import { OUTPUT_SCHEMAS, schemaIdOfRole } from "./gate/output-schemas.js";
import { workerById, workerOfRole } from "./worker-registry.js";

/** how a step that writes is reconciled before any retry (GE-5): read back where it wrote */
const RECONCILE: Record<string, string> = { "ledger.write.v1": "journal.find", "cashbook.row.v1": "journal.find", "delivery.receipt.v1": "provider_receipt", "post.v1": "draft_status" };

function v2Step(s: PlanStep): PlanV2["steps"][number] {
  const role = roleOf(s);
  const schema = schemaIdOfRole(role);
  const side = schema ? (OUTPUT_SCHEMAS[schema]?.sideEffect ?? "none") : "none";
  return { id: s.id, worker: workerOfRole(role), out_schema: schema, depends_on: [...s.depends_on], idempotency: side === "none" ? null : { key: `job:${s.id}`, reconcile: (schema && RECONCILE[schema]) ?? null } };
}

/** the job's final output: built from every step that makes something the owner keeps (a file / text / post / a book row); its schema = the last one's */
function finalOf(plan: Plan, steps: PlanV2["steps"]): PlanV2["final_output"] {
  const keep = plan.steps.filter((s) => s.product || roleOf(s) === "ledger");
  const from = (keep.length ? keep : [plan.steps[plan.steps.length - 1]!]).map((s) => s.id);
  const last = steps.find((x) => x.id === from[from.length - 1]);
  return { schema_id: last?.out_schema ?? "compose.text.v1", from };
}

export function upgradePlan(plan: Plan): PlanV2 {
  const steps = plan.steps.map(v2Step);
  return { contract: PLAN_V2_CONTRACT, plan_id: plan.plan_id, steps, final_output: finalOf(plan, steps) };
}

/** code check of a plan@2 against its plan@1 — [] = good */
export function planV2Problems(v2: PlanV2, plan: Plan): string[] {
  const out: string[] = [];
  if (!planV2Schema.safeParse(v2).success) out.push("plan_v2_schema");
  const ids = new Set(plan.steps.map((s) => s.id));
  if (v2.steps.length !== plan.steps.length || v2.steps.some((s) => !ids.has(s.id))) out.push("plan_v2_steps_mismatch");
  const seen = new Set<string>();
  for (const s of v2.steps) {
    const w = workerById(s.worker);
    if (!w) out.push(`${s.id}:worker_unknown`);
    if (s.out_schema && !OUTPUT_SCHEMAS[s.out_schema]) out.push(`${s.id}:schema_unknown`);
    if (w && s.out_schema && w.output_schemas.length && !w.output_schemas.includes(s.out_schema)) out.push(`${s.id}:schema_not_of_worker`);
    const side = s.out_schema ? (OUTPUT_SCHEMAS[s.out_schema]?.sideEffect ?? "none") : "none";
    if (side !== "none" && !s.idempotency) out.push(`${s.id}:idempotency_required`);
    // a DAG in order: every dependency is an EARLIER step (no cycle, no forward edge)
    for (const d of s.depends_on) if (!seen.has(d)) out.push(`${s.id}:dep_not_earlier`);
    seen.add(s.id);
  }
  for (const f of v2.final_output.from) if (!ids.has(f)) out.push(`final_output:unknown_step:${f}`);
  if (!OUTPUT_SCHEMAS[v2.final_output.schema_id]) out.push("final_output:schema_unknown");
  return out;
}

/** the plan@2 kept in a job contract, or made now for an older job */
export function planV2Of(inputs: Record<string, unknown> | undefined, plan: Plan): PlanV2 {
  const p = planV2Schema.safeParse(inputs?.plan_v2);
  return p.success && p.data.plan_id === plan.plan_id && p.data.steps.length === plan.steps.length ? p.data : upgradePlan(plan);
}

/** the catalog lines the planner reads: schema id + required fields (one line each) */
export function schemaCatalogLines(): string[] {
  return Object.values(OUTPUT_SCHEMAS).map((d) => `- ${d.id}${d.required.length ? ` (bắt buộc: ${d.required.join(", ")})` : ""}${d.sideEffect !== "none" ? ` · ${d.sideEffect}` : ""}`);
}
