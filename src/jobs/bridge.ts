// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B11 (D128-0c, doc 30 §4, doc 20 §5) — new file.
//
// The BRIDGE: the hand-over between two links, CODE inside the runner (never an agent, never a model call). Six duties:
//   ① keep the output as an artifact with version + checksum + evidence · ② the step is ACCEPTED · ③ which dependents are now ready (readySteps) ·
//   ④ map output → input of the next step (mapHandoff; the bytes themselves still go through handoffTag, PC-9) · ⑤ more context from the Twin Brain by
//   permission (bridgeContext — W2: the slot exists, the site read is a dep) · ⑥ queue + checkpoint + journal ⇒ one bridge-log@1 per accepted step.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Plan, PlanV2 } from "./quest-contracts.js";

export const BRIDGE_LOG_CONTRACT = "bridge-log@1.0.0";
/** a dependency is satisfied when its step is accepted, or the owner chose to skip it (the job goes on, partial by the owner's choice) */
export const BRIDGE_DONE = ["completed_verified", "skipped"] as const;

const short = (n: number) => z.string().max(n);
export const bridgeLogSchema = z
  .object({
    contract: z.literal(BRIDGE_LOG_CONTRACT),
    step_id: short(40),
    at: short(32),
    artifact: z.object({ ref: short(140), checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/), bytes: z.number().int().nonnegative().nullable() }).strict().nullable(),
    data_checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/).nullable(),
    accepted: z.literal(true),
    dependents_ready: z.array(short(40)).max(8),
    mapped: z.array(z.object({ from: short(80), to: short(80), schema_id: short(40).nullable() }).strict()).max(8),
    context_added: z.array(z.object({ ref: short(60), why: short(60) }).strict()).max(5),
    enqueued: z.array(short(40)).max(8),
    checkpoint: short(80),
  })
  .strict();
export type BridgeLog = z.infer<typeof bridgeLogSchema>;

/** sha256 of a value in canonical JSON (keys sorted) — the same data always gives the same checksum */
export function checksumOf(v: unknown): string {
  const canon = (x: unknown): unknown => (Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x);
  return `sha256:${createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(canon(v) ?? null)).digest("hex")}`;
}

/** ③ the steps that may run now: not finished, every dependency satisfied (plan order kept; a DAG, not a list) */
export function readySteps(plan: Pick<Plan, "steps">, statusOf: ReadonlyMap<string, string>): string[] {
  const done = (id: string) => (BRIDGE_DONE as readonly string[]).includes(statusOf.get(id) ?? "");
  return plan.steps.filter((s) => !done(s.id) && !["running", "waiting_approval", "blocked_permission", "failed"].includes(statusOf.get(s.id) ?? "") && s.depends_on.every(done)).map((s) => s.id);
}

/** ④ what the accepted step hands to each dependent: its data under the dependent's `<ket_qua_buoc id=…>` (field-level `in {from, as}` lands with plan@2 inputs) */
export function mapHandoff(plan: Pick<Plan, "steps">, v2: PlanV2 | null, stepId: string): BridgeLog["mapped"] {
  const schema = v2?.steps.find((s) => s.id === stepId)?.out_schema ?? null;
  return plan.steps.filter((s) => s.depends_on.includes(stepId)).slice(0, 8).map((s) => ({ from: `${stepId}.data`, to: `${s.id}.<ket_qua_buoc id=${stepId}>`, schema_id: schema }));
}

/** ⑤ more context by permission — W2 keeps the slot; a site read (journal.find by ref_code through brain-access) is passed in as a dep */
export type BridgeContextDep = (refCodes: readonly string[]) => Promise<{ ref: string; why: string }[]>;
export async function bridgeContext(refCodes: readonly string[], dep?: BridgeContextDep): Promise<BridgeLog["context_added"]> {
  if (!dep || refCodes.length === 0) return [];
  const got = await dep(refCodes.slice(0, 5)).catch(() => []);
  return got.slice(0, 5).map((x) => ({ ref: x.ref.slice(0, 60), why: x.why.slice(0, 60) }));
}

/** ①…⑥ in one record (pure): the checksums, the dependents now ready, the mapping, the queue, the checkpoint key */
export function buildBridgeLog(i: { plan: Pick<Plan, "steps">; v2: PlanV2 | null; stepId: string; attempt: number; at: string; artifactRef: string | null; artifactBytes?: string | Buffer | null; data: Record<string, unknown> | null; statusOf: ReadonlyMap<string, string>; context?: BridgeLog["context_added"] }): BridgeLog {
  const status = new Map(i.statusOf);
  status.set(i.stepId, "completed_verified");
  const ready = readySteps(i.plan, status).filter((id) => i.plan.steps.find((s) => s.id === id)?.depends_on.includes(i.stepId));
  const art = i.artifactRef
    ? { ref: i.artifactRef.slice(0, 140), checksum: i.artifactBytes ? `sha256:${createHash("sha256").update(i.artifactBytes).digest("hex")}` : checksumOf(i.artifactRef), bytes: i.artifactBytes ? (typeof i.artifactBytes === "string" ? Buffer.byteLength(i.artifactBytes) : i.artifactBytes.length) : null }
    : null;
  return {
    contract: BRIDGE_LOG_CONTRACT,
    step_id: i.stepId,
    at: i.at,
    artifact: art,
    data_checksum: i.data ? checksumOf(i.data) : null,
    accepted: true,
    dependents_ready: ready.slice(0, 8),
    mapped: mapHandoff(i.plan, i.v2, i.stepId),
    context_added: (i.context ?? []).slice(0, 5),
    enqueued: ready.slice(0, 8),
    checkpoint: `job:${i.stepId}:${i.attempt}`,
  };
}
