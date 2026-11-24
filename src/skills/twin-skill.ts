// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import type { Executor } from "../executors/executor-registry.js";
import { findPersonalKey } from "../brain-core/identity/user-workspace.js";

/**
 * PHASE-0.117 S117-K1 (doc 20 §2) — `twin-skill@1`: the NEXT version of `skill-plan@1` (D117-1, one contract, not a parallel one).
 * A skill whose steps name EXECUTORS (not free tool names), with inputs, connectors, an approval policy and the evidence each step must leave.
 *
 * Pure module (no DB, no network, no model). `twinSkillCheck()` is the deterministic validator the Editor and the cell both run before a
 * skill is published or a Job is built from it (R-SKILL-1…11). It never ADDS rights: unknown executors are errors, and the only thing it
 * changes on its own is the approval list — every R2 / R3 step is added to `policy.approvals` (R-SKILL-6: cannot be removed by the author).
 */
// [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1 — new file.

export const TWIN_SKILL_CONTRACT = "twin-skill@1.0.0";
export const TWIN_SKILL_STEPS_MAX = 30; // = SKILL_STEPS_MAX of skill-plan@1
export const EACH_MAX = 20;

const stepId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const executorId = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}$/);

const stepSchema = z
  .object({
    id: stepId,
    executor: executorId,
    /** symbolic reference to an EARLIER step's output — never an expression (R-SKILL-7) */
    input_from: stepId.optional(),
    /** literal / `$inputs.<name>` values only */
    input: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
    each: z.boolean().optional(),
    max_each: z.number().int().min(1).max(EACH_MAX).optional(),
    verify_of: stepId.optional(),
    /** R-SKILL-11: a write names the column it dedupes on */
    dedupe_by: z.enum(["source_ref", "record_id"]).optional(),
    /** reply.compose: fixed, versioned template (R-SKILL-9) */
    template: z.string().regex(/^[a-z][a-z0-9_]{1,40}_v[0-9]{1,3}$/).optional(),
    binding: z.string().max(80).optional(),
    output_schema: z.string().max(80).optional(),
    /** R-SKILL-10: recipient is chosen at approval (from a suggestion step) or a contact ref the owner set — never parsed from content */
    to: z.union([z.object({ pick_at_approval: stepId }).strict(), z.object({ contact_ref: z.string().regex(/^contact:[A-Za-z0-9_-]{4,80}$/) }).strict()]).optional(),
  })
  .strict();

export const twinSkillSchema = z
  .object({
    contract: z.literal(TWIN_SKILL_CONTRACT),
    skill_id: z.string().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
    name: z.string().min(1).max(120),
    version: z.number().int().min(1),
    body_hash: z.string().regex(/^[0-9a-f]{16}$/),
    owner: z.object({ user_ref: z.string().regex(/^[0-9a-f]{64}$/), visibility: z.enum(["private", "shop"]) }).strict(),
    status: z.enum(["draft", "approved", "disabled"]),
    intent: z.object({ examples: z.array(z.string().min(1).max(200)).max(10) }).strict(),
    inputs: z
      .object({ required: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(20), defaults: z.record(z.string(), z.union([z.string().max(300), z.number(), z.boolean()])).default({}) })
      .strict(),
    connectors: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9_]*$/), executors: z.array(executorId).max(30) }).strict()).max(10),
    steps: z.array(stepSchema).min(1).max(TWIN_SKILL_STEPS_MAX),
    policy: z
      .object({
        approvals: z.array(stepId).max(TWIN_SKILL_STEPS_MAX).default([]),
        auto_r1: z.boolean().default(false),
        require_verified_before: z.record(stepId, stepId).default({}),
        max_steps: z.number().int().min(1).max(TWIN_SKILL_STEPS_MAX).default(20),
      })
      .strict(),
    result: z.object({ outputs: z.array(z.string().max(40)).max(20), evidence: z.record(stepId, z.string().max(40)).default({}) }).strict(),
    notebook: z.object({ on_verified: z.boolean(), scope: z.enum(["personal", "business_kb"]) }).strict().optional(),
    compiled: z.object({ by: z.enum(["rules", "model"]), unresolved: z.array(z.string().max(120)).max(30), est_steps: z.number().int().min(0).max(TWIN_SKILL_STEPS_MAX) }).strict().optional(),
  })
  .strict();

export type TwinSkill = z.infer<typeof twinSkillSchema>;
export type TwinStep = z.infer<typeof stepSchema>;

export type SkillIssue = { code: string; step?: string; message: string };
export type SkillCheck = { ok: boolean; errors: SkillIssue[]; warnings: SkillIssue[]; skill: TwinSkill | null };

const SEND_EFFECTS = new Set(["external_send", "publish"]);
/** connectors whose R1 writes land in a store the owner reads back (sheet, notebook, journal) — these dedupe and are verified before a send */
const STORE_CONNECTORS = new Set(["sheets", "notebook", "journal"]);
const isStoreWrite = (e: Executor | undefined): boolean => !!e && e.risk === "R1" && e.side_effect === "draft" && STORE_CONNECTORS.has(e.connector);
const rank = (r: string) => ["R0", "R1", "R2", "R3"].indexOf(r);

/**
 * Deterministic check of a skill against the executor registry (doc 20 §2.2). Returns the skill with `policy.approvals` completed
 * (every R2 / R3 step), never with anything else added. `ok` ⇔ no errors.
 */
export function twinSkillCheck(raw: unknown, registry: readonly Executor[]): SkillCheck {
  const parsed = twinSkillSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { ok: false, errors: [{ code: "schema", message: `${first?.path.join(".") || "(root)"}: ${first?.message ?? "không đúng hình dạng"}` }], warnings: [], skill: null };
  }
  const skill: TwinSkill = structuredClone(parsed.data);
  const errors: SkillIssue[] = [];
  const warnings: SkillIssue[] = [];
  const byId = new Map(registry.map((e) => [e.id, e]));
  const declared = new Set(skill.connectors.flatMap((c) => c.executors));

  const personal = findPersonalKey(skill.inputs.defaults);
  if (personal) errors.push({ code: "personal_value", message: `inputs.defaults chứa thông tin cá nhân (${personal}); người nhận phải là contact_ref hoặc chọn lúc duyệt` });
  if (skill.steps.length > skill.policy.max_steps) errors.push({ code: "too_many_steps", message: `${skill.steps.length} bước > max_steps ${skill.policy.max_steps}` });

  const seen = new Map<string, number>();
  skill.steps.forEach((s, i) => {
    if (seen.has(s.id)) errors.push({ code: "duplicate_step", step: s.id, message: "trùng id bước" });
    seen.set(s.id, i);
  });

  skill.steps.forEach((s, i) => {
    const ex = byId.get(s.executor);
    if (!ex) {
      errors.push({ code: "unknown_executor", step: s.id, message: `executor ${s.executor} không có trong registry (R-SKILL-3)` });
      return;
    }
    if (!declared.has(s.executor)) errors.push({ code: "undeclared_executor", step: s.id, message: `${s.executor} chưa khai trong connectors[].executors` });
    if (ex.status === "planned" || ex.status === "adapter_required") errors.push({ code: "executor_not_built", step: s.id, message: `${s.executor} đang ${ex.status}` });
    const before = (ref: string | undefined) => ref === undefined || (seen.has(ref) && (seen.get(ref) as number) < i);
    if (!before(s.input_from)) errors.push({ code: "input_from_order", step: s.id, message: `input_from ${s.input_from} phải là bước ĐỨNG TRƯỚC` });
    if (s.each && (rank(ex.risk) > 1 || !s.max_each)) errors.push({ code: "each_limit", step: s.id, message: "each chỉ cho bước R0 / R1 và phải có max_each ≤ 20" });
    if (s.verify_of !== undefined) {
      const target = skill.steps.find((x) => x.id === s.verify_of);
      const tEx = target ? byId.get(target.executor) : undefined;
      if (!before(s.verify_of) || !isStoreWrite(tEx)) errors.push({ code: "verify_of", step: s.id, message: "verify_of phải trỏ một bước GHI đứng trước" });
      if (ex.risk !== "R0" || (tEx && tEx.connector !== ex.connector)) errors.push({ code: "verify_executor", step: s.id, message: "bước xác minh phải là R0 cùng connector với bước ghi" });
    }
    if (isStoreWrite(ex) && !s.dedupe_by) {
      // writes into a store (sheets, notebook…): must say what they dedupe on (R-SKILL-11)
      errors.push({ code: "dedupe_missing", step: s.id, message: "bước ghi phải khai dedupe_by (source_ref | record_id)" });
    }
    if (SEND_EFFECTS.has(ex.side_effect)) {
      // R-SKILL-9: what goes out comes from a fixed template step; R-SKILL-10: recipient never parsed from content
      const src = s.input_from ? skill.steps.find((x) => x.id === s.input_from) : undefined;
      if (!src || src.executor !== "reply.compose") errors.push({ code: "send_source", step: s.id, message: "bước gửi phải lấy chữ từ bước reply.compose (mẫu cố định), không từ dữ liệu ngoài" });
      if (ex.side_effect === "external_send" && !s.to && !["fb.comment.reply", "zalo.message.reply"].includes(ex.id)) errors.push({ code: "recipient", step: s.id, message: "bước gửi phải có to: {pick_at_approval} hoặc {contact_ref}" });
      if (s.to && "pick_at_approval" in s.to && !before(s.to.pick_at_approval)) errors.push({ code: "recipient", step: s.id, message: "pick_at_approval phải trỏ bước gợi ý đứng trước" });
      // a send after a write needs the write verified first
      const lastWrite = skill.steps.slice(0, i).reverse().find((x) => isStoreWrite(byId.get(x.executor)));
      if (lastWrite && !skill.steps.slice(0, i).some((x) => x.verify_of === lastWrite.id)) errors.push({ code: "verify_before_send", step: s.id, message: `gửi sau bước ghi ${lastWrite.id} mà chưa có bước xác minh` });
    }
    if (s.executor === "reply.compose" && !s.template) errors.push({ code: "template", step: s.id, message: "reply.compose phải có template có phiên bản" });
    // R-SKILL-6: R2 / R3 are always approved — added, never removable
    if (rank(ex.risk) >= 2 && !skill.policy.approvals.includes(s.id)) {
      skill.policy.approvals.push(s.id);
      warnings.push({ code: "approval_added", step: s.id, message: `bước ${ex.risk} luôn cần xác nhận — đã thêm vào policy.approvals` });
    }
    if (ex.risk === "R3" && skill.policy.auto_r1 === true) warnings.push({ code: "auto_r1_ignored", step: s.id, message: "auto_r1 không áp cho R3" });
  });

  for (const a of skill.policy.approvals) if (!seen.has(a)) errors.push({ code: "approval_unknown", step: a, message: "policy.approvals trỏ bước không tồn tại" });
  return { ok: errors.length === 0, errors, warnings, skill };
}

/** Accept both contracts while `skill-plan@1` is still read (one version back, D117-1). */
export function skillContractOf(raw: unknown): "twin-skill@1" | "skill-plan@1" | "unknown" {
  const c = raw && typeof raw === "object" ? String((raw as { contract?: unknown }).contract ?? "") : "";
  if (c.startsWith("twin-skill@1")) return "twin-skill@1";
  if (c.startsWith("skill-plan@1")) return "skill-plan@1";
  return "unknown";
}
