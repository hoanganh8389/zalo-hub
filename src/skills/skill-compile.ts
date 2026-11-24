/**
 * Bizcity Central Brain - dịch lời dặn skill thành `skill-plan@1` (PHASE-0.101 S102-B9, doc 102 §6.9, D102-8).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * VIỆC NỀN ở cell, KHÔNG trong lượt chat (R-BCB-1): chủ bấm Lưu ở 📘 Skill ⇒ site gửi thân qua Hub ⇒ `requestSkillCompile` xếp hàng ⇒
 * ① luật cứng (luôn có) ⇒ ② MỘT lời gọi model theo tenant qua brain-core → Hub (purpose `skill_compile`, R-PROVIDER-FLOW) ⇒ ③ kiểm catalog ⇒
 * `skill_plans`. Model lỗi / hết trần ⇒ vẫn lưu kế hoạch luật cứng (`rules_only`), skill vẫn chạy như trước (model đọc thân).
 * Trần (§6.9): ≤ 1 lời gọi / lần dịch · ≤ 8 KB vào · ≤ 1.500 token ra · chỉ khi `body_hash` đổi · ≤ 30 lần dịch có model / ngày / tenant ·
 * ≤ 2 việc dịch cùng lúc toàn cell · khe lượt tenant lấy rồi nhả (không lấn sức trả lời khách) · usage về sổ Hub. Không ghi thân skill vào log.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — new file.

import { streamText, type LanguageModel } from "ai";
import { modelHieuLuc, resolveLanguageModel, type ModelOverride } from "../agent/llm-provider.js";
import { sumUsage } from "../brain-core/usage/read-usage.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";
import { createLogger } from "../shared/logger.js";
import { acquireTurnSlot } from "../tenant/tenant-quota.js";
import type { Executor } from "../executors/executor-registry.js";
import { getSkillPlan, upsertSkillPlan, type SkillPlanRow } from "./skill-plan-store.js";
import type { ExecutorReadiness } from "./skill-readiness.js";
import { buildTwinSkillDraft, buildTwinSkillPrompt, parseTwinSkillReply, twinSkillHints, type TwinSkillDraft } from "./twin-skill-compile.js";
import { buildSkillCompilePrompt, extractSkillRules, mergeSkillPlan, parseSkillCompileReply, skillBodyHash, SKILL_BODY_MAX, type SkillPlan } from "./skill-plan.js";

const log = createLogger("skill-compile");

export const SKILL_COMPILE_PER_DAY = 30;
export const SKILL_COMPILE_CONCURRENCY = 2;
export const SKILL_COMPILE_TIMEOUT_MS = 45_000;
const PURPOSE = "skill_compile";

export type SkillCompileInput = {
  tenantId: number;
  accountId: string;
  name: string;
  version: number;
  description: string;
  body: string;
  /** tên tool có thật (builtin cell + tool site trong cache tools/list) */
  catalog: readonly string[];
};

export type SkillCompileDeps = {
  model?: () => LanguageModel;
  recordUsage?: typeof recordSideCallUsage;
  getPlan?: typeof getSkillPlan;
  savePlan?: typeof upsertSkillPlan;
  slot?: (tenantId: number) => Promise<(() => void) | null>;
  now?: () => number;
};

// ── trần ngày (RAM, theo ngày UTC; khởi động lại ⇒ đếm lại — chấp nhận được cho bộ đệm dựng lại được) ──
const daily = new Map<number, { day: string; n: number }>();
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function skillCompileBudgetLeft(tenantId: number, nowMs = Date.now()): number {
  const d = daily.get(tenantId);
  return d && d.day === dayOf(nowMs) ? Math.max(0, SKILL_COMPILE_PER_DAY - d.n) : SKILL_COMPILE_PER_DAY;
}
function spendBudget(tenantId: number, nowMs: number): void {
  const day = dayOf(nowMs);
  const d = daily.get(tenantId);
  daily.set(tenantId, d && d.day === day ? { day, n: d.n + 1 } : { day, n: 1 });
}
/** test seam: deps mặc định cho việc xếp hàng từ route (model giả) */
let defaultDeps: SkillCompileDeps = {};
export function setSkillCompileDefaultsForTest(d: SkillCompileDeps): void {
  defaultDeps = d;
}

/** test seam */
export function resetSkillCompileState(): void {
  daily.clear();
  inflight.clear();
  queue.length = 0;
  running = 0;
}

/**
 * Dịch NGAY (đã ở trong hàng chờ). Luôn ghi một dòng `skill_plans`: `ready` (có model) · `rules_only` (model lỗi / hết trần) — không bao giờ ném.
 */
export async function compileSkillNow(input: SkillCompileInput, deps: SkillCompileDeps = {}): Promise<SkillPlanRow["status"]> {
  const now = deps.now ?? Date.now;
  const save = deps.savePlan ?? upsertSkillPlan;
  const body = String(input.body ?? "").slice(0, SKILL_BODY_MAX);
  const bodyHash = skillBodyHash(body);
  const rules = extractSkillRules(body, input.description);
  const rulesOnly = (): SkillPlan => mergeSkillPlan({ name: input.name, version: input.version, body, rules, reply: null, catalog: input.catalog });

  if (skillCompileBudgetLeft(input.tenantId, now()) <= 0) {
    await save(input.tenantId, { name: input.name, bodyHash, version: input.version, status: "rules_only", plan: rulesOnly(), errorCode: "compile_day_cap", compiled: true });
    return "rules_only";
  }
  spendBudget(input.tenantId, now());

  const started = now();
  const override: ModelOverride = { tenantId: input.tenantId > 0 ? input.tenantId : null, purpose: PURPOSE };
  const steps: { providerMetadata?: unknown }[] = [];
  let modelName = "test";
  let release: (() => void) | null = null;
  try {
    const model = deps.model ? deps.model() : resolveLanguageModel(override);
    if (!deps.model) modelName = modelHieuLuc(override).model;
    release = input.tenantId > 0 ? await (deps.slot ?? ((t) => acquireTurnSlot(t)))(input.tenantId) : null;
    const r = streamText({
      model,
      prompt: buildSkillCompilePrompt({ name: input.name, description: input.description, body, catalog: input.catalog, rules }),
      maxOutputTokens: 1500,
      abortSignal: AbortSignal.timeout(SKILL_COMPILE_TIMEOUT_MS),
      onStepFinish: (s) => {
        steps.push({ providerMetadata: (s as { providerMetadata?: unknown }).providerMetadata });
      },
    });
    const text = await r.text;
    release?.();
    release = null;
    const reply = parseSkillCompileReply(text);
    await recordCompileUsage(input, steps, modelName, started, deps, reply === null);
    const plan = mergeSkillPlan({ name: input.name, version: input.version, body, rules, reply, catalog: input.catalog });
    await save(input.tenantId, { name: input.name, bodyHash, version: input.version, status: reply ? "ready" : "rules_only", plan, errorCode: reply ? "" : "model_reply_invalid", model: modelName, compiled: true });
    log.info({ tenantId: input.tenantId, skill: input.name, by: plan.by, steps: plan.steps.length, unresolved: plan.unresolved.length }, "đã dịch lời dặn skill");
    return reply ? "ready" : "rules_only";
  } catch (err) {
    release?.();
    release = null;
    await recordCompileUsage(input, steps, modelName, started, deps, true);
    log.warn({ tenantId: input.tenantId, skill: input.name, err: String((err as Error)?.message ?? err).slice(0, 120) }, "dịch lời dặn skill lỗi - giữ kế hoạch luật cứng");
    await save(input.tenantId, { name: input.name, bodyHash, version: input.version, status: "rules_only", plan: rulesOnly(), errorCode: "model_error", model: modelName, compiled: true }).catch(() => {});
    return "rules_only";
  }
}

async function recordCompileUsage(input: SkillCompileInput, steps: { providerMetadata?: unknown }[], model: string, started: number, deps: SkillCompileDeps, isError: boolean): Promise<void> {
  if (input.tenantId < 0 || steps.length === 0) return; // [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G4) — tenant 0 (chủ cell) cũng vào sổ cái
  await (deps.recordUsage ?? recordSideCallUsage)({ tenantId: input.tenantId, accountId: input.accountId, purpose: PURPOSE, model, usage: sumUsage(steps), startedAt: started, isError }).catch(() => {});
}

// ── hàng chờ (RAM): chống trùng theo (tenant, skill, hash), ≤ 2 việc cùng lúc ──
const inflight = new Map<string, string>(); // key ⇒ body_hash đang chờ/chạy
const queue: { input: SkillCompileInput; deps: SkillCompileDeps }[] = [];
let running = 0;
const keyOf = (tenantId: number, name: string) => `${tenantId}|${name}`;

export function skillCompileQueued(tenantId: number, name: string): string | null {
  return inflight.get(keyOf(tenantId, name)) ?? null;
}

function pump(): void {
  while (running < SKILL_COMPILE_CONCURRENCY && queue.length > 0) {
    const job = queue.shift()!;
    running++;
    const k = keyOf(job.input.tenantId, job.input.name);
    void compileSkillNow(job.input, job.deps)
      .catch(() => "rules_only")
      .finally(() => {
        running--;
        if (inflight.get(k) === skillBodyHash(job.input.body)) inflight.delete(k);
        pump();
      });
  }
}

export type SkillCompileRequest = { status: "ready" | "queued"; bodyHash: string };

/**
 * Lưu skill ⇒ gọi đây. Cùng thân đã dịch (`body_hash` khớp, status ready|rules_only) ⇒ `ready`, không tốn lượt. Đang chờ cùng thân ⇒ `queued`.
 * Không chờ model; site hỏi lại bằng GET /wp/skills/plan.
 */
export async function requestSkillCompile(input: SkillCompileInput, deps: SkillCompileDeps = defaultDeps): Promise<SkillCompileRequest> {
  const body = String(input.body ?? "").slice(0, SKILL_BODY_MAX);
  const bodyHash = skillBodyHash(body);
  const k = keyOf(input.tenantId, input.name);
  if (inflight.get(k) === bodyHash) return { status: "queued", bodyHash };
  const have = await (deps.getPlan ?? getSkillPlan)(input.tenantId, input.name).catch(() => null);
  if (have && have.bodyHash === bodyHash && (have.status === "ready" || have.status === "rules_only") && have.plan) return { status: "ready", bodyHash };
  if (!have) await (deps.savePlan ?? upsertSkillPlan)(input.tenantId, { name: input.name, bodyHash, version: input.version, status: "queued" }).catch(() => {});
  inflight.set(k, bodyHash);
  queue.push({ input: { ...input, body }, deps });
  pump();
  return { status: "queued", bodyHash };
}

// ── PHASE-0.117 S117-K4 — Skill Editor ① "Mô tả": one model call ⇒ a DRAFT twin-skill@1 for the person who asks (nothing stored) ──
// [2026-10-17 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K4 — same day cap, same tenant slot and same usage purpose (`skill_compile`) as the skill-plan compile; shorter timeout (the Editor waits; the Hub relay gives up at 45 s)

export const TWIN_SKILL_DRAFT_TIMEOUT_MS = 30_000;

export type TwinSkillDraftRequest = {
  tenantId: number;
  /** usage ledger only (the person's assistant, or "" for web) */
  accountId: string;
  skillId: string;
  name: string;
  text: string;
  ownerRef: string;
  registry: readonly Executor[];
  offer: readonly ExecutorReadiness[];
};
export type TwinSkillDraftResult = TwinSkillDraft & { by: "model" | "rules"; error_code: "" | "compile_day_cap" | "model_reply_invalid" | "model_error"; budget_left: number };

export async function draftTwinSkillNow(i: TwinSkillDraftRequest, deps: SkillCompileDeps = defaultDeps): Promise<TwinSkillDraftResult> {
  const now = deps.now ?? Date.now;
  const text = String(i.text ?? "").slice(0, SKILL_BODY_MAX);
  const base = { skill_id: i.skillId, name: i.name, text, owner_ref: i.ownerRef, registry: i.registry, offer: i.offer };
  const rulesOnly = (error_code: TwinSkillDraftResult["error_code"]): TwinSkillDraftResult => ({ ...buildTwinSkillDraft({ ...base, reply: null }), by: "rules", error_code, budget_left: skillCompileBudgetLeft(i.tenantId, now()) });
  if (skillCompileBudgetLeft(i.tenantId, now()) <= 0) return rulesOnly("compile_day_cap");
  spendBudget(i.tenantId, now());
  const started = now();
  const override: ModelOverride = { tenantId: i.tenantId > 0 ? i.tenantId : null, purpose: PURPOSE };
  const steps: { providerMetadata?: unknown }[] = [];
  let modelName = "test";
  let release: (() => void) | null = null;
  const usage = (isError: boolean) => (steps.length ? (deps.recordUsage ?? recordSideCallUsage)({ tenantId: i.tenantId, accountId: i.accountId, purpose: PURPOSE, model: modelName, usage: sumUsage(steps), startedAt: started, isError }).catch(() => {}) : Promise.resolve());
  try {
    const model = deps.model ? deps.model() : resolveLanguageModel(override);
    if (!deps.model) modelName = modelHieuLuc(override).model;
    release = i.tenantId > 0 ? await (deps.slot ?? ((t) => acquireTurnSlot(t)))(i.tenantId) : null;
    const labels = new Map(i.registry.map((e) => [e.id, e.label]));
    const r = streamText({
      model,
      prompt: buildTwinSkillPrompt({ name: i.name, text, offer: i.offer, labels, hints: twinSkillHints(text) }),
      maxOutputTokens: 1500,
      abortSignal: AbortSignal.timeout(TWIN_SKILL_DRAFT_TIMEOUT_MS),
      onStepFinish: (s) => {
        steps.push({ providerMetadata: (s as { providerMetadata?: unknown }).providerMetadata });
      },
    });
    const out = await r.text;
    release?.();
    release = null;
    const reply = parseTwinSkillReply(out);
    await usage(reply === null);
    if (!reply) return rulesOnly("model_reply_invalid");
    log.info({ tenantId: i.tenantId, skill: i.skillId, steps: reply.steps.length }, "đã soạn bản nháp twin-skill");
    return { ...buildTwinSkillDraft({ ...base, reply }), by: "model", error_code: "", budget_left: skillCompileBudgetLeft(i.tenantId, now()) };
  } catch (err) {
    release?.();
    release = null;
    await usage(true);
    log.warn({ tenantId: i.tenantId, skill: i.skillId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "soạn bản nháp twin-skill lỗi");
    return rulesOnly("model_error");
  }
}
