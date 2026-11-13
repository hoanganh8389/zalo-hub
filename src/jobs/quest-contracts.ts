// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { z } from "zod";
import { JOB_STATUSES, STEP_STATUSES, TYPED_ID_RE, type JobStatus, type StepStatus } from "./job-contracts.js";
import { skillProbeSchema } from "../skills/skill-probe.js";

/**
 * PHASE-0.125 Q0 — hợp đồng của việc nhiều bước chạy nền (doc core/channel-gateway/docs/PHASE-0.125-AGENT-QUEST-PLANNER/20-CONTRACTS.md):
 *   plan@1.0.0          kế hoạch model `plan` lập; MÃ kiểm (`planProblems`) trước khi thành job — không có kế hoạch hợp lệ thì không chạy (D125-2)
 *   job-contract@1.1.0  job-contract@1.0.0 + identity_ref + plan_ref + các bước (chỉ thêm; 1.0.0 vẫn hợp lệ)
 *   step-output@1.0.0   mỗi trợ lý con trả: status, artifact_ref, evidence_ref, summary — cũng là CHECKPOINT của bước (cell khởi động lại không mất bước đã xong)
 *   review@1.0.0        model `review` soát sản phẩm (chỉ bước có sản phẩm còn sửa được + một lần trước khi ghép, D125-8); sửa = từng file một (R-FILE-VERSION)
 *   quest-view@1.0.0    ảnh chụp tiến độ cho Quest Map — SUY RA từ dòng job/bước, không phải bảng trạng thái thứ hai; 6 trạng thái thật
 *   identity@1.0.0      danh tính chủ / nhân sự gom các kênh (chuẩn ở cell, site soi gương — D125-6)
 * "Agent" KHÔNG có registry riêng: một agent = nhóm tool + purpose model + trần chạy, khai ngay trong bước của plan@1.
 * Module THUẦN: không DB, không env.
 */
// [2026-10-19 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q0 — new file.

export const PLAN_CONTRACT = "plan@1.0.0";
export const JOB_CONTRACT_V11 = "job-contract@1.1.0";
export const STEP_OUTPUT_CONTRACT = "step-output@1.0.0";
/** [2026-10-21 12:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.8 (R-PROMPT-CHAIN PC-3/PC-7/PC-8) — only adds `data` (structured hand-off to the next link, ≤ 16 KB) and `chain` (context level + code-gate result). Without them the 1.0.0 bytes stay. */
export const STEP_OUTPUT_CONTRACT_V11 = "step-output@1.1.0";
export const REVIEW_CONTRACT = "review@1.0.0";
// [2026-10-21 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B13 (D127-6, G127-7) — 1.1.0 = 1.0 + verdict `unsure`: the reviewer could not judge (model error / not JSON / no check). It never passes a step.
export const REVIEW_CONTRACT_V11 = "review@1.1.0";
export const QUEST_VIEW_CONTRACT = "quest-view@1.0.0";
/** [2026-10-20 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B4 (doc 126 §50.3-4, job-link@1 `version_ref`) — only adds `skill`: the approved skill (name + pinned version) the job follows. No skill ⇒ the 1.0.0 bytes stay. */
export const QUEST_VIEW_CONTRACT_V11 = "quest-view@1.1.0";
export const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** [2026-10-21 10:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — only adds `gate` (the owner question that is open). A view with a gate is 1.2.0 (skill optional); without one the 1.0.0 / 1.1.0 bytes stay. */
export const QUEST_VIEW_CONTRACT_V12 = "quest-view@1.2.0";
// [2026-10-21 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B7 — 1.3.0 = 1.2 + per-node model + attempt traces (link-trace@1 brief) + usage by orchestration kind
export const QUEST_VIEW_CONTRACT_V13 = "quest-view@1.3.0";
// [2026-10-21 10:19 PM Johnny Chu - Chu Hoàng Anh] owner ask 22:05 — 1.4.0 = 1.3 + nodes[].handoff (the `<ket_qua_buoc>` the next link read, ≤ 1 500 chars, finished
// nodes only — the site keeps a snapshot ≤ 40 KB) + `skill_probe` (skill-probe@1: catalog · match · loaded / dropped). Either one ⇒ 1.4.0.
export const QUEST_VIEW_CONTRACT_V14 = "quest-view@1.4.0";
// [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-C3 — 1.5.0 = 1.4 + `feedback` (feedback@1 box of a FINISHED job: open or not, the verdicts given, no words) so the Map shows 👍 / 👎 / "sửa…" once
export const QUEST_VIEW_CONTRACT_V15 = "quest-view@1.5.0";
// [2026-10-22 12:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B20 — 1.6.0 = 1.5 + nodes[].pieces (the skill's delegation pieces this step covers — the Map shows them under the step)
export const QUEST_VIEW_CONTRACT_V16 = "quest-view@1.6.0";
// [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B15 — 1.7.0 = 1.6 + nodes[].gates (the five Gate Engine layers of the step's newest attempt, link-trace.gate.layers, same g / r names)
// + nodes[].worker (the worker role, worker-registry@1, only with gates) + final_output {schema_id, at} (final-output@1 of the assemble step, no XML — ③ shows it)
export const QUEST_VIEW_CONTRACT_V17 = "quest-view@1.7.0";
// [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK3 (G-SK-7) — 1.8.0 = 1.7 + `skill.version_ref` may be the client's real code `KN-<id>@v<n>` (from skill-probe@1.1 `loaded.ref`)
export const QUEST_VIEW_CONTRACT_V18 = "quest-view@1.8.0";
// [2026-10-23 12:31 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB6 (D127-18, doc 59 §5.7) — 1.9.0 = 1.8 + `continuation` (the broken step: reason · code · counts · the question with its options · how it was resolved)
// + `continues_from` (the job this one continues, FB5). Either ⇒ 1.9.0; an unresolved continuation always rides with its `gate`.
export const QUEST_VIEW_CONTRACT_V19 = "quest-view@1.9.0";
/** [2026-10-24 12:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 — 1.10.0 = 1.9 + nodes[].mode / why / escalated (R-DISPATCH) */
export const QUEST_VIEW_CONTRACT_V110 = "quest-view@1.10.0";
export const QUEST_VIEW_WORKERS = ["executor", "extractor", "ledger-writer", "researcher", "writer", "publisher", "notifier", "evaluator"] as const;
export const QUEST_HANDOFF_MAX = 1500;
export const IDENTITY_CONTRACT = "identity@1.0.0";

export const PLAN_MAX_STEPS = 8;
/** executor id of a compose step (model writes text, no tool) in assistant_job_steps / job-result@1 — never an executor of the registry */
export const COMPOSE_EXECUTOR = "model.compose.text";
export const PLAN_MAX_REPAIRS = 2;
export const REVIEW_MAX_ROUNDS = 2;

/** loại sản phẩm của một bước; `text` = chữ model viết (bài đăng, đoạn văn) chưa thành file */
export const PRODUCT_KINDS = ["file", "image", "video", "text", "post", "message"] as const;
/** bằng chứng một bước có thể cần (dòng nghiệm thu). Bằng chứng sản phẩm lấy từ JOURNAL ở client (D125-7). */
// [2026-10-20 01:05 AM Johnny Chu - Chu Hoàng Anh] Q1: + tool_receipt (bước không sản phẩm: một lời gọi tool chạy đạt, ref `tool:<băm>`) — chỉ thêm
export const EVIDENCE_NEEDS = ["sources", "journal_row", "file_version", "review_pass", "approval", "delivery_receipt", "post_link", "tool_receipt"] as const;
export type EvidenceNeed = (typeof EVIDENCE_NEEDS)[number];
export const SURFACES_V11 = ["zalo_1_1", "zalo_group", "messenger", "telegram", "web_editor", "web_chat", "schedule", "chat"] as const;
const RISKS = ["R0", "R1", "R2", "R3"] as const;
type Risk = (typeof RISKS)[number];

const ref64 = z.string().regex(/^[0-9a-f]{64}$/);
const sha = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const stepId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const assetKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const executorId = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}$/);
const groupId = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/);
const jobId = z.string().regex(/^job_[0-9A-Za-z]{10,40}$/);
const planId = z.string().regex(/^pln_[0-9A-Za-z_]{6,40}$/);
/** tham chiếu, không bao giờ nội dung: `fv:<họ>:v3`, `journal:9123`, `fb_post:123_456`, `apv:apv_01…`, `sources:<hash>` */
const typedRef = z.string().regex(/^[a-z][a-z_]{1,20}:[A-Za-z0-9_.:-]{1,120}$/);
const isoTime = z.string().max(32);
const need = z.enum(EVIDENCE_NEEDS);

// ───────────────────────────── plan@1 ─────────────────────────────

export const planStepSchema = z
  .object({
    id: stepId,
    n: z.number().int().min(1).max(PLAN_MAX_STEPS),
    do: z.string().min(1).max(240),
    /** "agent" của bước = nhóm tool + model + trần (không registry riêng). `executor` thiếu ⇒ bước `compose`: chỉ model viết chữ, không tool */
    agent: z
      .object({
        group: groupId,
        executor: executorId.optional(),
        purpose: z.enum(["step"]).default("step"),
        max_steps: z.number().int().min(1).max(12).default(6),
        timeout_s: z.number().int().min(10).max(600).default(180),
      })
      .strict(),
    in: z.array(assetKey).max(6).default([]),
    out: assetKey.optional(),
    /** chỉ trỏ bước ĐỨNG TRƯỚC (n nhỏ hơn) ⇒ không thể có vòng */
    depends_on: z.array(stepId).max(PLAN_MAX_STEPS - 1).default([]),
    risk: z.enum(RISKS),
    approval: z.enum(["none", "owner"]),
    product: z.object({ kind: z.enum(PRODUCT_KINDS), versioned: z.boolean() }).strict().optional(),
    review: z.boolean(),
    acceptance: z.array(need).min(1).max(4),
    // [2026-10-23 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-6 (R-DISPATCH, plan@2.1 as an overlay of plan@1 — optional, NO defaults so an older plan's hash
    // stays what the job stored): `mode` direct | workflow | agent · `tool` the ONE cell tool of a direct step · `inputs` parameter ⇒ address (req.<slot> · file.<n> ·
    // s<id>.out.<field> · journal.<ref> · 'literal') · `dispatch` the dispatch@1 record (the four answers + why). Absent = agent, as before.
    mode: z.enum(["direct", "workflow", "agent"]).optional(),
    tool: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).optional(),
    inputs: z.record(z.string().regex(/^[a-z][A-Za-z0-9_]{0,39}$/), z.string().max(420)).optional(),
    dispatch: z
      .object({
        contract: z.literal("dispatch@1.0.0"),
        scope: z.enum(["turn", "step"]),
        mode: z.enum(["direct", "workflow", "agent"]),
        answers: z.object({ q1_input: z.boolean(), q2_tool: z.boolean(), q3_allowed: z.boolean(), q4_checkable: z.boolean() }).strict(),
        candidate: z.object({ executor: z.string().nullable(), tool: z.string().nullable() }).strict().nullable(),
        why: z.string().max(40).nullable(),
        worker: z.string().max(40).nullable(),
        escalated_from: z.literal("direct").nullable(),
        at: isoTime,
      })
      .strict()
      .optional(),
  })
  .strict();
export type PlanStep = z.infer<typeof planStepSchema>;
/** the plan@1 contract id stays; a plan whose steps carry `mode` / `dispatch` is a plan@2.1 overlay (PHASE-0.130 DP-6) */
export const PLAN_V21_OVERLAY = "plan@2.1.0";
export const stepMode = (s: Pick<PlanStep, "mode">): "direct" | "workflow" | "agent" => s.mode ?? "agent";

export const planSchema = z
  .object({
    contract: z.literal(PLAN_CONTRACT),
    plan_id: planId,
    tenant_ref: z.string().max(40),
    identity_ref: ref64,
    origin: z.object({ surface: z.enum(SURFACES_V11), account_id: z.string().max(64), turn_id: z.string().max(120) }).strict(),
    goal: z.string().min(1).max(200),
    model: z.object({ purpose: z.literal("plan"), name: z.string().max(80) }).strict(),
    steps: z.array(planStepSchema).min(1).max(PLAN_MAX_STEPS),
    /** ghép cuối: luôn soát một lần trước khi giao (D125-8); giao NGAY trong chat của người yêu cầu — gửi người khác là một bước R2 riêng */
    assemble: z.object({ do: z.string().min(1).max(240), review: z.literal(true), deliver: z.enum(["reply", "file", "link"]) }).strict(),
    limits: z.object({ deadline_s: z.number().int().min(60).max(1800).default(600), max_repairs: z.number().int().min(0).max(PLAN_MAX_REPAIRS).default(PLAN_MAX_REPAIRS) }).strict(),
    /** kế hoạch sửa (thay `repair@1` cũ): planner nhận đúng danh sách thiếu, tối đa 2 vòng rồi hỏi chủ */
    repair_of: z
      .object({ plan_id: planId, round: z.number().int().min(1).max(PLAN_MAX_REPAIRS), reasons: z.array(z.object({ step: stepId, code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/) }).strict()).min(1).max(8) })
      .strict()
      .nullable()
      .default(null),
    created_at: isoTime,
  })
  .strict();
export type Plan = z.infer<typeof planSchema>;

// ───────────────────────────── plan@2 (overlay of plan@1) ─────────────────────────────
// [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B10 (doc 20 §4) — a DAG by verifiable outputs: each step names its WORKER (worker-registry@1),
// its output SCHEMA (OUTPUT_SCHEMAS — Gate G1 and the Bridge map by it) and, when it writes / sends / pays, its idempotency key (job:step) + how it is
// reconciled; the job names its FINAL OUTPUT (schema + the steps it is built from). plan@1 stays the executable plan (depends_on there already points only
// to earlier steps ⇒ no cycle; inputs must come from a dependency — `input_not_from_dependency` = plan_input_unmapped); plan@2 is kept next to it in the
// contract (`inputs.plan_v2`), made by code from plan@1 (plan-v2.ts `upgradePlan`) and checked by `planV2Problems`.
export const PLAN_V2_CONTRACT = "plan@2.0.0";
export const planV2StepSchema = z
  .object({
    id: stepId,
    worker: z.string().regex(/^[a-z][a-z-]{2,30}$/),
    out_schema: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/).nullable(),
    depends_on: z.array(stepId).max(PLAN_MAX_STEPS - 1),
    idempotency: z.object({ key: z.string().regex(/^job:[a-z][a-z0-9_]{0,39}$/), reconcile: z.string().max(60).nullable() }).strict().nullable(),
  })
  .strict();
export const planV2Schema = z
  .object({
    contract: z.literal(PLAN_V2_CONTRACT),
    plan_id: planId,
    steps: z.array(planV2StepSchema).min(1).max(PLAN_MAX_STEPS),
    /** what the job hands over: the schema of `<ket_qua_cuoi>` and the steps whose data build it */
    final_output: z.object({ schema_id: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/), from: z.array(stepId).min(1).max(PLAN_MAX_STEPS) }).strict(),
  })
  .strict();
export type PlanV2 = z.infer<typeof planV2Schema>;

export type RegistryLookup = (executor: string) => { group: string; risk: Risk } | undefined;

const RANK: Record<Risk, number> = { R0: 0, R1: 1, R2: 2, R3: 3 };

/** sản phẩm còn sửa được ⇒ model soát; R2/R3 (gửi ra ngoài, tiền) ⇒ CHỦ duyệt là bước soát (D125-8) */
export function stepNeedsReview(s: Pick<PlanStep, "product" | "risk"> & { mode?: PlanStep["mode"] }): boolean {
  // [2026-10-23 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 R-DISPATCH D-5: a direct / workflow step is checked by code (schema + receipt), never by the reviewer
  if (s.mode === "direct" || s.mode === "workflow") return false;
  return !!s.product && RANK[s.risk] <= 1;
}

/** MÃ kiểm kế hoạch (D125-2). Trả danh sách mã lỗi; rỗng = chạy được. */
export function planProblems(p: Plan, lookup?: RegistryLookup): string[] {
  const out: string[] = [];
  const byId = new Map<string, PlanStep>();
  const outs = new Map<string, string>();
  p.steps.forEach((s, i) => {
    if (s.n !== i + 1) out.push(`${s.id}:n_not_sequential`);
    if (byId.has(s.id)) out.push(`${s.id}:duplicate_step`);
    byId.set(s.id, s);
    if (s.out) {
      if (outs.has(s.out)) out.push(`${s.id}:duplicate_out`);
      outs.set(s.out, s.id);
    }
  });
  for (const s of p.steps) {
    for (const d of s.depends_on) {
      const dep = byId.get(d);
      if (!dep) out.push(`${s.id}:dep_unknown`);
      else if (dep.n >= s.n) out.push(`${s.id}:dep_not_earlier`);
    }
    for (const k of s.in) {
      const from = outs.get(k);
      if (!from || !s.depends_on.includes(from)) out.push(`${s.id}:input_not_from_dependency`);
    }
    if (RANK[s.risk] >= 2 && s.approval !== "owner") out.push(`${s.id}:approval_required`);
    if (RANK[s.risk] >= 2 && !s.acceptance.some((a) => a === "approval")) out.push(`${s.id}:approval_not_accepted`);
    if (!s.agent.executor && (RANK[s.risk] > 0 || s.product?.kind !== "text")) out.push(`${s.id}:compose_must_be_r0_text`);
    if (s.review !== stepNeedsReview(s)) out.push(`${s.id}:review_rule`);
    if (s.review && !s.acceptance.includes("review_pass")) out.push(`${s.id}:review_not_accepted`);
    if (s.product && s.product.kind !== "text" && s.product.kind !== "message" && !s.acceptance.includes("journal_row")) out.push(`${s.id}:product_needs_journal`);
    if (s.product?.versioned && !s.acceptance.includes("file_version")) out.push(`${s.id}:versioned_needs_file_version`);
    if (s.agent.executor && lookup) {
      const reg = lookup(s.agent.executor);
      if (!reg) out.push(`${s.id}:executor_unknown`);
      else {
        if (reg.group !== s.agent.group) out.push(`${s.id}:executor_group_mismatch`);
        if (reg.risk !== s.risk) out.push(`${s.id}:risk_mismatch`);
      }
    }
  }
  if (p.repair_of && p.repair_of.round > p.limits.max_repairs) out.push("repair_round_over_limit");
  return out;
}

/** băm ổn định (khoá xếp thứ tự) — `plan_ref.hash` của job */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export function planHash(p: Plan): string {
  return `sha256:${createHash("sha256").update(stableStringify(p)).digest("hex")}`;
}

// ───────────────────────────── job-contract@1.1 ─────────────────────────────

export const jobContractV11Schema = z
  .object({
    contract: z.literal(JOB_CONTRACT_V11),
    job_id: jobId,
    idempotency_key: ref64,
    tenant_ref: z.string().max(40),
    owner_user_ref: ref64,
    /** = owner_user_ref khi chủ tự nhờ; nhân sự nhờ ⇒ identity của nhân sự (identity@1) */
    identity_ref: ref64,
    actor: z.object({ type: z.enum(["user", "system"]), ref: z.string().max(64) }).strict(),
    origin: z.object({ surface: z.enum(SURFACES_V11), account_id: z.string().max(64).default(""), turn_id: z.string().max(120).default("") }).strict(),
    skill: z.object({ id: z.string().min(1).max(80), version: z.number().int().min(0), hash: z.string().max(80) }).strict(),
    /** job sinh từ plan@1 (null khi từ skill / lịch) */
    plan_ref: z.object({ plan_id: planId, hash: sha, round: z.number().int().min(0).max(PLAN_MAX_REPAIRS) }).strict().nullable(),
    steps: z
      .array(
        z
          .object({
            step_id: stepId,
            position: z.number().int().min(1).max(PLAN_MAX_STEPS),
            executor: executorId.nullable(),
            group: groupId,
            depends_on: z.array(stepId).max(PLAN_MAX_STEPS - 1),
            side_effect: z.enum(["read", "draft", "external_send", "money"]),
            risk: z.enum(RISKS),
            review: z.boolean(),
            product_kind: z.enum(PRODUCT_KINDS).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(PLAN_MAX_STEPS),
    inputs: z.record(z.string().max(40), z.unknown()).default({}),
    execution_policy: z
      .object({
        allowed_executors: z.array(executorId).min(1).max(40),
        approvals: z.array(stepId).max(20).default([]),
        deadline_s: z.number().int().min(10).max(86_400).default(900),
        max_repairs: z.number().int().min(0).max(PLAN_MAX_REPAIRS).default(PLAN_MAX_REPAIRS),
        /** báo từng bước vào chat + gửi link Quest Map khi job bắt đầu chạy nền (D125-9) */
        report: z.object({ per_step: z.boolean(), quest_link: z.boolean() }).strict(),
      })
      .strict(),
    acceptance: z.array(z.object({ step: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), need: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/) }).strict()).max(40),
  })
  .strict();
export type JobContractV11 = z.infer<typeof jobContractV11Schema>;

const SIDE_OF: Record<Risk, JobContractV11["steps"][number]["side_effect"]> = { R0: "read", R1: "draft", R2: "external_send", R3: "money" };

/** job phải là ĐÚNG kế hoạch đã kiểm: cùng bước, cùng thứ tự, cùng duyệt, cùng nghiệm thu */
export function jobMatchesPlan(j: JobContractV11, p: Plan): string[] {
  const out: string[] = [];
  if (!j.plan_ref || j.plan_ref.plan_id !== p.plan_id) return ["plan_ref_mismatch"];
  if (j.plan_ref.hash !== planHash(p)) out.push("plan_hash_mismatch");
  if (j.identity_ref !== p.identity_ref) out.push("identity_mismatch");
  if (j.steps.length !== p.steps.length) out.push("step_count_mismatch");
  p.steps.forEach((s, i) => {
    const js = j.steps[i];
    if (!js || js.step_id !== s.id) return void out.push(`${s.id}:step_order_mismatch`);
    if (js.position !== s.n) out.push(`${s.id}:position_mismatch`);
    if ((js.executor ?? undefined) !== s.agent.executor) out.push(`${s.id}:executor_mismatch`);
    if (js.executor && !j.execution_policy.allowed_executors.includes(js.executor)) out.push(`${s.id}:executor_not_allowed`);
    if (js.group !== s.agent.group || js.risk !== s.risk || js.review !== s.review || js.side_effect !== SIDE_OF[s.risk]) out.push(`${s.id}:step_fields_mismatch`);
    if ((js.product_kind ?? undefined) !== s.product?.kind) out.push(`${s.id}:product_mismatch`);
    if (js.depends_on.join(",") !== s.depends_on.join(",")) out.push(`${s.id}:depends_mismatch`);
    if ((s.approval === "owner") !== j.execution_policy.approvals.includes(s.id)) out.push(`${s.id}:approval_mismatch`);
    const acc = j.acceptance.filter((a) => a.step === s.id).map((a) => a.need).sort().join(",");
    if (acc !== [...s.acceptance].sort().join(",")) out.push(`${s.id}:acceptance_mismatch`);
  });
  if (!j.acceptance.some((a) => a.step === "assemble" && a.need === "review_pass")) out.push("assemble_review_missing");
  if (j.execution_policy.max_repairs !== p.limits.max_repairs) out.push("max_repairs_mismatch");
  return out;
}

// ───────────────────────────── step-output@1 ─────────────────────────────

export const stepOutputSchema = z
  .object({
    contract: z.enum([STEP_OUTPUT_CONTRACT, STEP_OUTPUT_CONTRACT_V11]),
    job_id: jobId,
    step_id: stepId,
    attempt: z.number().int().min(1).max(20),
    /** 1.1.0: structured result handed to the next link (PC-3) — sources of a research step, sections of a document… */
    data: z.record(z.string().max(40), z.unknown()).optional(),
    /** 1.1.0: context level of the input envelope (C0–C4) + the code gate of this output (PC-4/PC-7/PC-8) */
    chain: z.object({ level: z.number().int().min(0).max(4), gate: z.array(z.string().regex(/^[a-z_]{3,40}$/)).max(8) }).strict().optional(),
    /** lời trợ lý con TỰ BÁO — không bao giờ tự thành "xong"; trạng thái thật do mã suy (progressState) */
    status: z.enum(["ok", "partial", "failed", "blocked"]),
    artifact_ref: typedRef.nullable(),
    artifact: z
      .object({ kind: z.enum(PRODUCT_KINDS), title: z.string().max(120), version: z.number().int().min(1).optional(), url: z.string().regex(/^https:\/\/[^\s]{4,300}$/).optional() })
      .strict()
      .nullable(),
    evidence_ref: z.array(typedRef).max(6),
    /** chuyển cho bước sau (bản rút gọn, không toàn văn — doc 122 §6.2) */
    summary: z.string().max(1500),
    out_key: assetKey.nullable(),
    error_code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable(),
    usage: z.object({ tokens_in: z.number().int().min(0), tokens_out: z.number().int().min(0), ms: z.number().int().min(0) }).strict(),
    at: isoTime,
  })
  .strict();
export type StepOutput = z.infer<typeof stepOutputSchema>;

export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
export const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
export const TOKEN_RE = /\b(?:EAA[A-Za-z0-9]{20,}|ya29\.[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20,}|Bearer\s+\S{16,})/;
const piiIn = (s: string): string[] => [EMAIL_RE.test(s) ? "email" : "", PHONE_RE.test(s) ? "phone" : "", TOKEN_RE.test(s) ? "token" : ""].filter(Boolean);

export function stepOutputProblems(o: StepOutput): string[] {
  const out: string[] = [];
  if (o.status === "ok" && !o.artifact_ref && !o.summary.trim()) out.push("ok_without_result");
  if ((o.data !== undefined || o.chain !== undefined) !== (o.contract === STEP_OUTPUT_CONTRACT_V11)) out.push("data_contract_mismatch");
  if (o.data !== undefined && JSON.stringify(o.data).length > 16_000) out.push("data_too_large");
  if ((o.status === "failed" || o.status === "blocked") && !o.error_code) out.push("error_code_required");
  if (o.artifact && !o.artifact_ref) out.push("artifact_without_ref");
  if (o.artifact?.version && !o.artifact_ref?.startsWith("fv:")) out.push("version_needs_fv_ref");
  if (o.artifact?.version && !o.artifact_ref?.endsWith(`:v${o.artifact.version}`)) out.push("version_ref_mismatch");
  for (const k of piiIn(o.summary)) out.push(`summary_has_${k}`);
  for (const r of o.evidence_ref) for (const k of piiIn(r)) if (!(k === "phone" && TYPED_ID_RE.test(r))) out.push(`evidence_has_${k}`);
  return out;
}

/** loại bằng chứng mà một tham chiếu chứng minh (để `evaluateJob` so với dòng nghiệm thu) */
export function evidenceKindOf(ref: string): EvidenceNeed | null {
  const p = ref.slice(0, ref.indexOf(":"));
  return ({ journal: "journal_row", fv: "file_version", rvw: "review_pass", apv: "approval", receipt: "delivery_receipt", fb_post: "post_link", sources: "sources", tool: "tool_receipt" } as Record<string, EvidenceNeed>)[p] ?? null;
}

// ───────────────────────────── review@1 ─────────────────────────────

// ───────────────────────────── gate (cổng chủ, Q1.7 C1) ─────────────────────────────
// [2026-10-21 10:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 (D125-16/17, doc 30 §4.1) — a step that waits for its OWNER (review asked a decision,
// or the job needs information only the owner has). One open gate per job (the job is `waiting_approval`, Q125-10). R-ASK-SUGGEST: option 1 = the
// suggestion, default = 1, 0 = cancel. Stored in the step's checkpoint (no table). Mirrors the site's normalize_gate (job-event@1.2.0).
// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB2 (D127-18, doc 59 RF-2) — + `continue`: a step broke (tech / data) and the owner picks how to go on
// [2026-10-24 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — + `start`: the ONE confirm card of a multi-step job, on its first step before anything runs ("ok" = run the chain; 15 min unanswered ⇒ never runs)
export const GATE_KINDS = ["approve", "decide", "info", "continue", "start"] as const;
export const GATE_ANSWER_BY = ["owner", "staff", "default", "timeout"] as const;
export const askId = z.string().regex(/^ask_[0-9A-Za-z_.-]{3,120}$/);
export const gateSchema = z
  .object({
    ask_id: askId,
    kind: z.enum(GATE_KINDS),
    step_id: stepId,
    question: z.string().min(1).max(400),
    options: z.array(z.object({ n: z.number().int().min(0).max(9), label: z.string().min(1).max(80) }).strict()).min(1).max(4),
    default: z.number().int().min(0).max(9).nullable(),
    asked_at: isoTime,
    expires_at: isoTime,
    /** the person the question is addressed to, by name (Q125-16) */
    to: z.string().max(60),
    reminded_at: isoTime.nullable(),
    /** owner messages gathered while the gate is open (Q125-11 — 20 s window) */
    answers: z.array(z.object({ at: isoTime, text: z.string().min(1).max(500) }).strict()).max(10),
    resolved: z.object({ n: z.number().int().min(0).max(9).nullable(), text: z.string().max(1500), by: z.enum(GATE_ANSWER_BY), at: isoTime }).strict().nullable(),
    /** the runner already used `resolved` (a fix round started) */
    applied: z.boolean(),
  })
  .strict();
export type Gate = z.infer<typeof gateSchema>;

/** [2026-10-20 01:05 AM Johnny Chu - Chu Hoàng Anh] Q1 — the checkpoint stored in `assistant_job_steps.output_json`: the step's latest step-output@1 + its review@1 rounds (Quest Map reads both). Q1.7: + the step's owner gate */
export type StepCheckpoint = { output: StepOutput; reviews: Review[]; gate?: Gate; /** S127-FB2: the broken step's continuation record (doc 59 §5.2) */ continuation?: Continuation };

// ───────────────────────────── continuation@1 (PHASE-0.127 S127-FB2, doc 59 §5.2) ─────────────────────────────
// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] D127-18 (R-FALLBACK-CONTINUITY) — a step broke at N: what is DONE (with something to show), what is still to do, and ONE
// question with a suggested option (R-ASK-SUGGEST) so the rest can run as a normal chat turn (`continue_single`) or as a new job that continues this one.
// Stored in the broken step's checkpoint next to its `continue` gate (no table). Counts, codes and short texts only — never the owner's words.
export const CONTINUATION_CONTRACT = "continuation@1.0.0";
export const CONTINUATION_REASONS = ["ask_needed", "tech", "permission"] as const;
export const CONTINUATION_CODES = ["budget_exceeded", "deadline", "step_failed", "step_error", "rate_limited", "runner_stuck", "context_insufficient", "llm_error", "tenant_circuit_open", "field_missing", "money_needs_owner"] as const;
export const CONTINUATION_RESOLVED_BY = ["owner", "staff", "timeout", "superseded"] as const;
export const CONTINUATION_OPEN_MS = 24 * 3_600_000; // Q-FB-3: "làm tiếp" still works 24 h after the 15-minute wait ended
const contOption = z.object({ n: z.number().int().min(0).max(9), label: z.string().min(1).max(80), tool_hint: z.string().max(60).nullable(), default: z.boolean() }).strict();
export const continuationSchema = z
  .object({
    contract: z.literal(CONTINUATION_CONTRACT),
    job_id: jobId,
    step_id: stepId,
    n: z.number().int().min(1).max(PLAN_MAX_STEPS),
    reason: z.enum(CONTINUATION_REASONS),
    code: z.enum(CONTINUATION_CODES),
    /** steps finished before the break — each with something to show (RF-1) */
    done: z.array(z.object({ step_id: stepId, n: z.number().int().min(1), say: z.string().min(1).max(300), artifact_ref: typedRef.nullable() }).strict()).max(PLAN_MAX_STEPS),
    /** the broken step first, then the rest, in plan order */
    pending: z.array(z.object({ step_id: stepId, n: z.number().int().min(1), goal: z.string().min(1).max(200), group: groupId, executor: executorId.nullable(), tool_hint: z.string().max(60).nullable() }).strict()).min(1).max(PLAN_MAX_STEPS),
    question: z.object({ text: z.string().min(1).max(400), options: z.array(contOption).min(1).max(4) }).strict(),
    field: z.object({ name: z.string().min(1).max(40), suggest: z.string().max(80) }).strict().nullable(),
    opened_at: isoTime,
    expires_at: isoTime,
    resolved: z.object({ n: z.number().int().min(0).max(9).nullable(), at: isoTime, by: z.enum(CONTINUATION_RESOLVED_BY) }).strict().nullable(),
  })
  .strict();
export type Continuation = z.infer<typeof continuationSchema>;

/** the rules a continuation must keep besides the schema (doc 59 §5.2) */
export function continuationProblems(c: Continuation): string[] {
  const out: string[] = [];
  if (!c.question.options[0]?.default || c.question.options[0].n !== 1) out.push("suggestion_not_first");
  if (c.question.options.filter((o) => o.default).length !== 1) out.push("default_count");
  if (c.reason === "permission" && c.question.options.some((o) => o.n !== 0 && o.n !== 1)) out.push("permission_options");
  if (c.reason === "ask_needed" && !c.field) out.push("ask_without_field");
  if (c.pending[0]?.step_id !== c.step_id) out.push("pending_not_broken_first");
  if (Date.parse(c.expires_at) <= Date.parse(c.opened_at)) out.push("expires_before_open");
  if (c.reason === "tech" && !c.question.options[0]?.tool_hint) out.push("tech_without_tool");
  return out;
}

export const reviewSchema = z
  .object({
    contract: z.enum([REVIEW_CONTRACT, REVIEW_CONTRACT_V11]),
    review_id: z.string().regex(/^rvw_[0-9A-Za-z_]{6,40}$/),
    job_id: jobId,
    /** bước có sản phẩm, hoặc `assemble` (một lần trước khi ghép) */
    target: z.object({ step_id: stepId, artifact_ref: typedRef.nullable(), version: z.number().int().min(1).nullable() }).strict(),
    round: z.number().int().min(1).max(REVIEW_MAX_ROUNDS),
    model: z.object({ purpose: z.literal("review"), name: z.string().max(80) }).strict(),
    checks: z.array(z.object({ id: assetKey, ask: z.string().min(1).max(160), result: z.enum(["pass", "fail", "unsure"]), note: z.string().max(240) }).strict()).min(1).max(8),
    verdict: z.enum(["pass", "fix", "replan", "ask_owner", "unsure"]),
    fixes: z
      .array(
        z
          .object({
            kind: z.enum(["revise_file", "rerun_step", "add_step", "swap_executor"]),
            step_id: stepId.nullable(),
            /** revise_file: ĐÚNG MỘT file (R-FILE-VERSION — sửa từng file, mỗi lần ra v<n+1>) */
            artifact_ref: typedRef.nullable(),
            executor: executorId.nullable(),
            group: groupId.nullable(),
            instruction: z.string().min(1).max(300),
          })
          .strict(),
      )
      .max(4),
    at: isoTime,
  })
  .strict();
export type Review = z.infer<typeof reviewSchema>;

export function reviewProblems(r: Review, job?: Pick<JobContractV11, "steps">): string[] {
  const out: string[] = [];
  const fails = r.checks.filter((c) => c.result === "fail").length;
  if (r.verdict === "pass" && (fails > 0 || r.fixes.length > 0)) out.push("pass_with_fail");
  // S127-B13: `unsure` only in 1.1.0, never with a fix, always with at least one unsure check
  if (r.verdict === "unsure" && (r.contract !== REVIEW_CONTRACT_V11 || r.fixes.length > 0 || !r.checks.some((c) => c.result === "unsure"))) out.push("unsure_malformed");
  if (r.verdict === "fix" && (r.fixes.length === 0 || r.fixes.some((f) => f.kind !== "revise_file" && f.kind !== "rerun_step"))) out.push("fix_needs_revise_or_rerun");
  if (r.verdict === "replan" && !r.fixes.some((f) => f.kind === "add_step" || f.kind === "swap_executor")) out.push("replan_needs_step_change");
  if (r.round === REVIEW_MAX_ROUNDS && (r.verdict === "fix" || r.verdict === "replan")) out.push("last_round_must_pass_or_ask_owner");
  const files = new Set<string>();
  for (const f of r.fixes) {
    if (f.kind === "revise_file") {
      if (!f.artifact_ref?.startsWith("fv:")) out.push("revise_file_needs_one_fv_ref");
      else if (files.has(f.artifact_ref)) out.push("revise_file_duplicate");
      else files.add(f.artifact_ref);
    }
    if (f.kind === "add_step" && !f.group) out.push("add_step_needs_group");
    if (f.kind === "swap_executor" && (!f.executor || !f.step_id)) out.push("swap_needs_step_and_executor");
  }
  if (r.target.version && !r.target.artifact_ref?.endsWith(`:v${r.target.version}`)) out.push("target_version_mismatch");
  if (job && r.target.step_id !== "assemble") {
    const s = job.steps.find((x) => x.step_id === r.target.step_id);
    if (!s) out.push("target_step_unknown");
    else if (!s.review) out.push("review_not_allowed_on_step");
  }
  return out;
}

// ───────────────────────────── tiến độ thật + quest-view@1 ─────────────────────────────

/** 6 trạng thái người xem thấy — suy từ dòng bước (status, bằng chứng, soát), không từ lời trợ lý con */
export const PROGRESS_STATES = ["pending", "running", "reviewing", "done", "blocked", "failed"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];
export type ProgressReason = "" | "reconcile" | "verify" | "evidence" | "review" | "approval" | "permission" | "retry_wait" | "owner" | "skipped" | "unverified";

export function progressState(s: { status: StepStatus; review: boolean; review_verdict: Review["verdict"] | null; unmet: number }): { state: ProgressState; reason: ProgressReason } {
  switch (s.status) {
    case "pending":
      return { state: "pending", reason: "" };
    case "running":
      return { state: "running", reason: "" };
    case "unknown":
      return { state: "running", reason: "reconcile" };
    case "submitted_unverified":
      // S127-B13: the reviewer could not judge ⇒ the step is finished but NOT verified (the job ends partial with a stated limitation)
      if (s.review && s.review_verdict === "unsure") return { state: "done", reason: "unverified" };
      return { state: "reviewing", reason: "verify" };
    case "waiting_approval":
      return { state: "blocked", reason: "approval" };
    case "blocked_permission":
      return { state: "blocked", reason: "permission" };
    case "retryable_failed":
      return { state: "blocked", reason: "retry_wait" };
    case "failed":
      return { state: "failed", reason: "" };
    case "skipped":
      return { state: "done", reason: "skipped" };
    case "completed_verified":
      // [2026-10-24 05:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK) — a step is completed_verified with an `ask_owner` review only once that doubt was ACCEPTED
      // (by default now, by the owner before; while a question was open the step was waiting_approval) ⇒ finished, openly without the review proof, like S127-B13
      if (s.review && s.review_verdict === "ask_owner") return { state: "done", reason: "unverified" };
      if (s.review && s.review_verdict !== "pass") return { state: "reviewing", reason: "review" };
      if (s.unmet > 0) return { state: "reviewing", reason: "evidence" };
      return { state: "done", reason: "" };
  }
}

const nodeSchema = z
  .object({
    step_id: stepId,
    n: z.number().int().min(1).max(PLAN_MAX_STEPS),
    label: z.string().min(1).max(120),
    group: groupId,
    executor: executorId.nullable(),
    depends_on: z.array(stepId).max(PLAN_MAX_STEPS - 1),
    step_status: z.enum(STEP_STATUSES),
    /** = bước có review trong job (sản phẩm còn sửa được) */
    needs_review: z.boolean(),
    state: z.enum(PROGRESS_STATES),
    reason: z.string().max(24),
    attempts: z.number().int().min(0),
    artifact: z.object({ kind: z.enum(PRODUCT_KINDS), title: z.string().max(120), ref: typedRef, version: z.number().int().min(1).nullable(), url: z.string().regex(/^https:\/\/[^\s]{4,300}$/).nullable() }).strict().nullable(),
    /** ba điều kiện "xong" (artifact + evidence + acceptance) — chỉ mã đặt */
    checks: z.object({ artifact: z.boolean(), evidence: z.boolean(), acceptance: z.boolean() }).strict(),
    review: z.object({ round: z.number().int().min(1).max(REVIEW_MAX_ROUNDS), verdict: z.enum(["pass", "fix", "replan", "ask_owner", "unsure"]) }).strict().nullable(),
    ms: z.number().int().min(0),
    tokens: z.number().int().min(0),
    /** 1.3.0 ([2026-10-21 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B7): the model of the last attempt + one brief line per attempt (≤ 5) from link-trace@1 */
    model: z.string().max(80).optional(),
    /** 1.3.0: why the step stopped / was skipped (e.g. owner_skip, context_insufficient) — the Map offers "Làm lại" on it */
    error_code: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
    trace: z
      .array(z.object({ attempt: z.number().int().min(1), level: z.number().int().min(0).max(4), gate: z.enum(["pass", "fail", "skip"]), verdict: z.string().max(12).nullable(), ms: z.number().int().min(0), in: z.number().int().min(0), out: z.number().int().min(0) }).strict())
      .max(5)
      .optional(),
    /** 1.4.0: the hand-off of a FINISHED step — byte for byte the `<ket_qua_buoc id buoc>` the next link reads (R-PROMPT-CHAIN PC-3), cut at QUEST_HANDOFF_MAX */
    handoff: z.string().min(1).max(QUEST_HANDOFF_MAX + 40).optional(),
    /** 1.6.0: the delegation pieces of the skill this step covers (code-matched at plan time, contract inputs.delegation) */
    pieces: z.array(z.string().regex(/^[a-z][a-z_]{1,29}$/)).min(1).max(8).optional(),
    /** 1.7.0: the five gate layers of the newest attempt (G1 schema · G2 quyền · G3 bằng chứng · G4 nghiệp vụ · G5 duyệt) */
    gates: z.array(z.object({ g: z.enum(["G1", "G2", "G3", "G4", "G5"]), r: z.enum(["pass", "warn", "fail", "refuse", "wait", "skip"]), code: z.string().max(30).optional(), field: z.string().max(40).optional() }).strict()).length(5).optional(),
    /** 1.7.0: the worker role of the step (only next to gates) */
    worker: z.enum(QUEST_VIEW_WORKERS).optional(),
    // [2026-10-24 12:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (R-DISPATCH D-7/D-8) — 1.10.0: the road of the step (plan step `mode`; absent on plans made before 0.130 ⇒ the node renders as before),
    // why an agent step was given to a role (the first "no" of the four questions), and whether a direct step was escalated to the agent road after failing twice (D-9)
    mode: z.enum(["direct", "workflow", "agent"]).optional(),
    why: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).optional(),
    escalated: z.literal(true).optional(),
  })
  .strict();

export const questViewSchema = z
  .object({
    contract: z.enum([QUEST_VIEW_CONTRACT, QUEST_VIEW_CONTRACT_V11, QUEST_VIEW_CONTRACT_V12, QUEST_VIEW_CONTRACT_V13, QUEST_VIEW_CONTRACT_V14, QUEST_VIEW_CONTRACT_V15, QUEST_VIEW_CONTRACT_V16, QUEST_VIEW_CONTRACT_V17, QUEST_VIEW_CONTRACT_V18, QUEST_VIEW_CONTRACT_V19, QUEST_VIEW_CONTRACT_V110]),
    job_id: jobId,
    /** 1.9.0 (S127-FB6): the broken step and the owner's way on — counts and codes, never the owner's words */
    continuation: z
      .object({
        step_id: stepId,
        reason: z.enum(CONTINUATION_REASONS),
        code: z.enum(CONTINUATION_CODES),
        done: z.number().int().min(0).max(PLAN_MAX_STEPS),
        pending: z.number().int().min(1).max(PLAN_MAX_STEPS),
        question: z.object({ text: z.string().min(1).max(400), options: z.array(z.object({ n: z.number().int().min(0).max(9), label: z.string().min(1).max(80), tool_hint: z.string().max(60).nullable(), default: z.boolean() }).strict()).min(1).max(4) }).strict(),
        resolved: z.object({ n: z.number().int().min(0).max(9).nullable(), by: z.enum(CONTINUATION_RESOLVED_BY) }).strict().nullable(),
      })
      .strict()
      .optional(),
    /** 1.9.0 (S127-FB5): the job this one continues (its done products were handed to the planner) */
    continues_from: jobId.optional(),
    /** 1.5.0: the owner's feedback on the hand-over — `open` = the Map may still ask (window open, nothing given yet); verdicts only, never the words */
    feedback: z.object({ open: z.boolean(), open_until: isoTime, items: z.array(z.object({ verdict: z.enum(["up", "down", "fix"]), at: isoTime, source: z.enum(["zalo_reply", "map", "web"]) }).strict()).max(5) }).strict().optional(),
    /** 1.4.0: skill-probe@1 of the turn that opened the job — which skills were found, which was loaded, why one was dropped */
    skill_probe: skillProbeSchema.optional(),
    /** 1.7.0: the final structured result of the job (final-output@1) — schema and time only */
    final_output: z.object({ schema_id: z.string().regex(/^[a-z][a-z0-9_.-]{1,59}$/), at: isoTime }).strict().optional(),
    /** [2026-10-21 08:52 PM Johnny Chu - Chu Hoàng Anh] C3 (D125-19) 1.2.0: the live log (newest ≤ 20, words only) and whether the owner paused the job */
    log: z.array(z.object({ at: isoTime, step: stepId.nullable(), kind: z.enum(["step", "tool", "gate", "review", "owner", "info"]), text: z.string().min(1).max(200) }).strict()).max(20).optional(),
    paused: z.literal(true).optional(),
    /** 1.2.0: what the request left open (≤ 3) + the assumption in use / the owner answer (Q125-17) */
    asks: z.array(z.object({ id: z.string().regex(/^m[1-9]$/), q: z.string().min(1).max(160), suggest: z.string().min(1).max(160), answer: z.string().max(300).nullable() }).strict()).min(1).max(3).optional(),
    /** 1.2.0: the owner question that is open (the Map shows it on top; answers still go through Zalo in C1) */
    gate: z.object({ ask_id: askId, kind: z.enum(GATE_KINDS), step_id: stepId, question: z.string().min(1).max(400), options: z.array(z.object({ n: z.number().int().min(0).max(9), label: z.string().min(1).max(80) }).strict()).min(1).max(4), default: z.number().int().min(0).max(9).nullable(), to: z.string().max(60), expires_at: isoTime, answers: z.number().int().min(0).max(10) }).strict().optional(),
    /** 1.1.0: the skill the job follows — `version_ref` = `skill:<name>@v<n>` (the site maps it to its `KN-<id>@v<n>` when S126-K1 lands) */
    skill: z.object({ name: z.string().regex(SKILL_NAME_RE), version: z.number().int().min(0), version_ref: z.string().regex(/^(?:skill:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}|KN-[1-9]\d{0,11})@v\d{1,6}$/) }).strict().optional(), // 1.8.0: KN-<id>@v<n>
    /** = job.event_seq lúc chụp (site gấp theo seq như job-event@1) */
    seq: z.number().int().min(0),
    goal: z.string().min(1).max(200),
    status: z.enum(JOB_STATUSES),
    progress: z.object({ done: z.number().int().min(0), total: z.number().int().min(1), by_state: z.record(z.enum(PROGRESS_STATES), z.number().int().min(0)) }).strict(),
    nodes: z.array(nodeSchema).min(1).max(PLAN_MAX_STEPS),
    assemble: z.object({ state: z.enum(PROGRESS_STATES), review: z.object({ round: z.number().int().min(1).max(REVIEW_MAX_ROUNDS), verdict: z.enum(["pass", "fix", "replan", "ask_owner", "unsure"]) }).strict().nullable(), artifact_ref: typedRef.nullable() }).strict(),
    repairs: z.number().int().min(0).max(PLAN_MAX_REPAIRS),
    /** link mở Quest Map gửi vào chat khi job bắt đầu chạy nền: panel `jobs.quest` qua panel-link@1 (vé dùng một lần — KHÔNG nằm trong ảnh chụp) */
    link: z.object({ panel: z.literal("jobs.quest"), via: z.literal("panel-link@1") }).strict().nullable(),
    usage: z
      .object({
        tokens: z.number().int().min(0),
        llm_calls: z.number().int().min(0),
        /** 1.3.0: tokens per orchestration kind of THIS job (review = its review calls; work = its step turns) */
        by_kind: z.object({ router: z.number().int().min(0), plan: z.number().int().min(0), review: z.number().int().min(0), compact: z.number().int().min(0), assemble: z.number().int().min(0), work: z.number().int().min(0) }).partial().strict().optional(),
      })
      .strict(),
    updated_at: isoTime,
  })
  .strict();
export type QuestView = z.infer<typeof questViewSchema>;

export function questViewProblems(v: QuestView): string[] {
  const out: string[] = [];
  const ids = new Set(v.nodes.map((n) => n.step_id));
  if (v.progress.total !== v.nodes.length) out.push("total_mismatch");
  // the label says what the view carries: gate ⇒ 1.2.0 · skill (no gate) ⇒ 1.1.0 · neither ⇒ 1.0.0
  const v12 = !!(v.gate || v.asks || v.log || v.paused);
  // PHASE-0.127 S127-B7: traces / per-node model / usage by kind ⇒ 1.3.0 (a superset of 1.2: it may carry everything 1.2 carries)
  const v13 = v.nodes.some((n) => n.trace !== undefined || n.model !== undefined || n.error_code !== undefined) || v.usage.by_kind !== undefined;
  // 1.4.0: a hand-off on a node or a skill probe (superset of 1.3)
  const v14 = v.nodes.some((n) => n.handoff !== undefined) || v.skill_probe !== undefined;
  // 1.5.0: a feedback box (superset of 1.4), only on a finished job, never "open" once a verdict is stored
  const v15 = v.feedback !== undefined;
  if (v.feedback && !["completed_verified", "completed_partial"].includes(v.status)) out.push("feedback_before_done");
  if (v.feedback?.open && v.feedback.items.length > 0) out.push("feedback_open_after_answer");
  // 1.6.0: delegation pieces on a node (superset of 1.5)
  const v16 = v.nodes.some((n) => n.pieces !== undefined);
  // 1.7.0: gate ladder on a node or a final output (superset of 1.6); a worker only next to its gates; the ladder in G1…G5 order
  const v17 = v.nodes.some((n) => n.gates !== undefined) || v.final_output !== undefined;
  for (const n of v.nodes) {
    if (n.worker !== undefined && n.gates === undefined) out.push(`${n.step_id}:worker_without_gates`);
    if (n.gates && n.gates.map((x) => x.g).join() !== "G1,G2,G3,G4,G5") out.push(`${n.step_id}:gates_out_of_order`);
  }
  if (v.final_output && !["completed_verified", "completed_partial"].includes(v.status)) out.push("final_output_before_done");
  // 1.8.0: the skill's version_ref is the client's KN code (superset of 1.7)
  const v18 = !!v.skill?.version_ref.startsWith("KN-");
  // 1.9.0: a continuation or a continued-from job (superset of 1.8); an open continuation needs its gate on the view, and that gate is a `continue` one on the same step
  const v19 = v.continuation !== undefined || v.continues_from !== undefined;
  if (v.continuation && !v.continuation.resolved && (!v.gate || v.gate.kind !== "continue" || v.gate.step_id !== v.continuation.step_id)) out.push("continuation_without_gate");
  if (v.continuation && !v.continuation.question.options[0]?.default) out.push("continuation_suggestion_not_first");
  // [2026-10-24 12:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 — 1.10.0: a road on a node (superset of 1.9); why only on an agent node, escalated only on a node planned direct that now runs as agent
  const v110 = v.nodes.some((n) => n.mode !== undefined);
  for (const n of v.nodes) {
    if (n.why !== undefined && n.mode !== "agent") out.push(`${n.step_id}:why_not_agent`);
    if (n.escalated && n.mode !== "direct") out.push(`${n.step_id}:escalated_not_direct`);
    if ((n.why !== undefined || n.escalated) && n.mode === undefined) out.push(`${n.step_id}:dispatch_without_mode`);
  }
  const want = v110 ? QUEST_VIEW_CONTRACT_V110 : v19 ? QUEST_VIEW_CONTRACT_V19 : v18 ? QUEST_VIEW_CONTRACT_V18 : v17 ? QUEST_VIEW_CONTRACT_V17 : v16 ? QUEST_VIEW_CONTRACT_V16 : v15 ? QUEST_VIEW_CONTRACT_V15 : v14 ? QUEST_VIEW_CONTRACT_V14 : v13 ? QUEST_VIEW_CONTRACT_V13 : v12 ? QUEST_VIEW_CONTRACT_V12 : v.skill ? QUEST_VIEW_CONTRACT_V11 : QUEST_VIEW_CONTRACT;
  if (v.contract !== want) out.push(v110 || v.contract === QUEST_VIEW_CONTRACT_V110 ? "dispatch_contract_mismatch" : v19 || v.contract === QUEST_VIEW_CONTRACT_V19 ? "continuation_contract_mismatch" : v18 || v.contract === QUEST_VIEW_CONTRACT_V18 ? "skill_ref_contract_mismatch" : v17 || v.contract === QUEST_VIEW_CONTRACT_V17 ? "gate_ladder_contract_mismatch" : v16 || v.contract === QUEST_VIEW_CONTRACT_V16 ? "delegation_contract_mismatch" : v15 || v.contract === QUEST_VIEW_CONTRACT_V15 ? "feedback_contract_mismatch" : v14 || v.contract === QUEST_VIEW_CONTRACT_V14 ? "handoff_contract_mismatch" : v13 || v.contract === QUEST_VIEW_CONTRACT_V13 ? "trace_contract_mismatch" : v12 || v.contract === QUEST_VIEW_CONTRACT_V12 ? "gate_contract_mismatch" : "skill_contract_mismatch");
  for (const n of v.nodes) if (n.handoff !== undefined && n.state !== "done") out.push(`${n.step_id}:handoff_before_done`);
  if (v.gate && !v.nodes.some((n) => n.step_id === v.gate!.step_id)) out.push("gate_step_unknown");
  if (v.gate && v.gate.default !== null && !v.gate.options.some((o) => o.n === v.gate!.default)) out.push("gate_default_not_an_option");
  if (v.skill && !(v18 ? v.skill.version_ref.endsWith(`@v${v.skill.version}`) : v.skill.version_ref === `skill:${v.skill.name}@v${v.skill.version}`)) out.push("skill_version_ref_mismatch");
  // 1.8.0: a KN ref comes from the probe of the turn that opened the job — never invented
  if (v18 && v.skill_probe?.loaded?.name === v.skill!.name && v.skill_probe.loaded.ref !== v.skill!.version_ref) out.push("skill_ref_not_probe");
  const count = (st: ProgressState) => v.nodes.filter((n) => n.state === st).length;
  if (v.progress.done !== count("done")) out.push("done_mismatch");
  for (const st of PROGRESS_STATES) if ((v.progress.by_state[st] ?? 0) !== count(st)) out.push(`by_state_${st}_mismatch`);
  for (const n of v.nodes) {
    for (const d of n.depends_on) if (!ids.has(d)) out.push(`${n.step_id}:dep_unknown`);
    if (!n.needs_review && n.review) out.push(`${n.step_id}:review_not_allowed_on_step`);
    const derived = progressState({ status: n.step_status, review: n.needs_review, review_verdict: n.review?.verdict ?? null, unmet: n.checks.evidence && n.checks.acceptance ? 0 : 1 });
    if (derived.state !== n.state) out.push(`${n.step_id}:state_not_derived`);
    if (n.state === "done" && n.reason !== "skipped" && n.reason !== "unverified" && !(n.checks.evidence && n.checks.acceptance)) out.push(`${n.step_id}:done_without_evidence`); // S127-B13: "unverified" = done, openly without the review proof
    if (n.checks.artifact !== (n.artifact !== null)) out.push(`${n.step_id}:artifact_check_mismatch`);
    if (n.state === "running" || n.state === "done") {
      const blockedDep = n.depends_on.some((d) => v.nodes.find((x) => x.step_id === d)?.state !== "done");
      if (blockedDep) out.push(`${n.step_id}:ran_before_dependency`);
    }
  }
  if (v.status === "completed_verified" && (count("done") !== v.nodes.length || v.assemble.state !== "done" || v.assemble.review?.verdict !== "pass")) out.push("verified_but_not_all_done");
  return out;
}

// ───────────────────────────── identity@1 ─────────────────────────────

export const identitySchema = z
  .object({
    contract: z.literal(IDENTITY_CONTRACT),
    /** = user_ref của user-workspace@1 / owner_user_ref của sổ token (băm WP user) — không mã mới */
    identity_ref: ref64,
    tenant_ref: z.string().max(40),
    /** khách KHÔNG ở đây: khách theo contact-identity@1 (R-CONTACT-ID) */
    kind: z.enum(["owner", "staff"]),
    person_ref: z.string().regex(/^p:[0-9a-f]{16}$/).nullable(),
    label: z.string().min(1).max(40),
    /** tay cầm kênh: băm `h:` 16 hex như contact-ref.ts — không UID / PSID / số thô */
    handles: z
      .array(
        z
          .object({
            channel: z.enum(["zalo", "messenger", "telegram", "web"]),
            ref: z.string().regex(/^h:[0-9a-f]{16}$/),
            account_id: z.string().max(64),
            verified_by: z.enum(["owner_uid_claim", "oauth", "panel_session", "site_login"]),
            since: isoTime,
          })
          .strict(),
      )
      .min(1)
      .max(12),
    rev: z.number().int().min(1),
    updated_at: isoTime,
  })
  .strict();
export type Identity = z.infer<typeof identitySchema>;

export function identityProblems(i: Identity): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const h of i.handles) {
    const k = `${h.channel}|${h.ref}`;
    if (seen.has(k)) out.push("duplicate_handle");
    seen.add(k);
  }
  for (const k of piiIn(i.label)) out.push(`label_has_${k}`);
  return out;
}

export type { JobStatus };
