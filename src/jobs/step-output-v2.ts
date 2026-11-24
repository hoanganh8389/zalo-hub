// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B12 (D128-6, doc 20 §2) — new file.
//
// step-output@2 — what a worker hands in, data not prose, and NO "ok": a worker only SUBMITS; "accepted" is set by the Gate Engine alone
// (D128-0a "subagent không tự quyết"). Status map: ok / partial ⇒ submitted · blocked ⇒ blocked · failed ⇒ failed. The checkpoint keeps step-output@1.1
// (the Quest Map and the site read it); v2 is built from it by code — `toStepOutputV2` — for the final output, the bridge and the dashboard.

import { z } from "zod";
import { evidenceKindOf, type StepOutput } from "./quest-contracts.js";
import { handoffTag, priorOfOutput } from "./quest-chain.js";
import { missingFieldsOf } from "./gate/output-schemas.js";
import type { GateReport } from "./gate/gate-engine.js";

export const STEP_OUTPUT_V2_CONTRACT = "step-output@2.0.0";
// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB1 (D127-18, doc 59 RF-1) — 2.1.0 = 2.0 + `say`: the one line the owner can read for this step, built by
// CODE from the step's summary / artifact title (never the model's prose). A submitted step with no artifact and no say is `step_silent` (G3 reads it).
export const STEP_OUTPUT_V2_CONTRACT_V21 = "step-output@2.1.0";
export const STEP_SAY_MAX = 300;
export const STEP_OUTPUT_V2_STATUSES = ["submitted", "blocked", "failed"] as const;

const short = (n: number) => z.string().max(n);
export const stepOutputV2Schema = z
  .object({
    contract: z.enum([STEP_OUTPUT_V2_CONTRACT, STEP_OUTPUT_V2_CONTRACT_V21]),
    /** 2.1.0 (S127-FB1): what the owner is shown for this step — absent on the 2.0 bytes */
    say: short(STEP_SAY_MAX).optional(),
    job_id: short(64),
    step_id: short(40),
    attempt: z.number().int().min(1),
    status: z.enum(STEP_OUTPUT_V2_STATUSES),
    schema_id: short(40).nullable(),
    data: z.record(short(40), z.unknown()),
    evidence: z.array(z.object({ type: short(20), ref: short(140) }).strict()).max(6),
    artifact: z.object({ kind: short(12), title: short(120), ref: short(140).nullable(), version: z.number().int().min(1).nullable() }).strict().nullable(),
    missing: z.array(z.object({ field: short(40), why: short(160) }).strict()).max(8),
    warnings: z.array(short(30)).max(8),
    handoff_xml: z.string().max(17_000),
    usage: z.object({ tokens_in: z.number().int().min(0), tokens_out: z.number().int().min(0), ms: z.number().int().min(0) }).strict(),
    at: short(32),
  })
  .strict();
export type StepOutputV2 = z.infer<typeof stepOutputV2Schema>;

/**
 * [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] S127-FB1 — the step's one line for the owner, by code: the artifact title ("Bảng số liệu (Excel)"), else the first
 * sentence of the summary; "" when the step has neither (⇒ `step_silent`). Phone-like runs are masked; never longer than STEP_SAY_MAX.
 */
export function stepSayOf(o: Pick<StepOutput, "summary" | "artifact" | "status">): string {
  const mask = (s: string) => s.replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").replace(/\s+/g, " ").trim();
  const clip = (s: string) => (s.length > STEP_SAY_MAX ? `${s.slice(0, STEP_SAY_MAX - 1)}…` : s);
  if (o.artifact?.title.trim()) return clip(mask(`${o.status === "ok" ? "Đã làm" : "Đã làm (một phần)"}: ${o.artifact.title}${o.artifact.version ? ` v${o.artifact.version}` : ""}`));
  const first = mask(o.summary).split(/(?<=[.!?])\s+/)[0] ?? "";
  return first ? clip(first) : "";
}

/** the rules a v2 output must keep besides the schema: 2.1 ⇔ say; a submitted step shows something (RF-1) */
export function stepOutputV2Problems(o: StepOutputV2): string[] {
  const out: string[] = [];
  if ((o.contract === STEP_OUTPUT_V2_CONTRACT_V21) !== !!o.say) out.push("say_contract_mismatch");
  if (o.status === "submitted" && !o.artifact && !o.say) out.push("step_silent");
  return out;
}

/** step-output@1.1 (+ its gate report) ⇒ step-output@2 (pure). The model never fills job / step / attempt — they come from the 1.1 row the code wrote. */
export function toStepOutputV2(o: StepOutput, i: { n: number; schemaId: string | null; gate?: GateReport | null }): StepOutputV2 {
  const data = o.data ?? {};
  const missing = Array.isArray((data as { missing?: unknown }).missing)
    ? ((data as { missing: unknown[] }).missing.map((m) => ({ field: missingFieldsOf({ missing: [m] })[0] ?? "", why: typeof m === "object" && m && typeof (m as { why?: unknown }).why === "string" ? String((m as { why: string }).why).slice(0, 160) : "bước báo thiếu" })).filter((m) => m.field))
    : [];
  const say = stepSayOf(o);
  return {
    contract: say ? STEP_OUTPUT_V2_CONTRACT_V21 : STEP_OUTPUT_V2_CONTRACT,
    ...(say ? { say } : {}),
    job_id: o.job_id,
    step_id: o.step_id,
    attempt: o.attempt,
    status: o.status === "failed" ? "failed" : o.status === "blocked" ? "blocked" : "submitted",
    schema_id: i.schemaId,
    data,
    evidence: o.evidence_ref.map((ref) => ({ type: evidenceKindOf(ref) ?? ref.slice(0, ref.indexOf(":")).slice(0, 20), ref })),
    artifact: o.artifact ? { kind: o.artifact.kind, title: o.artifact.title, ref: o.artifact_ref, version: o.artifact.version ?? null } : null,
    missing: missing.slice(0, 8),
    warnings: (i.gate?.gates ?? []).filter((g) => g.result === "warn" && g.code).map((g) => g.code!).slice(0, 8),
    handoff_xml: handoffTag(priorOfOutput(o.step_id, i.n, o)),
    usage: o.usage,
    at: o.at,
  };
}
