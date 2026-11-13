// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B13 (D128-0h / D128-10, doc 20 §6) — new file.
//
// final-output@1 = the handoff@1 record (0.127) + ONE structured block `<ket_qua_cuoi schema_id job>` built by CODE from plan@2 `final_output`:
// the data of the steps it names, the products, the evidence, the limits, and each step's state with its gate layers. The person who gave the job reads
// the chat text; the system owner reads this XML on the Điều phối page — one source. Kept in the assemble checkpoint next to `handoff` (no new table).

import { z } from "zod";
import { inTag } from "./quest-chain.js";
import { getSteps, setStepCheckpoint, stepCheckpointOf } from "./job-store.js";
import { STEP_OUTPUT_CONTRACT_V11, type PlanV2, type StepOutput } from "./quest-contracts.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("final-output");
export const FINAL_OUTPUT_CONTRACT = "final-output@1.0.0";
export const FINAL_OUTPUT_MAX = 8_000;

export const finalOutputSchema = z
  .object({ contract: z.literal(FINAL_OUTPUT_CONTRACT), job_id: z.string().max(64), schema_id: z.string().max(40), xml: z.string().min(1).max(FINAL_OUTPUT_MAX), at: z.string().max(32) })
  .strict();
export type FinalOutput = z.infer<typeof finalOutputSchema>;

export type FinalStep = { id: string; n: number; status: string; output: StepOutput | null; layers?: readonly { g: string; r: string }[] };

const SIGN: Record<string, string> = { pass: "✓", warn: "⚠", fail: "✗", refuse: "⛔", wait: "⏸", skip: "·" };
const jsonIn = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
const attr = (s: string): string => inTag(s).replace(/"/g, "'");

/** the `<ket_qua_cuoi>` block (pure, deterministic for the same input) */
export function renderFinalOutput(i: { jobId: string; v2: PlanV2; steps: readonly FinalStep[]; limits: readonly string[] }): string {
  const from = i.v2.final_output.from.map((id) => i.steps.find((s) => s.id === id)).filter((s): s is FinalStep => !!s);
  const data = from.length === 1 ? (from[0]!.output?.data ?? {}) : Object.fromEntries(from.map((s) => [s.id, s.output?.data ?? {}]));
  const products = from.flatMap((s) => (s.output?.artifact ? [`${s.output.artifact.title}${s.output.artifact_ref ? ` (${s.output.artifact_ref})` : ""}`] : []));
  const evidence = [...new Set(from.flatMap((s) => s.output?.evidence_ref ?? []))];
  const lines = i.steps.map((s) => `${s.id} ${s.status === "completed_verified" ? "ACCEPTED" : s.status.toUpperCase()}${s.layers?.length ? ` (${s.layers.map((l) => `${l.g}${SIGN[l.r] ?? "?"}`).join(" ")})` : ""}`);
  let du = jsonIn(data);
  if (du.length > FINAL_OUTPUT_MAX - 1500) du = jsonIn({ _cut: true, keys: Object.keys(data).slice(0, 20) });
  const xml = [
    `<ket_qua_cuoi schema_id="${attr(i.v2.final_output.schema_id)}" job="${attr(i.jobId)}">`,
    `  <du_lieu>${du}</du_lieu>`,
    products.length ? `  <san_pham>${inTag(products.join(" · "))}</san_pham>` : "  <san_pham/>",
    `  <bang_chung>${inTag(evidence.join(" · "))}</bang_chung>`,
    i.limits.filter((l) => l.trim()).length ? `  <gioi_han>${inTag(i.limits.filter((l) => l.trim()).join("; ").slice(0, 600))}</gioi_han>` : "  <gioi_han/>",
    `  <buoc>${inTag(lines.join(" · "))}</buoc>`,
    "</ket_qua_cuoi>",
  ].join("\n");
  return xml.length > FINAL_OUTPUT_MAX ? `${xml.slice(0, FINAL_OUTPUT_MAX - 20)}\n</ket_qua_cuoi>` : xml;
}

/** keep the final output next to the hand-over in the assemble checkpoint (never fails the job; a bad record is not stored) */
export async function storeFinalOutput(jobId: string, fo: FinalOutput): Promise<boolean> {
  try {
    const p = finalOutputSchema.safeParse(fo);
    if (!p.success) {
      log.warn({ jobId, issues: p.error.issues.slice(0, 3).map((x) => `${x.path.join(".")}: ${x.code}`) }, "Kết quả cuối sai final-output@1 — không lưu");
      return false;
    }
    const row = (await getSteps(jobId)).find((s) => s.step_id === "assemble");
    const ck = row ? stepCheckpointOf(row) : null;
    if (!ck) return false;
    return await setStepCheckpoint(jobId, "assemble", { output: { ...ck.output, contract: STEP_OUTPUT_CONTRACT_V11, data: { ...(ck.output.data ?? {}), final_output: p.data } }, reviews: ck.reviews });
  } catch (err) {
    log.warn({ jobId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Không lưu được kết quả cuối (bỏ qua)");
    return false;
  }
}
