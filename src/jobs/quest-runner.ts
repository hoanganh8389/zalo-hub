// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { evaluateJob } from "./job-acceptance.js";
import { ladderLabel, ladderOfDispatch, type Transport } from "./ladder.js"; // [2026-10-25 11:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-5/C-6 (ladder@1)
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { dispatchMode, resolveInputs, type RunContext } from "./dispatch.js"; // [2026-10-23 11:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-8
import { JOB_RESULT_CONTRACT, jobResultSchema, type Evidence, type JobResult, type JobStatus } from "./job-contracts.js";
import { emitJobEvent } from "./job-events.js";
import { buildTrace, reviewUsage, type LinkRole, type TraceInput } from "./agentic-contracts.js";
import { drainBrainApiTrace } from "../brain-api/trace.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4
import { zaloTraceId } from "../agent/turn-complete.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4
import { env } from "../config/env.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4
import { buildHandoff, FEEDBACK_ASK, openFeedbackBox, storeHandoff } from "./quest-feedback.js";
import { attemptTraces, beginAttempt, claimLease, finishAttempt, renewLease, setAttemptTrace, getJob, getSteps, moveJob, nextSeq, setStep, setStepCheckpoint, stepCheckpointOf, stepViews, type StepRow } from "./job-store.js";
import { contextLevel, envelopeTags, gateFix, sourcesOf, type GateProblem, minLevelOf, parseStepResult, priorOfOutput, roleOf, rubricOf, stepEnvelope, type EnvelopeInput, type PriorOutput, type RubricItem, type AgentTask } from "./quest-chain.js";
import { PLAN_MAX_REPAIRS, PLAN_MAX_STEPS, STEP_OUTPUT_CONTRACT, STEP_OUTPUT_CONTRACT_V11, jobContractV11Schema, planSchema, type JobContractV11, type Plan, type PlanStep, type ProgressState, type Review, type StepCheckpoint, type StepOutput } from "./quest-contracts.js";
import { stepTokenPlan } from "./quest-budget.js"; // [2026-10-22 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5
import { QUEST_STEP_JOURNAL_LINES, questExtrasOf, skillRuleLines, type QuestContext, type QuestSkill } from "./quest-context.js";
import { GATE_ACCEPT, GATE_CANCEL, fieldFixText, limitationLines, ownerSaidFacts, reviewGate, suggestedFieldFixText, type OwnerAsked } from "./quest-gate.js";
import { gateLayersOf, runGates, type GateReport } from "./gate/gate-engine.js"; // [2026-10-22 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B6
import { GATE_CODES, isGateCode } from "./gate/gate-codes.js";
import { OUTPUT_SCHEMAS, schemaIdOfRole } from "./gate/output-schemas.js";
import { workerOfRole } from "./worker-registry.js";
import { buildBridgeLog } from "./bridge.js"; // PHASE-0.128 W2 S128-B11
import { FINAL_OUTPUT_CONTRACT, renderFinalOutput, storeFinalOutput } from "./final-output.js";
import { planV2Of } from "./plan-v2.js";
import type { Gate } from "./quest-contracts.js";
// [2026-10-23 12:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB3 / FB4 (D127-18, R-FALLBACK-CONTINUITY, doc 59) — a broken step opens a continuation instead of ending the job
import { CONTINUATION_CODES, CONTINUATION_OPEN_MS, type Continuation } from "./quest-contracts.js";
import { startGate } from "./quest-gate.js"; // [2026-10-24 05:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14 (R-ONE-ASK)
import { CONTINUE_NEW_JOB, continuationGate, continuationOf, continuationText, resolveContinuation } from "./quest-continuation.js";
import { stepSayOf } from "./step-output-v2.js"; // S127-OR3
import { earlyDraftMessage } from "./small-win.js"; // [2026-10-24 09:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-7
import type { JobEventGate } from "../hub-sink/events.js";
import type { ReviewInput } from "./quest-review.js";
import { questLog, questLogOf, toolSay } from "./quest-log.js";
import { buildQuestView, evidenceOfRefs } from "./quest-view-builder.js";
import { skillProbeSchema, type SkillProbe } from "../skills/skill-probe.js";
import { applyReplan, replanGroupsOf, runtimeCatalog } from "./quest-replan.js";
import { limitOf } from "../config/agent-config.js";
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import type { CatalogEntry } from "./quest-catalog.js";

const log = createLogger("quest-runner");

/**
 * PHASE-0.125 Q1 — the background runner of a planned job (D125-1/2/8/10/14). CODE orchestrates; the models only do the step, the review, the plan.
 *
 *   per step (in plan order; READY light steps — tool, R0/R1, no product, no review — may run together as a wave when the number's agent-config@1
 *   limits.parallel > 1 (default 1, D127-11; 429 ⇒ one by one), every turn still takes a tenant slot; [2026-10-21 11:50 PM Johnny Chu - Chu Hoàng Anh] S127-B19):
 *     checkpoint ok + evidence ⇒ skip (a restart never re-runs a finished step) · `unknown` (lease expired mid-step) ⇒ reconcile from the checkpoint, else run again
 *     run: one owner turn restricted to the step's tools (`axis.quest`) ⇒ step-output@1 (status, artifact_ref, evidence_ref, summary) = the checkpoint
 *     R2 draft ⇒ the step waits for the OWNER (approval@1 road of Composio); the decide hook resumes the job — the step never approves itself
 *     product that can still be fixed ⇒ review@1 (≤ 2 rounds; fix = one file ⇒ next version); round 2 not passing ⇒ ask the owner, stop
 *     evidence = typed refs; a product is proven by its CLIENT JOURNAL row (D125-7); the status shown is derived (progressState), never the agent's word
 *   end: the final delivery is reviewed once (D125-10), evaluateJob on the steps + that review decides completed_verified / completed_partial
 *   every state change: job-event@1.1 with the quest-view@1 snapshot (Quest Map) + a short line in the owner's chat
 * Never throws out of `runQuestJob`.
 */
// [2026-10-20 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — new file.

export type QuestSeed = { tenantId: number; accountId: string; threadId: string; userRef: string };
// [2026-10-23 11:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-8 (R-DISPATCH D-3): a direct step = one tool call, by code, no model
const stepMode = (s: Pick<PlanStep, "mode">): "direct" | "workflow" | "agent" => s.mode ?? "agent";
export type ToolRunInput = { seed: QuestSeed; jobId: string; step: PlanStep; tool: string; input: Record<string, unknown>; attempt: number; hold?: boolean };

/** `skill` (PHASE-0.125 B2): the approved skill the job follows — the step turn gets back its source guard (axis.skillPinned) */
export type StepRunInput = {
  seed: QuestSeed; jobId: string; step: PlanStep; tools: string[]; prompt: string; attempt: number; skill?: QuestSkill | null;
  /**
   * [2026-10-20 11:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.6 — true = the step's files / pictures are NOT sent to the chat by the step turn: they are saved
   * (journal row, review) and the runner sends the version the review accepted (`deliver`). Case 2026-10-20 23:28: the Word file of step 2 attempt 1 reached Zalo
   * before its review asked a fix, while the Quest Map still showed step 2 "waiting" — the owner read it as "a file before step 2 even started".
   */
  hold?: boolean;
  /** [2026-10-22 04:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-1: agent-task@1 max_tool_calls (8, a product step 16) — the step turn's loop cap */
  maxToolCalls?: number;
  /** [2026-10-22 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5: the step's token cap (budget − spent − reserve of later steps); absent = no cap */
  tokenCap?: number;
};
export type MadeFile = { outputId: string; mediaId: string; name: string; mime: string; family: string | null; v: number | null };
export type StepRunResult = {
  ok: boolean;
  text: string;
  /** names of tool calls that returned a normal result */
  toolsOk: string[];
  toolsFailed: { name: string; output: string }[];
  /** raw normal outputs (for the sources / tool receipt hash and the picture link) */
  toolOutputs: string[];
  files: MadeFile[];
  /** PHASE-0.127 S127-B1: + model / turn / tool calls of the step turn (optional — fakes in tests may leave them out) */
  usage: { tokens_in: number; tokens_out: number; ms: number; model?: string; turn_id?: number; tool_calls?: number };
  errorCode?: string;
};

export type QuestDeps = {
  runStep: (i: StepRunInput) => Promise<StepRunResult>;
  /** PHASE-0.130 DP-8: ONE tool call for a direct step (no model); absent ⇒ every step takes the agent road */
  runTool?: (i: ToolRunInput) => Promise<StepRunResult>;
  review: (i: Omit<ReviewInput, "call" | "now" | "modelName" | "log"> & { seed: QuestSeed }) => Promise<Review>;
  /** the product text / picture the reviewer reads, from the files of the step (null = use the step's report) */
  contentOf: (seed: QuestSeed, files: MadeFile[]) => Promise<{ text: string | null; image?: { data: Buffer; mime: string } }>;
  send: (seed: QuestSeed, text: string) => Promise<boolean>;
  /** the Quest Map link (panel `jobs.quest` through panel-link@1) sent by a fixed sentence; false = not available */
  sendLink: (seed: QuestSeed, jobId: string) => Promise<boolean>;
  /** client journal rows of the files the step made (output id ⇒ entry id); missing = not (yet) in the journal */
  journalOfOutputs: (seed: QuestSeed, outputIds: string[]) => Promise<Record<string, number>>;
  /** one journal row the job writes itself (a published post has no other road), idempotent on the key; null = failed */
  journalRecord: (seed: QuestSeed, e: { key: string; kind: string; title: string; summary: string; source_ref: string; job?: { job_id: string; role: "output" | "lesson" | "input"; step_ref?: string } }) => Promise<number | null>;
  /** the newest Composio draft this step made (created after `sinceIso`) */
  findDraft: (seed: QuestSeed, sinceIso: string) => Promise<{ id: string } | null>;
  getDraft: (tenantId: number, id: string) => Promise<{ id: string; status: string; resultRef: string; errorCode: string; link: string } | null>;
  /** names of the files in the owner's chat, newest first (a document step that reworks "this file" must know which) — read at EVERY step, so a resumed job sees them too */
  recentDocs: (seed: QuestSeed) => string[];
  now: () => number;
  /** wait between evidence checks (default real time; tests pass an instant one) */
  sleep?: (ms: number) => Promise<void>;
  /** [2026-10-20 10:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B3 — newest rows of the owner's client journal as short lines (journalLines); read once when the job starts */
  journalContext?: (seed: QuestSeed) => Promise<string[]>;
  /** PHASE-0.125 Q1.6 — send files a held step made (the accepted version) into the owner's chat; false = not sent. Absent ⇒ steps are never held. */
  deliver?: (seed: QuestSeed, files: MadeFile[]) => Promise<boolean>;
  /** [2026-10-21 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — a gate opened (or found open at boot): arm its reminder / timeout / gathering (quest-inbox.ts). Absent ⇒ no timers (tests drive them) */
  onGateOpened?: (tenantId: number, jobId: string, gate: Gate) => void;
  /**
   * [2026-10-21 10:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127 format-only fix (case job_mvi8i501f90458d7b07f: the gate re-ran the WHOLE research step — 240k + 198k tokens — only to fix the <ket_qua> block).
   * ONE model call WITHOUT tools: the step's own answer + its tool outputs in, only the <ket_qua> block out. Absent ⇒ the old full re-run.
   */
  /** [2026-10-22 04:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-2: override of QUEST_TOKEN_BUDGET (tests); absent ⇒ the number's tuning */
  tokenBudget?: number;
  /** [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-8: read one journal row back on the site (Gate G3); absent ⇒ journal refs are not counted */
  journalFind?: (seed: QuestSeed, entryId: number) => Promise<boolean>;
  /** [2026-10-22 05:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-C3 (Bridge ⑤): the job's own journal rows (inputs · outputs · evidence) read at the source with the giver's permission — ≤ 5 refs for bridge-log.context_added */
  bridgeContext?: (seed: QuestSeed, jobId: string) => Promise<{ ref: string; why: string }[]>;
  formatFix?: (i: { seed: QuestSeed; jobId: string; step: PlanStep; text: string; toolOutputs: readonly string[]; problems: readonly GateProblem[] }) => Promise<{ text: string; in: number; out: number; ms: number } | null>;
  /** [2026-10-21 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B14 — the catalog a replan picks the added step's executor from (default: the executor registry); tests pass a small one */
  replanCatalog?: () => CatalogEntry[];
  /** [2026-10-22 04:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK8 — a lesson about the client skill a job followed (site `skills.lesson`); false = not kept. Absent ⇒ no lesson sent */
  skillLesson?: (seed: QuestSeed, e: { name: string; lesson: string; job_ref: string }) => Promise<boolean>;
};

/** S127-B14: the groups the reviewer of this step may ask to add — round 1 only, an R0/R1 step, replans left, room in the plan (else none: the old fix road) */
function replanGroupsFor(q: Loaded, step: PlanStep, reviewsSoFar: number, deps: QuestDeps): { groups: string[]; catalog: CatalogEntry[] } {
  if (reviewsSoFar > 0 || step.id === ASSEMBLE_STEP || (step.risk !== "R0" && step.risk !== "R1")) return { groups: [], catalog: [] };
  if ((q.contract.plan_ref?.round ?? 0) >= PLAN_MAX_REPAIRS || q.plan.steps.length >= PLAN_MAX_STEPS) return { groups: [], catalog: [] };
  try {
    const catalog = (deps.replanCatalog ?? runtimeCatalog)();
    return { groups: replanGroupsOf(catalog), catalog };
  } catch {
    return { groups: [], catalog: [] };
  }
}

const sha16 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);
const running = new Set<string>();
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B6 — + hostname: two containers live together while an image is swapped, a pid alone may repeat
const WORKER = `cell:${hostname().slice(0, 40)}:${process.pid}`;
const OUTPUT_LINK_G = /https:\/\/[a-z0-9.-]+\/wp-json\/bizcity-twin\/v1\/outputs\/cm_[0-9a-f]{24}\/go/gi;

type Loaded = { contract: JobContractV11; plan: Plan; seed: QuestSeed; skill: QuestSkill | null; context: QuestContext };

/** contract_json of a planned job: job-contract@1.1.0 with the plan + the chat it came from in `inputs` (cell only, never sent) */
export function loadQuest(contractJson: string, tenantId: number): Loaded | null {
  try {
    const c = jobContractV11Schema.safeParse(JSON.parse(contractJson));
    if (!c.success) return null;
    const p = planSchema.safeParse((c.data.inputs as { plan?: unknown }).plan);
    const threadId = String((c.data.inputs as { thread_id?: unknown }).thread_id ?? "");
    if (!p.success || !/^\d{1,30}$/.test(threadId)) return null;
    return { contract: c.data, plan: p.data, seed: { tenantId, accountId: c.data.origin.account_id, threadId, userRef: c.data.owner_user_ref }, ...questExtrasOf(c.data.inputs as Record<string, unknown>) };
  } catch {
    return null;
  }
}

/**
 * the prompt of one step: its task, the owner's own words, the results it builds on (summaries + names/links, never full text), the skill's rules,
 * the journal context, the review's fix, the rules. PHASE-0.125 B2/B3: `extra` = what the job carries from its start (quest-context.ts).
 */
/** the outputs of the steps this step depends on, for the envelope (PC-3: the structured `data`, not only the summary) */
export function priorOutputs(plan: Plan, prev: Map<string, StepCheckpoint>): PriorOutput[] {
  return plan.steps.flatMap((s) => {
    const o = prev.get(s.id)?.output;
    return o ? [priorOfOutput(s.id, s.n, o)] : [];
  });
}

/** the fixed rubric of a step, made at plan time and kept in the contract (`inputs.rubric`) */
export function rubricOfContract(q: Pick<Loaded, "contract">, stepId: string): RubricItem[] {
  const all = (q.contract.inputs as { rubric?: Record<string, RubricItem[]> }).rubric;
  const list = all && Array.isArray(all[stepId]) ? all[stepId]! : [];
  return list.filter((r) => typeof r?.id === "string" && typeof r?.ask === "string");
}

/**
 * The input of one step = `step-input@1` envelope (R-PROMPT-CHAIN PC-3, [2026-10-21 12:11 PM Johnny Chu - Chu Hoàng Anh] Q1.8): instructions outside the tags,
 * data inside — the owner's words, the STRUCTURED results of the steps it depends on, assumptions, notes, journal, skill rules, the fixed rubric, the fix.
 */
export function stepPrompt(plan: Plan, step: PlanStep, prev: Map<string, StepCheckpoint>, fix: string | null, recentDocs: readonly string[], extra: { skill?: QuestSkill | null; context?: QuestContext; notes?: readonly string[]; rubric?: readonly RubricItem[] } = {}): string {
  return stepEnvelope(stepEnvelopeInput(plan, step, prev, fix, recentDocs, extra));
}

/** [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 — the envelope INPUT of a step (the prompt is `stepEnvelope` of it; the trace keeps its tag names) */
export function stepEnvelopeInput(plan: Plan, step: PlanStep, prev: Map<string, StepCheckpoint>, fix: string | null, recentDocs: readonly string[], extra: { skill?: QuestSkill | null; context?: QuestContext; notes?: readonly string[]; rubric?: readonly RubricItem[]; task?: AgentTask } = {}): EnvelopeInput {
  const rules = [
    "Chỉ làm ĐÚNG bước này bằng công cụ được cấp; không ai đang chờ trả lời từng câu nên đừng hỏi lại chủ.",
    step.agent.executor ? "" : "Bước này chỉ VIẾT CHỮ: viết trọn nội dung hoàn chỉnh ngay trong câu trả lời, không gọi công cụ.",
    step.risk === "R2" ? "Bước này tạo NHÁP để CHỦ duyệt (connected_apps_draft); KHÔNG tự duyệt, kết thúc bằng lời nhắn chủ cách duyệt." : "",
    "Dùng dữ liệu trong <ket_qua_buoc> (đủ từng mục), làm theo <gia_dinh>, <ghi_chu_chu>, <sua> nếu có, và tự kiểm theo <tieu_chi_dat> trước khi xong.",
    // [2026-10-22 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 — the approved body speaks for the skill; only what fits THIS step, its conditional parts only when the condition holds
    extra.skill?.body ? "Làm theo lời dặn trong <skill> (chủ đã duyệt) ở phần áp dụng cho bước này; bước nào lời dặn ghi là có điều kiện (\"khi tôi nhờ…\") thì chỉ làm khi đúng điều kiện đó." : "",
  ].filter(Boolean);
  return {
    plan,
    step,
    role: roleOf(step),
    request: extra.context?.request ?? "",
    recent: extra.context?.recent ?? [],
    prior: priorOutputs(plan, prev),
    asks: extra.context?.asks ?? [],
    notes: extra.notes ?? [],
    journal: (extra.context?.journal ?? []).slice(0, QUEST_STEP_JOURNAL_LINES),
    // S127-SK2: body loaded ⇒ the translated plan is a cache for code only (source guard, columns) — no <luat_skill> beside the body; no body ⇒ the plan's rules as before
    ...(extra.skill?.body ? { skillBody: { name: extra.skill.name, ban: extra.skill.body.ref ?? `v${extra.skill.body.version}`, text: extra.skill.body.text } } : {}),
    skillRules: extra.skill && !extra.skill.body ? [`Skill «${extra.skill.name}» chủ đã duyệt:`, ...(skillRuleLines(extra.skill.plan).length ? skillRuleLines(extra.skill.plan) : ["- (không có luật riêng)"])] : [],
    rubric: extra.rubric ?? [],
    recentDocs: step.agent.group === "document" || step.agent.group === "media" ? recentDocs : [],
    fix,
    rules,
    ...(extra.task ? { task: extra.task } : {}),
  };
}

/** [2026-10-22 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B12 — the agent-task@1 head of one attempt (worker / schema from plan@2, tools = the step's slice) */
export function agentTaskOf(q: Pick<Loaded, "contract" | "plan" | "skill">, step: PlanStep, jobId: string, attempt: number): AgentTask {
  const v2 = planV2Of(q.contract.inputs as Record<string, unknown>, q.plan).steps.find((s) => s.id === step.id);
  const schema = v2?.out_schema ?? schemaIdOfRole(roleOf(step));
  const tools = q.contract.steps.find((s) => s.step_id === step.id)?.executor ? stepToolsOf(q as Loaded, step) : [];
  return { job: jobId, step: step.id, attempt: Math.max(1, attempt), worker: v2?.worker ?? workerOfRole(roleOf(step)), executor: step.agent.executor ?? null, skill: q.skill ? `${q.skill.name}@v${q.skill.version}`.slice(0, 80) : null, tools: tools.slice(0, 24), schema_id: schema, required: schema ? [...(OUTPUT_SCHEMAS[schema]?.required ?? [])] : [], max_tool_calls: maxToolCallsOf(step), timeout_s: step.agent.timeout_s };
}

/** [2026-10-22 04:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-1: one number for the contract the model reads, the loop that runs it and Gate G2 */
export function maxToolCallsOf(step: Pick<PlanStep, "product">): number {
  return step.product ? 16 : 8;
}

// ── PHASE-0.127 S127-B1 (R-AGENTIC-CELL AC-10): one link-trace@1 per attempt — written after the attempt, rewritten when its gate / review is known ──
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 — a trace write never fails a step (errors are swallowed and logged)
type AttemptTrace = { key: string; role: LinkRole; level: number; minLevel: number; tags: string[]; chars: number; r: StepRunResult | null; gate: TraceInput["gate"]; review: Review | null; wave: { id: string; width: number } | null; bridge?: TraceInput["bridge"] };
function traceStart(key: string, step: PlanStep, level: number, env: EnvelopeInput | null, prompt: string, wave: AttemptTrace["wave"] = null): AttemptTrace {
  return { key, role: step.id === ASSEMBLE_STEP ? "assemble" : roleOf(step), level, minLevel: minLevelOf(step), tags: env ? envelopeTags(env) : [], chars: prompt.length, r: null, gate: { result: "skip", codes: [], fixSent: false }, review: null, wave };
}
async function traceWrite(t: AttemptTrace): Promise<void> {
  const ru = t.review ? reviewUsage.get(t.review) : undefined;
  const trace = buildTrace({
    role: t.role,
    level: t.level,
    minLevel: t.minLevel,
    tags: t.tags,
    inputChars: t.chars,
    model: t.r?.usage.model ?? "",
    usage: { in: t.r?.usage.tokens_in ?? 0, out: t.r?.usage.tokens_out ?? 0, toolCalls: t.r?.usage.tool_calls ?? (t.r ? t.r.toolsOk.length + t.r.toolsFailed.length : 0) },
    ms: t.r?.usage.ms ?? 0,
    gate: t.gate,
    review: t.review ? { round: t.review.round, verdict: t.review.verdict, failed: t.review.checks.filter((c) => c.result === "fail").map((c) => c.id), usage: { in: ru?.in ?? 0, out: ru?.out ?? 0 }, model: ru?.model ?? t.review.model.name, ms: ru?.ms ?? 0 } : null,
    tools: t.r ? [...t.r.toolsOk.map((name) => ({ name, ok: true })), ...t.r.toolsFailed.map((x) => ({ name: x.name, ok: false }))] : [],
    wave: t.wave,
    receipt: null,
    bridge: t.bridge ?? null,
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — the brain-api calls the step's turn made (its tools call brain-api with scope.turnId = the turn's trace id)
    brainApi: t.r?.usage.turn_id ? drainBrainApiTrace(zaloTraceId(env.CELL_ID, t.r.usage.turn_id)) : [],
  });
  const ok = await setAttemptTrace(t.key, t.r?.usage.turn_id ?? null, trace).catch(() => false);
  if (!ok) log.warn({ key: t.key.slice(0, 60) }, "Không ghi được dấu vết của mắt xích (bỏ qua, bước vẫn chạy)");
}
/** [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-7 (GE-7): G2 refuses for real only when the number / cell turned it on (after T128-1 proved tool names = registry keys) */
/** [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9 (GE-9): a step that moves money — risk R3, or its output schema's side effect is money. Its gates have NO default: timeout stops, never applies */
export const isMoneyStep = (s: PlanStep): boolean => s.risk === "R3" || OUTPUT_SCHEMAS[schemaIdOfRole(roleOf(s)) ?? ""]?.sideEffect === "money";
const g2Enforced = (accountId: string): boolean => Boolean(getTuningForAccount(accountId, "QUEST_G2_ENFORCE"));
/** [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-8 (GE-8): the Gate Engine's reads of systems of record */
const gateDepsOf = (seed: QuestSeed, deps: QuestDeps) => (deps.journalFind ? { journalFind: (id: number) => deps.journalFind!(seed, id) } : {});

/**
 * [2026-10-22 05:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-9 (PC-12) — the runner's pick of the DAG: the first step (plan order) whose dependencies are all
 * SETTLED (accepted · skipped by the owner · finished-but-unverified, which the job goes past as before) and which itself still has to run (pending · running again after
 * an owner answer · retryable · unknown after a restart). Differs from bridge.readySteps on purpose: the Bridge asks "may a dependent start now", the runner asks "what do I run next".
 */
const RUNNER_SETTLED = new Set(["completed_verified", "skipped", "submitted_unverified"]);
export function nextRunnable(plan: Pick<Plan, "steps">, rows: readonly { step_id: string; status: string }[]): string | null {
  const st = new Map(rows.map((r) => [r.step_id, r.status]));
  const settled = (id: string) => RUNNER_SETTLED.has(st.get(id) ?? "");
  const s = plan.steps.find((x) => !settled(x.id) && !["waiting_approval", "blocked_permission", "failed"].includes(st.get(x.id) ?? "") && x.depends_on.every(settled));
  return s?.id ?? null;
}

/** gate problems a FORMAT round can fix (the data is in the answer / the tool outputs, only the <ket_qua> block is wrong) — never a file-family change */
export const FORMAT_ONLY_PROBLEMS: ReadonlySet<GateProblem> = new Set<GateProblem>(["data_missing", "sources_missing", "source_without_link", "count_mismatch", "items_empty", "schema_mismatch"]); // W1: + schema_mismatch (the data is there, its shape is wrong)

/** [2026-10-21 10:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 — the format-only round: returns the step result with the new <ket_qua> appended (parseStepResult takes the LAST block), or null (not applicable / failed) */
async function formatRound(q: Loaded, jobId: string, step: PlanStep, r: StepRunResult, problems: readonly GateProblem[], deps: QuestDeps): Promise<StepRunResult | null> {
  if (!deps.formatFix || !r.ok || !r.text.trim() || problems.length === 0 || !problems.every((p) => FORMAT_ONLY_PROBLEMS.has(p))) return null;
  const f = await deps.formatFix({ seed: q.seed, jobId, step, text: r.text, toolOutputs: r.toolOutputs, problems }).catch(() => null);
  if (!f || !/<ket_qua>[\s\S]*<\/ket_qua>/i.test(f.text)) return null;
  // never a NEW link: every url / doi of the rewritten sources must already be in the step's answer or its tool outputs (else the whole step runs again)
  const seen = `${r.text}\n${r.toolOutputs.join("\n")}`;
  const invented = sourcesOf(parseStepResult(f.text).data).some((x) => (x.url && !seen.includes(x.url)) || (x.doi && !seen.includes(x.doi)));
  if (invented) {
    log.warn({ jobId, step: step.id }, "Vòng sửa định dạng thêm link không có trong kết quả — bỏ, chạy lại cả bước");
    return null;
  }
  questLog(jobId, { step: step.id, kind: "gate", text: "↺ Sửa định dạng khối kết quả (không chạy lại công cụ)" });
  return { ...r, text: `${r.text}\n${f.text}`, usage: { ...r.usage, tokens_in: r.usage.tokens_in + f.in, tokens_out: r.usage.tokens_out + f.out, ms: r.usage.ms + f.ms } };
}

/** S127-B6: keep the job's lease while a long step / wave runs (120 s lease, steps up to 600 s) */
function heartbeat(tenantId: number, jobId: string): () => void {
  const t = setInterval(() => void renewLease(tenantId, jobId, WORKER).catch(() => false), 60_000);
  t.unref?.();
  return () => clearInterval(t);
}

/** the files of a run that ARE the step's product (a document step's file, an image step's picture) */
function wanted(step: PlanStep, files: readonly MadeFile[]): MadeFile[] {
  const k = step.product?.kind;
  return files.filter((f) => (k === "image" ? f.mime.startsWith("image/") : k === "video" ? f.mime.startsWith("video/") : k === "file" ? !f.mime.startsWith("image/") && !f.mime.startsWith("video/") : false));
}

/** step result ⇒ step-output@1 (pure). The status is the agent's own word; what counts is the evidence below. */
export function outputOf(jobId: string, step: PlanStep, attempt: number, r: StepRunResult, at: string): StepOutput {
  const evidence: string[] = [];
  // only the evidence the step's acceptance asks for (a product is proven by its file / journal row, not by a tool receipt)
  const receipt = step.acceptance.includes("sources") ? "sources" : step.acceptance.includes("tool_receipt") ? "tool" : null;
  if (receipt && r.toolsOk.length > 0 && r.toolOutputs.length > 0) evidence.push(`${receipt}:${sha16(r.toolOutputs.join("\n"))}`);
  const want = step.product?.kind;
  const file = wanted(step, r.files).pop() ?? null;
  let artifactRef: string | null = null;
  let artifact: StepOutput["artifact"] = null;
  for (const f of wanted(step, r.files)) evidence.push(`out:${f.outputId}`);
  if (file && want) {
    const versioned = step.product?.versioned && file.family && file.v;
    artifactRef = versioned ? `fv:${file.family}:v${file.v}` : `media:${file.mediaId}`;
    const link = want === "image" ? (r.toolOutputs.join(" ").match(OUTPUT_LINK_G) ?? [])[0] : undefined;
    artifact = { kind: want, title: file.name.slice(0, 120), ...(versioned ? { version: file.v! } : {}), ...(link ? { url: link } : {}) };
    if (versioned) evidence.push(artifactRef);
  } else if (want === "text" && r.text.trim()) {
    artifactRef = `asset:${step.out ?? step.id}`;
    artifact = { kind: "text", title: step.do.slice(0, 120) };
  }
  const failed = !r.ok || (step.agent.executor !== undefined && step.risk !== "R2" && r.toolsOk.length === 0);
  // R-PROMPT-CHAIN PC-3: the step ends with <ket_qua>{summary,data}</ket_qua> ⇒ structured hand-off (no block ⇒ the old prose summary, data missing — the gate says so)
  const parsed = parseStepResult(r.text);
  return {
    contract: parsed.data ? STEP_OUTPUT_CONTRACT_V11 : STEP_OUTPUT_CONTRACT,
    ...(parsed.data ? { data: parsed.data } : {}),
    job_id: jobId,
    step_id: step.id,
    attempt,
    status: failed ? "failed" : "ok",
    artifact_ref: artifactRef,
    artifact,
    evidence_ref: evidence.slice(0, 6),
    summary: (parsed.summary ?? parsed.rest).slice(0, 1500),
    out_key: step.out ?? null,
    error_code: failed ? (r.errorCode ?? (r.toolsFailed.length ? "tool_failed" : "no_tool_call")) : null,
    // [2026-10-21 09:46 PM Johnny Chu - Chu Hoàng Anh] case 21:43 (job_mvi7wwb2d168585484f0): `r.usage` also carries model / turn_id / tool_calls (S127-B1, for the
    // trace) — step-output@1 usage is strict, the whole checkpoint was refused, step 2 saw no step 1 result (`context_insufficient`). Only the 3 fields go in.
    usage: { tokens_in: r.usage.tokens_in, tokens_out: r.usage.tokens_out, ms: r.usage.ms },
    at,
  };
}

/** [2026-10-21 12:30 PM Johnny Chu - Chu Hoàng Anh] R-PROMPT-CHAIN PC-5 — events of one job are told one at a time (nextSeq is two statements: two parallel steps could take the same seq and the outbox would drop one) */
const telling = new Map<string, Promise<void>>();
function tell(tenantId: number, jobId: string, kind: "requested" | "approval_requested" | "progressed" | "completed" | "owner_asked" | "owner_answered", q: Loaded, stepId?: string, draftId?: string, gate?: JobEventGate): Promise<void> {
  const prev = telling.get(jobId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => tellNow(tenantId, jobId, kind, q, stepId, draftId, gate));
  telling.set(jobId, next);
  void next.finally(() => {
    if (telling.get(jobId) === next) telling.delete(jobId);
  }).catch(() => {});
  return next;
}

async function tellNow(tenantId: number, jobId: string, kind: "requested" | "approval_requested" | "progressed" | "completed" | "owner_asked" | "owner_answered", q: Loaded, stepId?: string, draftId?: string, gate?: JobEventGate): Promise<void> {
  const seq = await nextSeq(tenantId, jobId);
  const quest = await questViewOf(tenantId, jobId, q);
  const result = kind === "completed" ? await questJobResult(tenantId, jobId) : null;
  await emitJobEvent(tenantId, jobId, seq, kind, { ...(stepId ? { step_id: stepId } : {}), ...(draftId ? { draft_id: draftId } : {}), ...(result ? { result } : {}), ...(quest ? { quest } : {}), ...(gate ? { gate } : {}) });
}

/** the open owner gate of a job's step rows (one at most), with its step */
function openGateOf(rows: StepRow[]): { row: StepRow; ck: StepCheckpoint; gate: Gate } | null {
  for (const row of rows) {
    const ck = stepCheckpointOf(row);
    if (row.status === "waiting_approval" && ck?.gate && !ck.gate.resolved) return { row, ck, gate: ck.gate };
  }
  return null;
}

/** time the job spent waiting for its owner (Q125-9: the job's deadline does not run while it waits) */
function waitedMs(rows: StepRow[], nowMs: number): number {
  let ms = 0;
  for (const row of rows) {
    const g = stepCheckpointOf(row)?.gate;
    if (!g) continue;
    const end = g.resolved ? Date.parse(g.resolved.at) : nowMs;
    ms += Math.max(0, end - Date.parse(g.asked_at));
  }
  return ms;
}

// [2026-10-24 05:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK) — openGate (the mid-run field / review question) is gone: no step asks the owner while the chain runs.

/**
 * [2026-10-24 05:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — a planned job waits for its ONE confirm: the `start` gate in step 1's checkpoint (the inbox,
 * the turn context and the Map read gates there), step 1 + job `waiting_approval`, job-event `owner_asked`, timers armed. NOTHING runs until "ok". No message here: the
 * confirm card is the turn's own reply (questAckText). queued ⇒ running ⇒ waiting_approval (job-acceptance has no queued ⇒ waiting_approval).
 */
export async function openStartGate(q: Loaded, jobId: string, deps: QuestDeps): Promise<Gate | null> {
  const { seed, plan } = q;
  const first = plan.steps[0];
  if (!first) return null;
  const now = new Date(deps.now());
  const gate = startGate({ plan, to: q.context.requester ?? "", now });
  // the first step has not run: a placeholder step-output@1 (blocked, `awaiting_start`) carries the gate; "ok" puts the step back to pending and the run overwrites it
  const output: StepOutput = { contract: STEP_OUTPUT_CONTRACT, job_id: jobId, step_id: first.id, attempt: 1, status: "blocked", artifact_ref: null, artifact: null, evidence_ref: [], summary: "", out_key: null, error_code: "awaiting_start", usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, at: now.toISOString() };
  if (!(await setStepCheckpoint(jobId, first.id, { output, reviews: [], gate }))) return null;
  await setStep(jobId, first.id, "waiting_approval", []);
  await moveJob(seed.tenantId, jobId, "running");
  await moveJob(seed.tenantId, jobId, "waiting_approval");
  await tell(seed.tenantId, jobId, "owner_asked", q, first.id, undefined, { ask_id: gate.ask_id, kind: gate.kind, step_id: gate.step_id, question: gate.question, options: gate.options, default: gate.default, asked_at: gate.asked_at, expires_at: gate.expires_at });
  questLog(jobId, { step: first.id, kind: "owner", text: "⏸ Chờ Boss xác nhận để chạy cả chuỗi (giữ 15 phút)" });
  log.info({ jobId, askId: gate.ask_id, expiresAt: gate.expires_at }, "Việc nền chờ xác nhận một lần (R-ONE-ASK)");
  deps.onGateOpened?.(seed.tenantId, jobId, gate);
  return gate;
}

/**
 * [2026-10-23 12:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB3 (D127-18, doc 59 RF-2/RF-3) — a step broke (tech / data): the job does NOT end. The broken step gets
 * continuation@1 + a `continue` gate in its checkpoint, the job waits (`waiting_approval`, the same inbox, timers and Map as any gate) and the owner reads what is
 * done + ONE question with the suggested way on (the tool named). Money steps never come here (RF-8: `money_needs_owner` keeps its own branch).
 */
export const contCodeOf = (code: string | null | undefined): Continuation["code"] => ((CONTINUATION_CODES as readonly string[]).includes(code ?? "") ? (code as Continuation["code"]) : "step_failed");
export async function openContinuation(q: Loaded, jobId: string, step: PlanStep, code: Continuation["code"], deps: QuestDeps, field?: { name: string; suggest: string } | null): Promise<void> {
  const { seed, plan } = q;
  const now = new Date(deps.now());
  const rowsAll = await getSteps(jobId);
  const row = rowsAll.find((r) => r.step_id === step.id);
  const ck = row ? stepCheckpointOf(row) : null;
  const c = continuationOf({ plan, jobId, step, code, rows: rowsAll.map((r) => ({ step_id: r.step_id, status: r.status, output: stepCheckpointOf(r)?.output ?? null })), now, field: field ?? null });
  // [2026-10-24 05:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16/17 — no 15-minute wait, no reminder, no "Hết giờ chờ": the one question stays answerable for the continuation's 24 h
  const gate = continuationGate(c, { to: q.context.requester ?? "", now, waitMs: CONTINUATION_OPEN_MS });
  // a step that never ran (deadline / budget / stuck) has no checkpoint yet: a failed step-output@1 carries the gate + continuation
  const output: StepOutput = ck?.output ?? { contract: STEP_OUTPUT_CONTRACT, job_id: jobId, step_id: step.id, attempt: Math.max(1, row?.attempts ?? 1), status: "failed", artifact_ref: null, artifact: null, evidence_ref: [], summary: "", out_key: null, error_code: code, usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, at: now.toISOString() };
  if (!(await setStepCheckpoint(jobId, step.id, { output, reviews: ck?.reviews ?? [], gate, continuation: c }))) {
    log.error({ jobId, step: step.id, code }, "Không lưu được continuation — kết việc như cũ");
    await setStep(jobId, step.id, "failed", [], { error_code: code });
    return finishJob(q, jobId, deps, null);
  }
  await setStep(jobId, step.id, "waiting_approval", [], { error_code: code });
  await moveJob(seed.tenantId, jobId, "waiting_approval");
  await tell(seed.tenantId, jobId, "owner_asked", q, step.id, undefined, { ask_id: gate.ask_id, kind: gate.kind, step_id: gate.step_id, question: gate.question, options: gate.options, default: gate.default, asked_at: gate.asked_at, expires_at: gate.expires_at });
  await deps.send(seed, continuationText(plan, c, gate, ck?.output.summary ?? "")); // D128-17: the fallback result includes what the broken step still worked out
  log.info({ jobId, step: step.id, code, reason: c.reason, tool: c.pending[0]?.tool_hint ?? null, expiresAt: gate.expires_at }, "Bước gãy — hỏi chủ cách làm tiếp (continuation)");
  questLog(jobId, { step: step.id, kind: "owner", text: `◐ Bước gãy (${code}) — chờ anh chọn cách làm tiếp` });
  deps.onGateOpened?.(seed.tenantId, jobId, gate);
}

/**
 * S127-FB4 (RF-4/RF-5) — the owner said "ok" to a continuation and the NORMAL chat turn did the step: its reply settles the step as accepted by the owner
 * (evidence `rvw:owner.<ask>`, like a gate accept), the DAG goes on from the next step. Deviation (doc 59 §5.4, logged in 40): the turn's files are not
 * re-read here — the step's artifact is null and its `say` is the reply; the gate layers do not re-run on a chat reply.
 */
export async function continueStepFromTurn(tenantId: number, jobId: string, stepId: string, turn: { text: string; by: "owner" | "staff" }, deps: QuestDeps): Promise<{ state: "settled" | "none"; text: string }> {
  const job = await getJob(tenantId, jobId);
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const ctl = await controlOf(tenantId, jobId);
  if (!job || !raw || !raw.skill_id.startsWith("plan:") || job.status !== "waiting_approval" || ctl?.continue_single !== stepId) return { state: "none", text: "" };
  const q = loadQuest(raw.contract_json, tenantId);
  const row = (await getSteps(jobId)).find((r) => r.step_id === stepId);
  const ck = row ? stepCheckpointOf(row) : null;
  const step = q?.plan.steps.find((s) => s.id === stepId);
  if (!q || !row || !ck?.gate || !step) return { state: "none", text: "" };
  const at = new Date(deps.now()).toISOString();
  const text = turn.text.trim().slice(0, 1500);
  if (!text) return { state: "none", text: "" }; // an empty reply settles nothing — the continuation stays answerable
  const out: StepOutput = { ...ck.output, contract: STEP_OUTPUT_CONTRACT, attempt: Math.min(20, ck.output.attempt + 1), status: "ok", error_code: null, summary: text, evidence_ref: [`rvw:owner.${ck.gate.ask_id}`, ...ck.output.evidence_ref.filter((x) => !x.startsWith("rvw:"))].slice(0, 6), at };
  delete (out as { data?: unknown }).data;
  delete (out as { chain?: unknown }).chain;
  await setStepCheckpoint(jobId, stepId, { output: out, reviews: ck.reviews, gate: { ...ck.gate, applied: true } });
  await setStep(jobId, stepId, "completed_verified", evidenceOfRefs(out.evidence_ref, at));
  await saveControl(tenantId, jobId, (c) => { const { continue_single: _drop, ...rest } = c; return rest; });
  await moveJob(tenantId, jobId, "queued");
  await tell(tenantId, jobId, "progressed", q, stepId);
  questLog(jobId, { step: stepId, kind: "owner", text: `✔ Bước ${step.n} làm xong trong chat (${turn.by === "staff" ? "nhân sự" : "chủ"} chọn làm tiếp) — em chạy tiếp các bước sau` });
  log.info({ jobId, step: stepId, chars: text.length }, "Bước gãy đã làm xong bằng lượt chat thường — chạy tiếp DAG");
  void runQuestJob(tenantId, jobId, deps);
  const more = q.plan.steps.some((s) => s.n > step.n) ? `em làm tiếp bước ${step.n + 1}/${q.plan.steps.length} của việc «${q.plan.goal.slice(0, 60)}»` : `em ghép và gửi kết quả việc «${q.plan.goal.slice(0, 60)}»`;
  return { state: "settled", text: `(Bước ${step.n} đã xong trong chat — ${more}.)` };
}

/**
 * S127-FB5 (RF-6) — a NEW multi-step request arrived while this job waits on its broken step: the job is not "cancelled" (its products are real), it ends partial
 * as `superseded` and the new job carries `continues_from` + the done products in its planner request. Returns false when the job has no open continuation.
 */
export async function supersedeQuestJob(tenantId: number, jobId: string, deps: QuestDeps): Promise<boolean> {
  const job = await getJob(tenantId, jobId);
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!job || !raw || !raw.skill_id.startsWith("plan:") || job.status !== "waiting_approval") return false;
  const q = loadQuest(raw.contract_json, tenantId);
  const open = q ? openGateOf(await getSteps(jobId)) : null;
  if (!q || !open || open.gate.kind !== "continue" || !open.ck.continuation) return false;
  const at = new Date(deps.now()).toISOString();
  const cont = resolveContinuation(open.ck.continuation, { n: null, by: "superseded", now: new Date(deps.now()) });
  await setStepCheckpoint(jobId, open.row.step_id, { output: open.ck.output, reviews: open.ck.reviews, gate: { ...open.gate, resolved: { n: null, text: "", by: "default", at }, applied: true }, continuation: cont });
  await tell(tenantId, jobId, "owner_answered", q, open.row.step_id, undefined, { ask_id: open.gate.ask_id, answer: { n: null, text: "" }, by: "default", at });
  questLog(jobId, { step: open.row.step_id, kind: "owner", text: "Chủ giao việc mới — việc này dừng ở đây, phần đã xong chuyển cho việc mới" });
  await moveJob(tenantId, jobId, "running");
  await setStep(jobId, open.row.step_id, "skipped", [], { error_code: "superseded" });
  await deps.send(q.seed, `◐ Em dùng lại phần đã xong của việc «${q.plan.goal.slice(0, 80)}» cho việc Boss vừa nhờ.`);
  void finishJob(q, jobId, deps, "superseded");
  log.info({ jobId }, "Việc gãy được việc mới nối tiếp (superseded)");
  return true;
}

export type GateResolution = { n: number | null; text: string; by: "owner" | "staff" | "default" | "timeout" };

/**
 * [2026-10-21 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C1 — the owner answered (or the gate timed out): resume from the checkpoint.
 *   1 / "ok" / timeout ⇒ keep this version: the review is passed by the OWNER (`rvw:owner.<ask>` = review_pass), the doubt becomes the stated limitation (Q125-14) ⇒ next step
 *   2 / information ⇒ the step runs again with the owner's words as the fix (new review rounds)
 *   0 ⇒ the job is cancelled
 *   null default on timeout ⇒ the job ends partial (`owner_timeout`)
 * Returns the sentence for the chat (the caller sends it — the owner's turn reply, or a timer's message) and what happened. Idempotent: a gate already
 * answered gives `none`.
 */
export async function questResolveGate(tenantId: number, jobId: string, r: GateResolution, deps: QuestDeps): Promise<{ state: "accepted" | "fixing" | "cancelled" | "ended" | "none" | "continuing"; text: string }> {
  const job = await getJob(tenantId, jobId);
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!job || !raw || !raw.skill_id.startsWith("plan:") || job.status !== "waiting_approval") return { state: "none", text: "" };
  const q = loadQuest(raw.contract_json, tenantId);
  const open = q ? openGateOf(await getSteps(jobId)) : null;
  if (!q || !open) return { state: "none", text: "" };
  const { plan } = q;
  const step = plan.steps.find((s) => s.id === open.row.step_id);
  if (!step) return { state: "none", text: "" };
  const at = new Date(deps.now()).toISOString();
  // [2026-10-24 05:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — the confirm card: 1 / ok ⇒ step 1 back to pending, the WHOLE chain runs now;
  // 0 ⇒ cancelled; the 15 minutes ran out ⇒ the job stops and NEVER runs (cancelled · confirm_expired, no message — the turn context offers to ask again)
  if (open.gate.kind === "start") {
    const nn = r.by === "timeout" ? null : (r.n ?? GATE_ACCEPT);
    const gate: Gate = { ...open.gate, resolved: { n: nn, text: r.text.slice(0, 1500), by: r.by, at }, applied: true };
    await setStepCheckpoint(jobId, step.id, { output: open.ck.output, reviews: open.ck.reviews, gate });
    await tell(tenantId, jobId, "owner_answered", q, step.id, undefined, { ask_id: gate.ask_id, answer: { n: nn, text: r.text.slice(0, 500) }, by: r.by, at });
    if (nn === GATE_ACCEPT) {
      await setStep(jobId, step.id, "pending");
      await moveJob(tenantId, jobId, "queued");
      questLog(jobId, { step: step.id, kind: "owner", text: "▶ Boss xác nhận — em chạy cả chuỗi" });
      log.info({ jobId, askId: gate.ask_id, by: r.by }, "Chủ xác nhận việc nền — chạy cả chuỗi (R-ONE-ASK)");
      void runQuestJob(tenantId, jobId, deps);
      return { state: "accepted", text: `▶️ Dạ, em chạy liền cả chuỗi ${plan.steps.length} bước «${plan.goal.slice(0, 80)}» — xong em gửi kết quả một lần trong chat này, giữa chừng em không hỏi thêm. (không cần trả lời)` };
    }
    const code = nn === null ? "confirm_expired" : "owner_cancel";
    await cancelQuestJob(tenantId, jobId, code, deps, null);
    questLog(jobId, { step: step.id, kind: "owner", text: nn === null ? "⌛ Quá 15 phút chưa xác nhận — dừng, không chạy" : "⏹ Boss huỷ trước khi chạy" });
    log.info({ jobId, askId: gate.ask_id, code }, nn === null ? "Thẻ xác nhận hết hạn — việc dừng, không chạy" : "Chủ huỷ việc nền trước khi chạy");
    return { state: nn === null ? "ended" : "cancelled", text: nn === null ? "" : `⏹ Dạ, em huỷ việc «${plan.goal.slice(0, 80)}», chưa chạy bước nào.` };
  }
  // [2026-10-23 12:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB3 (RF-4…RF-7) — a `continue` gate: 1 / ok ⇒ the step is handed to the chat turn (the job waits, no question);
  // 2 ⇒ the job ends partial, the owner's next request is a new job (FB5 lets the planner reuse what is done); 0 / timeout ⇒ send what is done (never the suggestion)
  if (open.gate.kind === "continue" && open.ck.continuation) {
    const nn = r.by === "timeout" ? GATE_CANCEL : (r.n ?? GATE_ACCEPT);
    const by: NonNullable<Continuation["resolved"]>["by"] = r.by === "timeout" ? "timeout" : r.by === "staff" ? "staff" : "owner";
    const cont = resolveContinuation(open.ck.continuation, { n: nn, by, now: new Date(deps.now()) });
    const gate: Gate = { ...open.gate, resolved: { n: nn, text: r.text.slice(0, 1500), by: r.by, at }, applied: true };
    await setStepCheckpoint(jobId, step.id, { output: open.ck.output, reviews: open.ck.reviews, gate, continuation: cont });
    await tell(tenantId, jobId, "owner_answered", q, step.id, undefined, { ask_id: gate.ask_id, answer: { n: nn, text: r.text.slice(0, 500) }, by: r.by, at });
    questLog(jobId, { step: step.id, kind: "owner", text: `Chủ chọn: ${nn === GATE_CANCEL ? "gửi phần đã xong" : nn === CONTINUE_NEW_JOB ? "làm thành việc mới" : "làm tiếp trong chat"}${r.by === "timeout" ? " (hết giờ chờ)" : ""}` });
    log.info({ jobId, step: step.id, askId: gate.ask_id, n: nn, by: r.by, code: cont.code }, "Chủ trả lời continuation");
    if (nn === GATE_ACCEPT) {
      await saveControl(tenantId, jobId, (c) => ({ ...c, continue_single: step.id }));
      return { state: "continuing", text: "" }; // the caller's turn does the step now (continueStepFromTurn settles it)
    }
    // [2026-10-24 05:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16/17 — the fallback result was ALREADY sent with the question: a 24 h timeout closes the job quietly
    // (`continue_expired`, no "Hết giờ chờ", no second result); "0" keeps what is done (one short line)
    const code = nn === CONTINUE_NEW_JOB ? "owner_new_job" : r.by === "timeout" ? "continue_expired" : "owner_stop";
    await moveJob(tenantId, jobId, "running");
    await setStep(jobId, step.id, "skipped", [], { error_code: code });
    void finishJob(q, jobId, deps, code);
    return { state: "ended", text: nn === CONTINUE_NEW_JOB ? "Dạ. Boss nhắn việc mới cho em; phần đã xong của việc này em giữ lại để dùng." : r.by === "timeout" ? "" : `Dạ, em giữ phần đã xong của việc «${plan.goal.slice(0, 60)}». Khi cần Boss nhắn "làm tiếp" là em làm nốt phần còn lại.` };
  }
  const n = r.n ?? open.gate.default;
  // [2026-10-22 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B7 (GE-2): a FIELD question (kind info) — 1 / ok / timeout = the suggestion, words = the value; either way it is DATA for the field
  const field = open.gate.kind === "info" ? ((await controlOf(tenantId, jobId))?.asked ?? []).find((a) => a.ask_id === open.gate.ask_id && a.step_id === step.id && a.field) : undefined;
  const value = field ? (n === GATE_ACCEPT || !r.text.trim() ? (field.suggest ?? open.gate.options.find((o) => o.n === GATE_ACCEPT)?.label.replace(/\s*\(em đề xuất\)\s*$/, "") ?? "") : r.text.trim()) : r.text;
  const gate: Gate = { ...open.gate, resolved: { n, text: value.slice(0, 1500), by: r.by, at } };
  await setStepCheckpoint(jobId, step.id, { output: open.ck.output, reviews: open.ck.reviews, gate });
  // S128-B4 (K4): the owner's words are kept as DATA for every later round of the job (not only this step's next prompt)
  await saveControl(tenantId, jobId, (c) => ({ ...c, asked: (c.asked ?? []).map((a) => (a.ask_id === gate.ask_id && a.step_id === step.id ? { ...a, n, answer: value.trim() ? value.slice(0, 500) : null } : a)) }));
  await tell(tenantId, jobId, "owner_answered", q, step.id, undefined, { ask_id: gate.ask_id, answer: { n, text: r.text.slice(0, 500) }, by: r.by, at });
  log.info({ jobId, step: step.id, askId: gate.ask_id, n, by: r.by, chars: r.text.length }, "Chủ trả lời việc nền — chạy tiếp");
  questLog(jobId, { step: step.id, kind: "owner", text: `Chủ trả lời: ${n === GATE_CANCEL ? "huỷ" : n === GATE_ACCEPT ? "dùng bản hiện tại" : "sửa tiếp"}${r.by === "timeout" ? " (hết giờ chờ)" : ""}` });
  const timeout = r.by === "timeout" ? "⌛ Hết giờ chờ — " : "";
  if (n === GATE_CANCEL) {
    await cancelQuestJob(tenantId, jobId, "owner_cancel", deps, null);
    return { state: "cancelled", text: `⏹ Dạ, em huỷ việc «${plan.goal.slice(0, 80)}» theo ý anh.` };
  }
  if (n === null) {
    await moveJob(tenantId, jobId, "running");
    await setStep(jobId, step.id, "skipped", [], { error_code: "owner_timeout" });
    void finishJob(q, jobId, deps, "owner_timeout");
    return { state: "ended", text: `${timeout}em dừng việc ở bước ${step.n}/${plan.steps.length} và gửi anh phần đã làm.` };
  }
  if (field && n !== null) {
    // the step runs again with the value written into its field (fieldFixText) — a field answer is never "keep this version with a limitation"
    await setStep(jobId, step.id, "running");
    await moveJob(tenantId, jobId, "queued");
    await tell(tenantId, jobId, "progressed", q, step.id);
    void runQuestJob(tenantId, jobId, deps);
    return { state: "fixing", text: `${timeout}✔ Dạ, em ghi «${value.slice(0, 80)}» cho ${field.field} — bước ${step.n}/${plan.steps.length}, em làm tiếp. (không cần trả lời)` };
  }
  if (n === GATE_ACCEPT) {
    const out: StepOutput = { ...open.ck.output, evidence_ref: [`rvw:owner.${gate.ask_id}`, ...open.ck.output.evidence_ref.filter((x) => !x.startsWith("rvw:"))].slice(0, 6) };
    await setStepCheckpoint(jobId, step.id, { output: out, reviews: open.ck.reviews, gate: { ...gate, applied: true } });
    await setStep(jobId, step.id, "completed_verified", evidenceOfRefs(out.evidence_ref, at));
    await moveJob(tenantId, jobId, "queued");
    await tell(tenantId, jobId, "progressed", q, step.id);
    void runQuestJob(tenantId, jobId, deps);
    const more = plan.steps.length > step.n ? "em làm tiếp bước sau" : "em ghép và gửi kết quả";
    return { state: "accepted", text: `${timeout}✔ Dạ, em dùng bản hiện tại — bước ${step.n}/${plan.steps.length}, ${more}; phần giới hạn em ghi rõ trong tin xong. (không cần trả lời)` };
  }
  await setStep(jobId, step.id, "running");
  await moveJob(tenantId, jobId, "queued");
  await tell(tenantId, jobId, "progressed", q, step.id);
  void runQuestJob(tenantId, jobId, deps);
  return { state: "fixing", text: `🔄 Dạ, em sửa theo ý anh — bước ${step.n}/${plan.steps.length}. Em báo ngay khi xong. (không cần trả lời)` };
}

/**
 * [2026-10-21 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 (Q125-0 / Q125-12 / Q125-15) — stop a job for good: the owner cancelled, or a NEW multi-step request
 * replaces it ("việc thứ hai thì hiểu là làm thay việc đang chạy"). Steps not finished are skipped with the reason; a step turn already running ends
 * on its own and the runner sees `cancelled` before settling it. `say` = a sentence sent here (null = the caller says it).
 */
export async function cancelQuestJob(tenantId: number, jobId: string, code: string, deps: QuestDeps, say: string | null): Promise<boolean> {
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw && raw.skill_id.startsWith("plan:") ? loadQuest(raw.contract_json, tenantId) : null;
  if (!q || !(await moveJob(tenantId, jobId, "cancelled", code))) return false;
  for (const r of await getSteps(jobId)) if (!["completed_verified", "skipped", "failed"].includes(r.status)) await setStep(jobId, r.step_id, "skipped", [], { error_code: code });
  await tell(tenantId, jobId, "completed", q);
  if (say) await deps.send(q.seed, say);
  log.info({ jobId, code }, "Huỷ việc nền");
  return true;
}

/**
 * [2026-10-24 09:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-2 (owner ok 2026-10-24) — an open job that has not moved for hours (stale, quest-inbox `jobLiveness`) is CLOSED
 * as completed_partial: products already made stay (Quest Map, journal), the steps that never ran are skipped with `code`, no message is sent (the owner is writing about
 * something else right now). A queued job cannot end partial ⇒ cancelled. Never touches a finished job.
 */
export async function closeStaleQuestJob(tenantId: number, jobId: string, code: string): Promise<boolean> {
  const raw = await getDb().get<{ contract_json: string; skill_id: string; status: string }>("SELECT contract_json, skill_id, status FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw && raw.skill_id.startsWith("plan:") ? loadQuest(raw.contract_json, tenantId) : null;
  if (!raw || !q) return false;
  if (!(await moveJob(tenantId, jobId, raw.status === "queued" ? "cancelled" : "completed_partial", code))) return false;
  for (const r of await getSteps(jobId)) if (!["completed_verified", "submitted_unverified", "skipped", "failed"].includes(r.status)) await setStep(jobId, r.step_id, "skipped", [], { error_code: code });
  await tell(tenantId, jobId, "completed", q);
  log.info({ jobId, code, from: raw.status }, "Đóng việc nền treo (làm được một phần)");
  return true;
}

/** the asks as stored NOW (an answer from the Quest Map changes them while the runner holds an older copy) */
async function freshAsks(tenantId: number, jobId: string): Promise<QuestContext["asks"] | null> {
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  return raw ? (loadQuest(raw.contract_json, tenantId)?.context.asks ?? null) : null;
}

/** `fv:<family>:v<n>` ⇒ the family (R-FILE-VERSION) */
const familyOf = (ref: string | null): string | null => /^fv:([^:]+):v\d+$/.exec(ref ?? "")?.[1] ?? null;

/**
 * [2026-10-21 12:30 PM Johnny Chu - Chu Hoàng Anh] R-PROMPT-CHAIN PC-5 (D125-5: default 3, hard cap 5; QUEST_PARALLEL=1 ⇒ always one by one) — a LIGHT step may run in a
 * wave: it calls a tool, is R0/R1, makes no product and needs no review (finding / reading). It cannot end in a draft, an owner question or a file
 * fix, so steps of a wave never race on one job decision; every turn still takes a tenant turn slot (acquireTurnSlot) like any turn.
 */
export const QUEST_PARALLEL_HARD = 5;
/** [2026-10-21 11:50 PM Johnny Chu - Chu Hoàng Anh] S127-B19 — the code a step turn returns when the provider rate-limited it (429), and the jobs that run one by one after one */
export const RATE_LIMITED = "rate_limited";
/** a step run alone that met a 429 waits RATE_BACKOFF_MS × n and runs again, at most RATE_RETRIES times (never past the job's deadline) */
export const RATE_RETRIES = 2;
export const RATE_BACKOFF_MS = 20_000;
const waveBackoff = new Set<string>();
/** tests: forget which jobs backed off */
export function resetWaveBackoff(): void {
  waveBackoff.clear();
}
/** [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 `limits.parallel`: the number's override > cell > env QUEST_PARALLEL > 3, clamped to 1…5 */
export function questParallel(accountId: string | null = null): number {
  return Math.min(QUEST_PARALLEL_HARD, limitOf("QUEST_PARALLEL", accountId));
}
export const parallelOk = (s: PlanStep): boolean => !!s.agent.executor && (s.risk === "R0" || s.risk === "R1") && !s.review && !s.product;

/** one light step of a wave: run ⇒ code gate (one targeted fix round) ⇒ settle. Never ends the job itself — the wave decides */
async function runLightStep(q: Loaded, jobId: string, step: PlanStep, deps: QuestDeps, wave: { id: string; width: number } | null = null): Promise<{ kind: "done" | "failed"; step: PlanStep; code?: string }> {
  const { plan, seed } = q;
  const tenantId = seed.tenantId;
  const rubric = rubricOfContract(q, step.id).length ? rubricOfContract(q, step.id) : rubricOf(step, { asks: q.context.asks ?? [], skillColumns: q.skill?.plan.output.columns ?? [] });
  let fix: string | null = null;
  let attempt = (await getSteps(jobId)).find((r) => r.step_id === step.id)?.attempts ?? 0;
  // [2026-10-24 02:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 DP-3 (R-DISPATCH D-10) — a ⚡ direct step of a parallel wave is ONE tool call too (it ran a full worker turn before); a failed direct
  // call (not a 429) moves the step to the agent road for the next round and is recorded (control.escalated, D-9)
  let direct = dispatchMode() === "on" && stepMode(step) === "direct" && !!step.tool && !!step.inputs && !!deps.runTool && !((await controlOf(tenantId, jobId))?.escalated ?? []).includes(step.id);
  for (let round = 0; round < 2; round++) {
    attempt += 1;
    const att = await beginAttempt(jobId, step.id, attempt);
    questLog(jobId, { step: step.id, kind: "step", text: `▶ Bước ${step.n}/${plan.steps.length} (song song)${direct ? " ⚡" : ""}${attempt > 1 ? ` lần ${attempt}` : ""}: ${clipWords(plainStepText(plan, step.do), 90)}` });
    await tell(tenantId, jobId, "progressed", q, step.id);
    const prev = finishedMap(await getSteps(jobId));
    const level = contextLevel({ request: q.context.request || plan.goal, recent: q.context.recent, prior: priorOutputs(plan, prev), step, journal: q.context.journal, rubric });
    if (level < minLevelOf(step)) {
      await setStep(jobId, step.id, "failed", [], { error_code: "context_insufficient" });
      await tell(tenantId, jobId, "progressed", q, step.id);
      return { kind: "failed", step, code: "context_insufficient" };
    }
    const notes = await takeNotes(tenantId, jobId, step.id);
    const env = stepEnvelopeInput(plan, step, prev, fix, deps.recentDocs(seed), { skill: q.skill, context: { ...q.context, request: q.context.request || plan.goal }, notes, rubric, task: agentTaskOf(q, step, jobId, attempt) });
    const prompt = stepEnvelope(env);
    const tw = traceStart(att.idempotency_key, step, level, env, prompt, wave);
    const resolved = direct ? resolveInputs(step.inputs!, runCtxOf(q, prev)) : null;
    const directInput = resolved?.ok ? resolved.values : null;
    const r = await (directInput
      ? deps.runTool!({ seed, jobId, step, tool: step.tool!, input: directInput, attempt, hold: false })
      : deps.runStep({ seed, jobId, step, tools: stepToolsOf(q, step), prompt, attempt, skill: q.skill, hold: false, maxToolCalls: maxToolCallsOf(step) }))
      .catch((err: unknown): StepRunResult => ({ ok: false, text: "", toolsOk: [], toolsFailed: [], toolOutputs: [], files: [], usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, errorCode: err instanceof Error && /circuit/i.test(err.message) ? "tenant_circuit_open" : "step_error" }));
    let out = outputOf(jobId, step, attempt, r, new Date(deps.now()).toISOString());
    await finishAttempt(att.idempotency_key, { status: out.status === "ok" ? "ok" : "failed", result_ref: out.artifact_ref ?? "", error_code: out.error_code ?? "" });
    tw.r = r;
    log.info({ jobId, step: step.id, attempt, road: directInput ? "direct" : direct ? "agent_escalated" : stepMode(step), tool: directInput ? step.tool : null, wave: true }, "Đường chạy của bước (R-DISPATCH)");
    await traceWrite(tw);
    if (await isCancelled(tenantId, jobId)) return { kind: "done", step };
    // DP-3: a direct call that failed (a 429 stays on the rate road) or whose addresses did not resolve ⇒ the agent road next round, recorded once
    if (direct && (!directInput || (out.status !== "ok" && out.error_code !== RATE_LIMITED)) && round === 0) {
      direct = false;
      await saveControl(tenantId, jobId, (c) => ({ ...c, escalated: [...new Set([...(c.escalated ?? []), step.id])] })).catch(() => null);
      questLog(jobId, { step: step.id, kind: "info", text: `⚡→ vai: gọi thẳng ${directInput ? `lỗi (${out.error_code ?? "lỗi"})` : "thiếu tham số"} — giao trợ lý con làm bước này` });
      if (directInput) continue;
    }
    if (out.status !== "ok") {
      await setStepCheckpoint(jobId, step.id, { output: out, reviews: [] });
      await setStep(jobId, step.id, "failed", [], { error_code: out.error_code ?? "step_failed" });
      await tell(tenantId, jobId, "progressed", q, step.id);
      return { kind: "failed", step, code: out.error_code ?? "step_failed" };
    }
    // [2026-10-22 04:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-4: a light step of a wave goes through the SAME Gate Engine as any step (one source of checks); a wave step never
    // opens an owner question (it is R0/R1, no product) — a G4 ask stays a warning in its report
    const gateInL = (o: StepOutput, rr: StepRunResult) => ({ jobId, stepId: step.id, attempt, role: roleOf(step), schemaId: schemaIdOfRole(roleOf(step)), summary: o.summary, data: o.data ?? null, family: null, priorFamily: null, evidenceRefs: o.evidence_ref, files: rr.files, toolsOk: rr.toolsOk, toolsFailed: rr.toolsFailed.map((t) => t.name), toolOutputs: rr.toolOutputs, allow: stepToolsOf(q, step), maxToolCalls: maxToolCallsOf(step), risk: step.risk, product: false, now: new Date(deps.now()), enforceG2: g2Enforced(seed.accountId) });
    const gateRepL = await runGates(gateInL(out, r), gateDepsOf(seed, deps));
    const problems = (gateRepL.fix?.codes ?? []) as GateProblem[];
    out = { ...out, contract: STEP_OUTPUT_CONTRACT_V11, chain: { level, gate: problems } };
    log.info({ jobId, step: step.id, attempt, level, gate: problems, verdict: gateRepL.verdict, wave: true }, "Cổng kiểm của mắt xích");
    tw.gate = { result: problems.length ? "fail" : "pass", codes: problems, fixSent: problems.length > 0 && round === 0, layers: gateLayersOf(gateRepL), verdict: gateRepL.verdict };
    await traceWrite(tw);
    questLog(jobId, { step: step.id, kind: "gate", text: problems.length ? `↺ Cổng kiểm chưa đạt: ${problems.join(", ")}` : `✓ Cổng kiểm đạt (ngữ cảnh C${level})` });
    if (problems.length && round === 0) {
      // [2026-10-21 10:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127: a format-only problem is fixed by ONE tool-less call first; only if that fails does the whole step run again
      const rf = await formatRound(q, jobId, step, r, problems, deps);
      const out2 = rf ? outputOf(jobId, step, attempt, rf, new Date(deps.now()).toISOString()) : null;
      const rep2 = out2 && rf ? await runGates(gateInL(out2, rf), gateDepsOf(seed, deps)) : null;
      if (out2 && rep2 && (rep2.fix?.codes ?? []).length === 0) {
        out = { ...out2, contract: STEP_OUTPUT_CONTRACT_V11, chain: { level, gate: [] } };
        tw.r = rf;
        tw.gate = { result: "pass", codes: ["format_fix", ...problems], fixSent: true, layers: gateLayersOf(rep2), verdict: rep2.verdict };
        await traceWrite(tw);
        await settleStep(q, step, { output: out, reviews: [] }, deps, attempt, []);
        return { kind: "done", step };
      }
      fix = gateFix(problems, { role: roleOf(step) });
      await setStepCheckpoint(jobId, step.id, { output: out, reviews: [] });
      continue;
    }
    await settleStep(q, step, { output: out, reviews: [] }, deps, attempt, []);
    return { kind: "done", step };
  }
  return { kind: "done", step };
}

// ── C3 (D125-19): the owner's controls of a job — pause / resume / cancel / skip a step / a note — from Zalo or the Quest Map ─────────────
// [2026-10-21 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 C3 — kept in the contract's cell-only `inputs.control` (no table). A pause takes effect at the
// next step boundary (a step turn already running finishes); a paused job waits as `waiting_approval` with no question; the paused time is not counted
// against the job's deadline (like an owner question, Q125-9).
// [2026-10-21 09:10 PM Johnny Chu - Chu Hoàng Anh] C3 — + `redo`: a finished step runs again (owner's words = the fix); the finished steps that USED it run
// again after it (their result is stale). Each entry is taken once, when the loop reaches that step; a file step keeps its family (v+1, R-FILE-VERSION).
export type QuestRedo = { step_id: string; text: string; at: string; cause: string | null };
export type QuestControl = { /** [2026-10-22 11:52 PM Johnny Chu - Chu Hoàng Anh] S128-B5: a retry job carries its own budget + the job it continues */ budget?: number; retry_of?: string; paused?: boolean; paused_at?: string | null; paused_ms?: number; redo?: QuestRedo[]; /** S128-B1/B4: every owner question of the job + the answer (cap + data) */ asked?: OwnerAsked[]; /** S127-FB4: the step the owner chose to finish as a normal chat turn (RF-4) — the runner waits for that turn to settle it */ continue_single?: string; /** [2026-10-23 08:19 PM Johnny Chu - Chu Hoàng Anh] S127-OR10: the Quest Map link could not be sent at the start — retry at the next step report */ link_pending?: boolean; /** [2026-10-24 01:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (web-83 review) — steps planned ⚡ direct that the runner moved to the agent road (D-9); read by the Quest Map and on resume */ escalated?: string[] };
export type QuestControlAction = "pause" | "resume" | "cancel" | "skip" | "redo" | "note";

async function contractRow(tenantId: number, jobId: string): Promise<{ c: { inputs?: Record<string, unknown> } & Record<string, unknown> } | null> {
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!raw) return null;
  try {
    return { c: JSON.parse(raw.contract_json) as { inputs?: Record<string, unknown> } & Record<string, unknown> };
  } catch {
    return null;
  }
}

export async function controlOf(tenantId: number, jobId: string): Promise<QuestControl | null> {
  const r = await contractRow(tenantId, jobId);
  const ctl = r?.c.inputs?.control;
  return ctl && typeof ctl === "object" ? (ctl as QuestControl) : null;
}

export async function saveControl(tenantId: number, jobId: string, patch: (cur: QuestControl) => QuestControl): Promise<QuestControl | null> {
  const r = await contractRow(tenantId, jobId);
  if (!r) return null;
  const cur = (r.c.inputs?.control && typeof r.c.inputs.control === "object" ? r.c.inputs.control : {}) as QuestControl;
  const next = patch(cur);
  r.c.inputs = { ...(r.c.inputs ?? {}), control: next };
  await getDb().run("UPDATE assistant_jobs SET contract_json = ? WHERE tenant_id = ? AND job_id = ?", [JSON.stringify(r.c), tenantId, jobId]);
  return next;
}

/** C3 redo: the entry for this step (removed — it is used once) */
async function takeRedo(tenantId: number, jobId: string, stepId: string): Promise<QuestRedo | null> {
  let hit: QuestRedo | null = null;
  if (!(await controlOf(tenantId, jobId))?.redo?.some((x) => x.step_id === stepId)) return null;
  await saveControl(tenantId, jobId, (c) => {
    hit = c.redo?.find((x) => x.step_id === stepId) ?? null;
    return { ...c, redo: (c.redo ?? []).filter((x) => x.step_id !== stepId) };
  });
  return hit;
}

/** the steps that use `stepId`, directly or through another step (plan order) */
const usersOf = (plan: Loaded["plan"], stepId: string): PlanStep[] => {
  const hit = new Set([stepId]);
  for (const s of plan.steps) if (s.depends_on.some((d) => hit.has(d))) hit.add(s.id);
  return plan.steps.filter((s) => s.id !== stepId && hit.has(s.id));
};

/** paused time so far (ms) — not counted against the job's deadline */
const pausedMs = (ctl: QuestControl | null, nowMs: number): number => (ctl?.paused_ms ?? 0) + (ctl?.paused && ctl.paused_at ? Math.max(0, nowMs - Date.parse(ctl.paused_at)) : 0);

/**
 * One owner control (Zalo words or a Quest Map button). Returns the sentence for the chat and whether it applied.
 *   pause  — the job stops at the next step boundary (the step that runs ends first) · resume — it goes on from the checkpoint
 *   cancel — the job ends (cancelled) · skip — a PENDING step nothing else depends on is skipped · note — words for the next step boundary
 *   redo   — a FINISHED step (or one the owner skipped) runs again with the owner's words; the finished steps that used it run again too
 */
export async function questControl(tenantId: number, jobId: string, action: QuestControlAction, deps: QuestDeps, o: { stepId?: string | null; text?: string } = {}): Promise<{ ok: boolean; code: string; text: string }> {
  const job = await getJob(tenantId, jobId);
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw && raw.skill_id.startsWith("plan:") ? loadQuest(raw.contract_json, tenantId) : null;
  if (!job || !q) return { ok: false, code: "job_not_found", text: "Không có việc này." };
  if (["completed_verified", "completed_partial", "failed", "cancelled"].includes(job.status)) return { ok: false, code: "job_finished", text: `Việc «${q.plan.goal.slice(0, 80)}» đã xong rồi ạ.` };
  const at = new Date(deps.now()).toISOString();
  const ctl = await controlOf(tenantId, jobId);
  const gateOpen = !!openGateOf(await getSteps(jobId));
  if (action === "cancel") {
    const ok = await cancelQuestJob(tenantId, jobId, "owner_cancel", deps, null);
    if (ok) questLog(jobId, { step: null, kind: "owner", text: "Chủ huỷ việc" });
    return ok ? { ok, code: "cancelled", text: `⏹ Dạ, em dừng việc «${q.plan.goal.slice(0, 80)}» theo ý anh.` } : { ok, code: "cancel_failed", text: "Chưa huỷ được, anh thử lại giúp em." };
  }
  if (action === "pause") {
    if (ctl?.paused) return { ok: true, code: "already_paused", text: "Việc đang tạm dừng rồi ạ — anh nhắn \"chạy tiếp\" khi muốn em làm tiếp." };
    if (gateOpen) return { ok: false, code: "waiting_owner", text: "Việc đang chờ anh trả lời câu hỏi — anh trả lời (hoặc nhắn \"huỷ\") là được ạ." };
    await saveControl(tenantId, jobId, (c) => ({ ...c, paused: true, paused_at: at }));
    questLog(jobId, { step: null, kind: "owner", text: "Chủ tạm dừng — dừng sau bước đang chạy" });
    await tell(tenantId, jobId, "progressed", q);
    return { ok: true, code: "paused", text: "⏸ Dạ, em tạm dừng việc sau bước đang chạy. Anh nhắn \"chạy tiếp\" (hoặc bấm trên bản đồ việc) khi muốn em làm tiếp." };
  }
  if (action === "resume") {
    if (!ctl?.paused) return { ok: true, code: "not_paused", text: "Việc vẫn đang chạy ạ." };
    await saveControl(tenantId, jobId, (c) => ({ ...c, paused: false, paused_at: null, paused_ms: (c.paused_ms ?? 0) + (c.paused_at ? Math.max(0, deps.now() - Date.parse(c.paused_at)) : 0) }));
    questLog(jobId, { step: null, kind: "owner", text: "Chủ cho chạy tiếp" });
    if (job.status === "waiting_approval" && !gateOpen) await moveJob(tenantId, jobId, "queued");
    await tell(tenantId, jobId, "progressed", q);
    void runQuestJob(tenantId, jobId, deps);
    return { ok: true, code: "resumed", text: "▶ Dạ, em làm tiếp từ bước đang dở. (không cần trả lời)" };
  }
  if (action === "skip") {
    const step = q.plan.steps.find((x) => x.id === o.stepId);
    const row = step ? (await getSteps(jobId)).find((r) => r.step_id === step.id) : undefined;
    if (!step || !row) return { ok: false, code: "step_unknown", text: "Không có bước này." };
    if (row.status !== "pending") return { ok: false, code: "step_not_pending", text: `Bước ${step.n} đang chạy hoặc đã xong — không bỏ được.` };
    const needed = q.plan.steps.filter((x) => x.depends_on.includes(step.id));
    if (needed.length) return { ok: false, code: "step_needed", text: `Bước ${needed.map((x) => x.n).join(", ")} cần kết quả của bước ${step.n} — không bỏ được bước này.` };
    await setStep(jobId, step.id, "skipped", [], { error_code: "owner_skip" });
    questLog(jobId, { step: step.id, kind: "owner", text: `Chủ bỏ bước ${step.n}` });
    await tell(tenantId, jobId, "progressed", q, step.id);
    return { ok: true, code: "skipped", text: `⏭ Dạ, em bỏ bước ${step.n}: ${clipWords(plainStepText(q.plan, step.do), 80)}. (không cần trả lời)` };
  }
  if (action === "redo") {
    const step = q.plan.steps.find((x) => x.id === o.stepId);
    const rows = await getSteps(jobId);
    const row = step ? rows.find((r) => r.step_id === step.id) : undefined;
    if (!step || !row) return { ok: false, code: "step_unknown", text: "Không có bước này." };
    if (gateOpen) return { ok: false, code: "waiting_owner", text: "Việc đang chờ anh trả lời câu hỏi — anh trả lời trước giúp em rồi mới làm lại bước khác." };
    const ownerSkipped = row.status === "skipped" && row.error_code === "owner_skip";
    if (row.status !== "completed_verified" && !ownerSkipped) return { ok: false, code: "step_not_done", text: `Bước ${step.n} chưa xong — anh nhắn thêm ý, em áp vào bước đó luôn ạ.` };
    const users = usersOf(q.plan, step.id);
    const statusOf = (id: string) => rows.find((r) => r.step_id === id)?.status;
    const busy = users.filter((s) => statusOf(s.id) === "running");
    if (busy.length) return { ok: false, code: "step_busy", text: `Bước ${busy.map((s) => s.n).join(", ")} đang dùng kết quả bước ${step.n} — anh chờ bước đó xong rồi bấm làm lại giúp em.` };
    const again = users.filter((s) => statusOf(s.id) === "completed_verified");
    const words = (o.text ?? "").trim().slice(0, 500);
    const entries: QuestRedo[] = [{ step_id: step.id, text: words, at, cause: null }, ...again.map((s) => ({ step_id: s.id, text: "", at, cause: step.id }))];
    await saveControl(tenantId, jobId, (c) => ({ ...c, redo: [...(c.redo ?? []).filter((x) => !entries.some((e) => e.step_id === x.step_id)), ...entries] }));
    for (const e of entries) await setStep(jobId, e.step_id, "pending");
    questLog(jobId, { step: step.id, kind: "owner", text: `Chủ cho làm lại bước ${step.n}${words ? `: ${words.slice(0, 120)}` : ""}` });
    await tell(tenantId, jobId, "progressed", q, step.id);
    if (job.status === "queued") void runQuestJob(tenantId, jobId, deps); // nothing runs it now; a running job picks it up after its current step (one more pass)
    const tail = again.length ? ` và bước ${again.map((s) => s.n).join(", ")} (dùng kết quả bước ${step.n})` : "";
    const when = ctl?.paused ? " Việc đang tạm dừng — anh nhắn \"chạy tiếp\" là em làm." : " (không cần trả lời)";
    return { ok: true, code: "redo", text: `↺ Dạ, em làm lại bước ${step.n}${tail}${words ? ` theo ý anh: «${clipWords(words, 120)}»` : ""}.${when}` };
  }
  const words = (o.text ?? "").trim();
  if (!words) return { ok: false, code: "note_empty", text: "Anh nhắn nội dung cần thêm giúp em." };
  const ok = await addQuestNote(tenantId, jobId, words, at);
  if (ok) questLog(jobId, { step: null, kind: "owner", text: `Chủ nhờ thêm: ${words.slice(0, 120)}` });
  return ok ? { ok, code: "noted", text: "📝 Dạ em ghi nhận — em áp ý này vào bước tới của việc đang làm. (không cần trả lời)" } : { ok, code: "note_full", text: "Đang có nhiều ý chờ áp dụng — anh chờ bước này xong giúp em." };
}

/** C3: the Quest Map hears a step's tool calls while the step runs (one event per job at most every QUEST_PING_MS) */
export const QUEST_PING_MS = 4000;
const pinged = new Map<string, number>();
export async function questStepEvent(tenantId: number, jobId: string, stepId: string, e: { event: string; data: Record<string, unknown> }, nowMs = Date.now()): Promise<void> {
  const tool = typeof e.data.tool === "string" ? e.data.tool : "";
  if (e.event === "tool_started" && tool) questLog(jobId, { step: stepId, kind: "tool", text: `đang ${toolSay(tool)}…` });
  else if (e.event === "tool_done" && tool) questLog(jobId, { step: stepId, kind: "tool", text: `${e.data.ok === false ? "✖ lỗi khi" : "✓ xong"} ${toolSay(tool)}${typeof e.data.ms === "number" ? ` (${Math.round(e.data.ms / 100) / 10}s)` : ""}` });
  else return;
  if (nowMs - (pinged.get(jobId) ?? 0) < QUEST_PING_MS) return;
  pinged.set(jobId, nowMs);
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]).catch(() => undefined);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (q) await tell(tenantId, jobId, "progressed", q, stepId).catch(() => {});
}

const isCancelled = async (tenantId: number, jobId: string): Promise<boolean> => (await getJob(tenantId, jobId))?.status === "cancelled";

/**
 * [2026-10-21 11:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (doc 30 §4.3, M1 "messages typed while the agent works are queued") — what the owner
 * adds WHILE the job runs: kept in the contract's cell-only `inputs.notes` (no table), applied at the next step boundary — the next step's prompt, or one
 * more fix round of the product step that just ran. Each note is applied once (`step` = where it went).
 */
export type QuestNote = { at: string; text: string; step: string | null };
export const QUEST_NOTES_MAX = 10;

async function notesRow(tenantId: number, jobId: string): Promise<{ c: { inputs?: Record<string, unknown> } & Record<string, unknown>; notes: QuestNote[] } | null> {
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw.contract_json) as { inputs?: Record<string, unknown> } & Record<string, unknown>;
    const list = Array.isArray(c.inputs?.notes) ? (c.inputs!.notes as unknown[]) : [];
    const notes = list.filter((n): n is QuestNote => !!n && typeof (n as QuestNote).text === "string" && typeof (n as QuestNote).at === "string").map((n) => ({ at: n.at, text: n.text, step: typeof n.step === "string" ? n.step : null }));
    return { c, notes };
  } catch {
    return null;
  }
}

async function saveNotes(tenantId: number, jobId: string, c: { inputs?: Record<string, unknown> } & Record<string, unknown>, notes: QuestNote[]): Promise<void> {
  c.inputs = { ...(c.inputs ?? {}), notes: notes.slice(-QUEST_NOTES_MAX * 2) };
  await getDb().run("UPDATE assistant_jobs SET contract_json = ? WHERE tenant_id = ? AND job_id = ?", [JSON.stringify(c), tenantId, jobId]);
}

/** queue one owner note for a running job; false = no such job / too many waiting */
export async function addQuestNote(tenantId: number, jobId: string, text: string, at: string): Promise<boolean> {
  const r = await notesRow(tenantId, jobId);
  if (!r || r.notes.filter((n) => !n.step).length >= QUEST_NOTES_MAX) return false;
  await saveNotes(tenantId, jobId, r.c, [...r.notes, { at, text: text.trim().slice(0, 500), step: null }]);
  return true;
}

/** the notes not applied yet ⇒ marked as applied to `stepId` and returned */
async function takeNotes(tenantId: number, jobId: string, stepId: string): Promise<string[]> {
  const r = await notesRow(tenantId, jobId);
  const open = r?.notes.filter((n) => !n.step) ?? [];
  if (!r || open.length === 0) return [];
  await saveNotes(tenantId, jobId, r.c, r.notes.map((n) => (n.step ? n : { ...n, step: stepId })));
  log.info({ jobId, step: stepId, notes: open.length }, "Áp tin chủ nhắn thêm vào bước");
  return open.map((n) => n.text);
}

/** the final delivery is a real step row `assemble` (compose, created with the job): its checkpoint holds the delivery text + its one review */
export const ASSEMBLE_STEP = "assemble";
type AssembleRow = { state: ProgressState; review: Review | null; artifact_ref: string | null };

function assembleOf(rows: StepRow[]): AssembleRow {
  const a = rows.find((r) => r.step_id === ASSEMBLE_STEP);
  if (!a) return { state: "pending", review: null, artifact_ref: null };
  const ck = stepCheckpointOf(a);
  const review = ck?.reviews[ck.reviews.length - 1] ?? null;
  const state: ProgressState = a.status === "pending" ? "pending" : a.status === "running" ? "reviewing" : a.status === "failed" ? "failed" : a.status === "completed_verified" && review?.verdict === "pass" ? "done" : "blocked";
  return { state, review, artifact_ref: ck?.output.artifact_ref ?? null };
}

export async function questViewOf(tenantId: number, jobId: string, q: Loaded) {
  const job = await getDb().get<{ job_id: string; status: JobStatus; event_seq: number; updated_at: string }>("SELECT job_id, status, event_seq, updated_at FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!job) return null;
  const all = await getSteps(jobId);
  const rows = all.filter((s) => s.step_id !== ASSEMBLE_STEP);
  const asm = assembleOf(all);
  // [2026-10-21 09:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B7 — every attempt (link-trace@1, migration 058) ⇒ quest-view@1.3.0: tokens / ms per node = sum of attempts; work vs review tokens of THIS job
  const traces = await attemptTraces(jobId).catch(() => []);
  const byKind = traces.reduce((k, a) => (a.trace ? { work: k.work + a.trace.usage.in + a.trace.usage.out, review: k.review + (a.trace.review ? a.trace.review.usage.in + a.trace.review.usage.out : 0) } : k), { work: 0, review: 0 });
  return buildQuestView({
    traces: traces.map((a) => ({ step_id: a.step_id, attempt_no: a.attempt_no, trace: a.trace })),
    ...(traces.some((a) => a.trace) ? { byKind } : {}),
    job,
    contract: q.contract,
    plan: q.plan,
    steps: rows.map((s) => ({ step_id: s.step_id, status: s.status, attempts: s.attempts, evidence_json: s.evidence_json, checkpoint: stepCheckpointOf(s), error_code: s.error_code })),
    assemble: { state: asm.state, review: asm.review, artifact_ref: asm.artifact_ref },
    repairs: q.contract.plan_ref?.round ?? 0, // S127-B14: replans applied
    link: q.contract.execution_policy.report.quest_link,
    skill: q.skill ? { name: q.skill.name, version: q.skill.version } : null,
    gate: openGateOf(rows)?.gate ?? null,
    // S127-FB6 / FB5: the newest continuation of the job (open or resolved) + the job this one continues
    continuation: rows.map((r) => stepCheckpointOf(r)?.continuation).filter((c): c is Continuation => !!c).sort((a, b) => (a.opened_at < b.opened_at ? 1 : -1))[0] ?? null,
    continuesFrom: (q.contract.inputs as { continues?: { job_id?: string } }).continues?.job_id ?? null,
    log: questLogOf(jobId),
    paused: (await controlOf(tenantId, jobId))?.paused === true,
    asks: (await freshAsks(tenantId, jobId)) ?? q.context.asks ?? [],
    skillProbe: skillProbeOfContract(q.contract),
    delegation: ((q.contract.inputs as { delegation?: Record<string, string[]> }).delegation ?? null), // S127-B20: quest-view@1.6 nodes[].pieces
    feedback: feedbackOfAssemble(all), // S127-C3 (quest-view@1.5.0)
    finalOutput: finalOutputOfAssemble(all), // [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] S128-B15 (quest-view@1.7.0)
    escalated: (await controlOf(tenantId, jobId))?.escalated ?? [], // PHASE-0.130 W4: quest-view@1.10 nodes[].escalated
  });
}

/** S128-B15 — the final-output@1 of the assemble checkpoint for the Map: schema + time only (the XML stays in the checkpoint, ③ of the dashboard shows it) */
function finalOutputOfAssemble(all: StepRow[]): { schema_id: string; at: string } | null {
  const a = all.find((r) => r.step_id === ASSEMBLE_STEP);
  const f = a ? (stepCheckpointOf(a)?.output.data as { final_output?: { schema_id?: unknown; at?: unknown } } | undefined)?.final_output : undefined;
  return f && typeof f.schema_id === "string" && typeof f.at === "string" ? { schema_id: f.schema_id, at: f.at } : null;
}

/** [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3 — the feedback box of the assemble checkpoint for the Map (verdicts + whether it may still ask), or null */
function feedbackOfAssemble(all: StepRow[], nowMs = Date.now()): QuestRowsFeedback {
  const a = all.find((r) => r.step_id === ASSEMBLE_STEP);
  const box = a ? (stepCheckpointOf(a)?.output.data as { feedback?: { open_until?: unknown; items?: unknown } } | undefined)?.feedback : undefined;
  if (!box || typeof box.open_until !== "string" || !Array.isArray(box.items)) return null;
  const items = (box.items as { verdict?: string; at?: string; source?: string }[])
    .filter((x) => (x.verdict === "up" || x.verdict === "down" || x.verdict === "fix") && typeof x.at === "string" && (x.source === "zalo_reply" || x.source === "map" || x.source === "web"))
    .map((x) => ({ verdict: x.verdict as "up" | "down" | "fix", at: x.at!, source: x.source as "zalo_reply" | "map" | "web" }));
  return { open: Date.parse(box.open_until) > nowMs && items.length === 0, open_until: box.open_until, items };
}
type QuestRowsFeedback = { open: boolean; open_until: string; items: { verdict: "up" | "down" | "fix"; at: string; source: "zalo_reply" | "map" | "web" }[] } | null;

/** [2026-10-21 10:19 PM Johnny Chu - Chu Hoàng Anh] the skill-probe@1 the job was opened with (a job made before it ⇒ null) */
function skillProbeOfContract(c: JobContractV11): SkillProbe | null {
  const p = skillProbeSchema.safeParse((c.inputs as { skill_probe?: unknown }).skill_probe);
  return p.success ? p.data : null;
}

/** job-result@1 of a planned job (references only); the assemble line is outside the step rows */
/** [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3 — send the job's newest Map snapshot again (a `progressed` event; the job status stays what it is). Never throws. */
export async function questRefreshView(tenantId: number, jobId: string): Promise<void> {
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]).catch(() => undefined);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (q) await tell(tenantId, jobId, "progressed", q).catch(() => undefined);
}

export async function questJobResult(tenantId: number, jobId: string): Promise<JobResult | null> {
  const row = await getDb().get<{ job_id: string; status: string; skill_id: string; skill_version: number; created_at: string; finished_at: string | null }>("SELECT job_id, status, skill_id, skill_version, created_at, finished_at FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!row) return null;
  const evidence: Evidence[] = [];
  const artifacts: JobResult["artifacts"] = [];
  const steps = (await getSteps(jobId)).map((s) => {
    const ev = JSON.parse(s.evidence_json || "[]") as Evidence[];
    const ids = ev.map((e, i) => { const id = `evi_${s.step_id}_${i + 1}`.slice(0, 44); evidence.push({ ...e, id }); return id; });
    const o = stepCheckpointOf(s)?.output;
    if (o?.artifact && o.artifact_ref) artifacts.push({ id: s.step_id, kind: o.artifact.kind, ref: o.artifact_ref });
    return { step_id: s.step_id, executor: s.executor_id, status: s.status, attempts: s.attempts, evidence: ids, ...(/^[0-9a-f]{64}$/.test(s.approved_by) ? { approved_by: s.approved_by } : {}) };
  });
  const out: JobResult = { contract: JOB_RESULT_CONTRACT, job_id: row.job_id, status: row.status as JobResult["status"], skill: { id: row.skill_id, version: row.skill_version }, steps, evidence, artifacts: artifacts.slice(0, 20), ledger: { rows: 0, llm_rows: 0 }, outcome: null, started_at: row.created_at, completed_at: row.finished_at };
  const p = jobResultSchema.safeParse(out);
  return p.success ? p.data : null;
}

/** a step's text with the internal result keys (ket_qua_nghien_cuu…) said in words — the owner never sees a code name */
export function plainStepText(plan: Plan, text: string): string {
  let t = text;
  // [2026-10-21 09:20 PM Johnny Chu - Chu Hoàng Anh] C3 — a key is replaced only as a whole token, and a one-word key ("tin") never: it is a Vietnamese word
  // too ("Tra thêm tin tức mới" became "Tra thêm kết quả bước trước tức mới" in the live log)
  for (const k of plan.steps.flatMap((x) => (x.out && /[_0-9]/.test(x.out) ? [x.out] : []))) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${k.replace(/[^a-z0-9_]/g, "")}(?![\\p{L}\\p{N}_])`, "gu"), "kết quả bước trước");
  return t.replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/g, "kết quả bước trước");
}

/** cut at a word / sentence end, never inside a word ("ưu t.", "Lai và cộng sự," — case 2026-10-20 23:28) */
export function clipWords(s: string, n: number): string {
  const t = s.trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  const at = end >= n * 0.6 ? end + 1 : /\s/.test(t[n] ?? "") ? n : cut.lastIndexOf(" ");
  return `${(at > 0 ? cut.slice(0, at) : cut).replace(/[\s,;:(–—-]+$/, "")}…`;
}

/** [2026-10-23 07:52 PM Johnny Chu - Chu Hoàng Anh] S127-OR7 (owner test 19:44: "……." and ".." in the step messages) — ONE closing mark: keep a cut-off "…", else end with a single full stop */
export const sentenceEnd = (s: string): string => { const t = s.trim().replace(/[.\s]+$/, "").replace(/…+$/, "…"); return t.endsWith("…") ? t : `${t}.`; };
const stepLine = (plan: Plan, step: PlanStep, text: string): string => `${text} — bước ${step.n}/${plan.steps.length}: ${clipWords(plainStepText(plan, step.do), 90)}`;

/** read a step row's checkpoint map (finished steps only) */
function finishedMap(rows: StepRow[]): Map<string, StepCheckpoint> {
  const m = new Map<string, StepCheckpoint>();
  for (const r of rows) {
    const ck = stepCheckpointOf(r);
    if (ck && (r.status === "completed_verified" || r.status === "waiting_approval")) m.set(r.step_id, ck);
  }
  return m;
}

/**
 * Run (or resume) a planned job until it ends or waits for the owner. Never throws.
 */
export async function runQuestJob(tenantId: number, jobId: string, deps: QuestDeps): Promise<void> {
  if (running.has(jobId)) return;
  running.add(jobId);
  try {
    await runInner(tenantId, jobId, deps);
  } catch (err) {
    log.error({ tenantId, jobId, err: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }, "Việc nền lỗi ngoài dự kiến");
    await moveJob(tenantId, jobId, "failed", "runner_error").catch(() => false);
  } finally {
    running.delete(jobId);
  }
}

async function runInner(tenantId: number, jobId: string, deps: QuestDeps): Promise<void> {
  const job = await getJob(tenantId, jobId);
  if (!job || ["completed_verified", "completed_partial", "failed", "cancelled", "waiting_approval", "blocked_permission"].includes(job.status)) return;
  const raw = await getDb().get<{ contract_json: string; created_at: string }>("SELECT contract_json, created_at FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (!q) {
    await moveJob(tenantId, jobId, "failed", "contract_unreadable");
    return;
  }
  if (!(await claimLease(tenantId, jobId, WORKER, deps.now()))) return;
  const { plan, seed } = q;
  if (job.event_seq === 0) await tell(tenantId, jobId, "requested", q);
  // Q1.7 (Q125-9): time spent waiting for the owner does not count against the job's deadline
  const deadline = Date.parse(raw!.created_at) + q.contract.execution_policy.deadline_s * 1000 + waitedMs(await getSteps(jobId), deps.now()) + pausedMs(await controlOf(tenantId, jobId), deps.now());

  // [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-9 (PC-12): the next step is the first READY one of the DAG (every dependency accepted / skipped by the owner), not the next in the list;
  // a step picked twice in a row with the same status ⇒ runner_stuck (never an endless loop). Plan order is already topological, so a sequential job runs as before.
  let lastPick: { id: string; status: string } | null = null;
  const failedHere = new Set<string>(); // steps THIS pass failed (deadline / budget / stuck) ⇒ the pass ends in finishJob, like the old `break`
  for (;;) {
    const rowsR = await getSteps(jobId);
    // a step a decision moved (waiting / blocked) or an earlier pass failed ⇒ the job is not ours to continue (as before)
    if (rowsR.some((r) => r.status === "waiting_approval" || r.status === "blocked_permission" || (r.status === "failed" && !failedHere.has(r.step_id)))) return;
    const step = plan.steps.find((s) => s.id === nextRunnable(plan, rowsR));
    if (!step) break;
    const stNow = rowsR.find((r) => r.step_id === step.id)?.status ?? "";
    if (lastPick && lastPick.id === step.id && lastPick.status === stNow) {
      log.error({ jobId, step: step.id, status: stNow }, "Vòng chạy chọn lại cùng một bước — hỏi chủ cách làm tiếp");
      return openContinuation(q, jobId, step, "runner_stuck", deps); // S127-FB3 (was: failed + finishJob)
    }
    lastPick = { id: step.id, status: stNow };
    if (await isCancelled(tenantId, jobId)) return; // Q1.7: replaced by a new request / cancelled by the owner
    // C3: the owner paused ⇒ stop at this boundary (the job waits with no question until "chạy tiếp")
    if ((await controlOf(tenantId, jobId))?.paused) {
      await moveJob(tenantId, jobId, "waiting_approval");
      questLog(jobId, { step: null, kind: "info", text: "Đã tạm dừng — chờ chủ cho chạy tiếp" });
      await tell(tenantId, jobId, "progressed", q);
      return;
    }
    const rows = await getSteps(jobId);
    const row = rows.find((r) => r.step_id === step.id);
    if (!row) continue;
    if (row.status === "completed_verified" || row.status === "skipped") continue;
    if (row.status === "waiting_approval" || row.status === "blocked_permission" || row.status === "failed") return; // a decision / the owner moves it
    const redo = await takeRedo(tenantId, jobId, step.id); // C3: the owner asked to redo this step (or a step it uses)
    const ck = stepCheckpointOf(row);
    if (row.status === "unknown" && ck?.output.status === "ok" && step.risk !== "R2") {
      // restart in the middle: the checkpoint says the work was done ⇒ settle it from the checkpoint, never redo it blindly
      const st = await settleStep(q, step, ck, deps, ck.output.attempt, []);
      if (st !== "done") return;
      continue;
    }
    if (deps.now() > deadline) {
      return openContinuation(q, jobId, step, "deadline", deps); // S127-FB3 (was: failed + finishJob)
    }
    // [2026-10-22 04:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-2: the job's token budget — checked BEFORE a step starts (a running step always finishes); spent = every link + review of the job's traces
    // [2026-10-22 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B5 — the budget is SPLIT by step: this step gets budget − spent − reserve of the steps after it
    // (its tool loop stops there), the last product step still runs once when the budget is gone (grace); a retry may carry its own budget (control.budget)
    let stepCap = 0;
    {
      const budget = deps.tokenBudget ?? (await controlOf(tenantId, jobId))?.budget ?? getTuningForAccount(seed.accountId, "QUEST_TOKEN_BUDGET");
      const spent = (await attemptTraces(jobId).catch(() => [])).reduce((n, a) => n + (a.trace ? a.trace.usage.in + a.trace.usage.out + (a.trace.review ? a.trace.review.usage.in + a.trace.review.usage.out : 0) : 0), 0);
      const doneIds = new Set(rows.filter((r) => r.status === "completed_verified" || r.status === "skipped").map((r) => r.step_id));
      const later = plan.steps.filter((s) => s.id !== step.id && !doneIds.has(s.id));
      const bp = stepTokenPlan({ budget, spent, isProduct: !!step.product, laterProducts: later.filter((s) => !!s.product).length, laterOthers: later.filter((s) => !s.product).length });
      stepCap = bp.cap;
      if (bp.reason === "grace") {
        questLog(jobId, { step: step.id, kind: "info", text: `⚠ Đã dùng ${spent.toLocaleString("vi-VN")} / ${budget.toLocaleString("vi-VN")} token — em vẫn làm bước tạo sản phẩm này với trần ${bp.cap.toLocaleString("vi-VN")} token` });
        log.warn({ jobId, step: step.id, spent, budget, cap: bp.cap }, "Hết ngân sách nhưng cho bước sản phẩm cuối chạy một lần");
      }
      if (!bp.run) {
        questLog(jobId, { step: step.id, kind: "info", text: `⛔ Hết ngân sách token của việc (${spent.toLocaleString("vi-VN")} / ${budget.toLocaleString("vi-VN")})` });
        log.warn({ jobId, step: step.id, spent, budget }, "Việc nền chạm ngân sách token — dừng ở ranh giới bước, hỏi chủ cách làm tiếp");
        // S127-FB3 (RF-2, doc 59 §5.6): the job stops here, but the owner gets the choice "làm tiếp trong chat" (the chat turn's budget, not the job's) instead of "nhờ thành việc mới"
        return openContinuation(q, jobId, step, "budget_exceeded", deps);
      }
    }
    // R-PROMPT-CHAIN PC-5 (D125-5): this step and the other READY independent light steps (tool, R0/R1, no product, no review) run TOGETHER — cap QUEST_PARALLEL
    // [2026-10-21 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B19 (D127-11, doc 57 §1): the cap is agent-config@1 limits.parallel of the number (default 1 ⇒ no wave
    // until the owner turns it on after the load test T127-6); a step whose own timeout does not fit the time left stays out (runs later, alone); a job that
    // met a 429 in a wave runs one by one from then on (WAVE_BACKOFF).
    const cap = waveBackoff.has(jobId) ? 1 : questParallel(seed.accountId);
    if (!redo && parallelOk(step) && cap > 1) {
      const done = new Set(rows.filter((r) => r.status === "completed_verified" || r.status === "skipped").map((r) => r.step_id));
      const redoIds = new Set(((await controlOf(tenantId, jobId))?.redo ?? []).map((x) => x.step_id)); // a step to redo runs alone, with the owner's words
      const left = deadline - deps.now();
      const wave = plan.steps
        .filter((s) => parallelOk(s) && !redoIds.has(s.id) && s.agent.timeout_s * 1000 <= left && s.depends_on.every((d) => done.has(d)) && ["pending", "running", "retryable_failed"].includes(rows.find((r) => r.step_id === s.id)?.status ?? ""))
        .slice(0, cap);
      if (wave.length >= 2 && wave[0]!.id === step.id) {
        log.info({ jobId, wave: wave.map((s) => s.id), cap }, "Chạy song song các bước độc lập");
        const waveTag = { id: `w${step.n}`, width: wave.length }; // PHASE-0.127 S127-B1: the trace of every link of this wave carries the wave id + width
        const stopBeat = heartbeat(tenantId, jobId);
        const outs = await Promise.all(wave.map((s) => runLightStep(q, jobId, s, deps, waveTag))).finally(stopBeat);
        if (await isCancelled(tenantId, jobId)) return;
        // S127-B19: the provider said "too many" ⇒ not a failure of the work: those steps go back to pending and the job continues ONE BY ONE
        const limited = outs.filter((o) => o.kind === "failed" && o.code === RATE_LIMITED);
        if (limited.length) {
          waveBackoff.add(jobId);
          for (const o of limited) await setStep(jobId, o.step.id, "pending");
          log.warn({ jobId, wave: waveTag.id, limited: limited.map((o) => o.step.id) }, "Wave gặp 429 — chạy lần lượt từ đây");
          questLog(jobId, { step: null, kind: "info", text: `⏳ Nhà cung cấp báo quá tải — em chạy lần lượt từng bước từ đây` });
          return runInner(tenantId, jobId, deps); // still inside runQuestJob's guard
        }
        const bad = outs.find((o) => o.kind === "failed");
        if (bad) {
          return openContinuation(q, jobId, bad.step, contCodeOf(bad.code), deps); // S127-FB3 (was: "✖ Chưa làm được … Em dừng việc này ở đây" + finishJob)
        }
        continue;
      }
    }
    let fix: string | null = null;
    let reviews: Review[] = ck?.reviews ?? [];
    let attempt = row.attempts;
    // Q1.7: the owner answered this step's gate with information (option 2 / free text) ⇒ the step runs again with those words, new review rounds
    // W1 S128-B7: a FIELD question (kind info) runs the step again for the suggestion too — its answer is the value of the field
    if (ck?.gate?.resolved && !ck.gate.applied && ck.gate.resolved.n !== GATE_CANCEL && (ck.gate.kind === "info" || ck.gate.resolved.n !== GATE_ACCEPT)) {
      const askId = ck.gate.ask_id;
      const askedF = ck.gate.kind === "info" ? ((await controlOf(tenantId, jobId))?.asked ?? []).find((a) => a.ask_id === askId && a.field) : undefined;
      fix = askedF?.field ? fieldFixText(askedF.field, ck.gate.resolved.text) : `${ck.gate.to || "Chủ"} trả lời câu em hỏi («${ck.gate.question.slice(0, 200)}»): ${ck.gate.resolved.text || "sửa cho đầy đủ hơn"}`;
      reviews = [];
      await setStepCheckpoint(jobId, step.id, { output: ck.output, reviews: ck.reviews, gate: { ...ck.gate, applied: true } });
    }
    // S127-B14: back to this step after a replan added the work it lacked ⇒ the fix says so (the added step's result is in the envelope as a prior output)
    const lastRv0 = reviews[reviews.length - 1];
    if (!fix && !redo && lastRv0?.verdict === "replan") {
      const add = lastRv0.fixes.find((f) => f.kind === "add_step");
      const addedId = [...step.depends_on].reverse().find((d) => plan.steps.find((s) => s.id === d)?.agent.group === add?.group); // the added step was put last in depends_on
      const n = plan.steps.find((s) => s.id === addedId)?.n;
      fix = `Em vừa thêm bước ${n ?? "trước"} để: ${add?.instruction ?? "bổ sung phần còn thiếu"}. Dùng kết quả của bước đó, làm lại bước này cho đủ.`;
    }
    // C3: redo — fresh review rounds; the owner's words (or "the step you used was redone") are the fix; a file step saves the NEXT version of its file
    if (redo) {
      const file = ck?.output.artifact_ref?.startsWith("fv:") && ck.output.artifact ? ` Sửa đúng tệp «${ck.output.artifact.title}» (lưu bản kế tiếp của chính tệp đó, giữ tên gốc) — không tạo tệp mới.` : "";
      const n = plan.steps.find((s) => s.id === redo.cause)?.n;
      fix = (redo.cause ? `Bước ${n ?? "trước"} (kết quả bước này dùng) vừa được làm lại theo ý chủ — làm lại bước này trên kết quả mới.` : `Chủ muốn làm lại bước này: ${redo.text || "làm tốt hơn bản trước"}.`) + file;
      reviews = [];
    }
    // Q1.6: a product step that is reviewed keeps its files until the review accepts them (never for an R2 draft: the owner must see the draft)
    const hold = !!deps.deliver && step.review && !!step.product && step.risk !== "R2";
    let noteRound = false; // Q1.7 C2: at most one extra fix round for notes that arrived while the step ran
    // R-PROMPT-CHAIN (Q1.8): the fixed rubric of this step (made at plan time; an older job gets it now), one targeted fix round for a failed code gate, the file family to keep
    const rubric = rubricOfContract(q, step.id).length ? rubricOfContract(q, step.id) : rubricOf(step, { asks: q.context.asks ?? [], skillColumns: q.skill?.plan.output.columns ?? [] });
    let gateRound = false;
    let fieldRound = false; // [2026-10-24 05:12 PM Johnny Chu - Chu Hoàng Anh] D128-16: a G4 missing field is filled with its suggestion in ONE extra round (never a mid-run question)
    let rateRetries = 0; // S127-B19: 429 retries of this step
    let keepFamily: string | null = familyOf(ck?.output.artifact_ref ?? null);
    // [2026-10-23 11:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-8 (R-DISPATCH D-3/D-9): a direct step = ONE tool call through runTool (no model, no reviewer); it fails its
    // check twice ⇒ the same step runs as an agent step (escalated_from = direct). DISPATCH=off or no runTool dep ⇒ agent road as before.
    let directFails = 0;
    // PHASE-0.130 W4 (web-83 review): the escalation survives a restart and is what the Quest Map shows (never inferred from the attempt count — a 429 retry also bumps it)
    let escalatedToAgent = ((await controlOf(tenantId, jobId))?.escalated ?? []).includes(step.id);
    const markEscalated = async () => {
      escalatedToAgent = true;
      await saveControl(tenantId, jobId, (c) => ({ ...c, escalated: [...new Set([...(c.escalated ?? []), step.id])] })).catch(() => null);
    };
    // one step: run ⇒ (review ⇒ fix ⇒ run again) at most twice
    for (;;) {
      attempt += 1;
      const att = await beginAttempt(jobId, step.id, attempt);
      const wantDirect = dispatchMode() === "on" && stepMode(step) === "direct" && !!step.tool && !!step.inputs && !!deps.runTool && !escalatedToAgent;
      questLog(jobId, { step: step.id, kind: "step", text: `▶ Bước ${step.n}/${plan.steps.length}${attempt > 1 ? ` (lần ${attempt})` : ""}${wantDirect ? " ⚡" : escalatedToAgent ? " 🤖 (leo thang)" : ""}: ${clipWords(plainStepText(plan, step.do), 90)}` });
      // [2026-10-25 11:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-5/C-6 — the step's rung on the ladder (L1 builtin tool · L2 MCP tool · L3 skill · L4 sub agent) and why, on the Quest Map; reads dispatch@1, never changes the road
      if (step.dispatch) questLog(jobId, { step: step.id, kind: "info", text: `🪜 ${ladderLabel(ladderOfDispatch(step.dispatch as never, { transport: transportOf(step.agent.executor), missingContext: step.dispatch.why === "q1_input" }))}` });
      await tell(tenantId, jobId, "progressed", q, step.id); // Q1.6: the Quest Map shows the step running from its first second (case 23:28: still "waiting")
      const startedIso = new Date(deps.now()).toISOString();
      const prev = finishedMap(await getSteps(jobId));
      const notes = await takeNotes(tenantId, jobId, step.id); // Q1.7 C2: what the owner added while the job ran
      // PC-7: the envelope must carry enough context for this link (request + the results it depends on + rubric) — a link never runs blind
      const level = contextLevel({ request: q.context.request || plan.goal, recent: q.context.recent, prior: priorOutputs(plan, prev), step, journal: q.context.journal, rubric });
      if (level < minLevelOf(step)) {
        log.warn({ jobId, step: step.id, level, min: minLevelOf(step) }, "Mắt xích thiếu ngữ cảnh — không chạy mù, hỏi chủ");
        await tell(tenantId, jobId, "progressed", q, step.id);
        return openContinuation(q, jobId, step, "context_insufficient", deps, { name: "kết quả của bước trước", suggest: "" }); // S127-FB3 (was: failed + finishJob)
      }
      const env = stepEnvelopeInput(plan, step, prev, fix, deps.recentDocs(seed), { skill: q.skill, context: { ...q.context, request: q.context.request || plan.goal }, notes, rubric, task: agentTaskOf(q, step, jobId, attempt) });
      const prompt = stepEnvelope(env);
      const tw = traceStart(att.idempotency_key, step, level, env, prompt);
      const stopBeat = heartbeat(tenantId, jobId);
      // DP-8: the addresses of a direct step resolve by code from the request's slots + the prior steps' outputs; unresolved ⇒ this attempt runs as an agent step
      let directInput: Record<string, unknown> | null = null;
      if (wantDirect) {
        const res = resolveInputs(step.inputs!, runCtxOf(q, prev));
        if (res.ok) directInput = res.values;
        else {
          await markEscalated();
          log.warn({ jobId, step: step.id, missing: res.missing }, "Bước tool thẳng thiếu địa chỉ tham số — chạy như bước agent");
          questLog(jobId, { step: step.id, kind: "info", text: `⚡→🤖 Thiếu tham số (${res.missing.join(", ").slice(0, 120)}) — giao vai ${step.dispatch?.worker ?? "worker"}` });
        }
      }
      const failed = (err: unknown): StepRunResult => ({ ok: false, text: "", toolsOk: [], toolsFailed: [], toolOutputs: [], files: [], usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, errorCode: err instanceof Error && /circuit/i.test(err.message) ? "tenant_circuit_open" : "step_error" });
      const r = await (directInput
        ? deps.runTool!({ seed, jobId, step, tool: step.tool!, input: directInput, attempt, hold })
        : deps.runStep({ seed, jobId, step, tools: q.contract.steps.find((s) => s.step_id === step.id)?.executor ? stepToolsOf(q, step) : [], prompt, attempt, skill: q.skill, hold, maxToolCalls: maxToolCallsOf(step), ...(stepCap > 0 ? { tokenCap: stepCap } : {}) }))
        .catch(failed)
        .finally(stopBeat);
      let out = outputOf(jobId, step, attempt, r, new Date(deps.now()).toISOString());
      await finishAttempt(att.idempotency_key, { status: out.status === "ok" ? "ok" : "failed", result_ref: out.artifact_ref ?? "", error_code: out.error_code ?? "" });
      tw.r = r;
      log.info({ jobId, step: step.id, attempt, road: directInput ? "direct" : escalatedToAgent ? "agent_escalated" : stepMode(step), tool: directInput ? step.tool : null }, "Đường chạy của bước (R-DISPATCH)");
      await traceWrite(tw);
      if (await isCancelled(tenantId, jobId)) return; // Q1.7: the job was replaced / cancelled while this step ran — nothing more is settled or sent
      // D-9: a direct tool call that did not come back ok — once more direct, then the agent road (never the reverse)
      if (directInput && out.status !== "ok" && out.error_code !== RATE_LIMITED) { // a 429 is not the tool failing: the rate-limit road below retries it
        directFails += 1;
        if (directFails >= 2) {
          await markEscalated();
          questLog(jobId, { step: step.id, kind: "info", text: `⚡→🤖 Gọi tool thẳng hỏng 2 lần (${out.error_code ?? "lỗi"}) — giao vai ${step.dispatch?.worker ?? "worker"} làm bước này` });
          log.warn({ jobId, step: step.id, code: out.error_code }, "Bước tool thẳng hỏng 2 lần — leo thang sang bước agent (D-9)");
        }
        if (deps.now() < deadline) continue;
      }
      if (step.risk === "R2") {
        const d = await deps.findDraft(seed, startedIso);
        if (!d) {
          const why = r.toolsFailed.find((t) => t.name === "connected_apps_draft")?.output ?? "";
          const code = /fb_publish|chưa bật|not enabled|COMPOSIO_FB_PUBLISH/i.test(why) ? "fb_publish_off" : /kết nối|connect/i.test(why) ? "not_connected" : "draft_not_created";
          await setStepCheckpoint(jobId, step.id, { output: { ...out, status: "blocked", error_code: code, artifact_ref: null, artifact: null }, reviews });
          await setStep(jobId, step.id, "blocked_permission", [], { error_code: code });
          await tell(tenantId, jobId, "progressed", q, step.id);
          await deps.send(seed, `${stepLine(plan, step, "⏸ Em dừng")}. ${r.text.trim() ? r.text.trim().slice(0, 600) : code === "fb_publish_off" ? "Đăng Fanpage chưa được bật cho số này." : "Chưa tạo được bản nháp để anh duyệt."}`);
          return finishJob(q, jobId, deps, code);
        }
        await getDb().run("UPDATE assistant_job_attempts SET provider_request_ref = ? WHERE idempotency_key = ?", [d.id, att.idempotency_key]);
        await setStepCheckpoint(jobId, step.id, { output: out, reviews });
        await setStep(jobId, step.id, "waiting_approval");
        await moveJob(tenantId, jobId, "waiting_approval");
        await tell(tenantId, jobId, "approval_requested", q, step.id, d.id);
        await deps.send(seed, r.text.trim() ? r.text.trim().slice(0, 1500) : `${stepLine(plan, step, "⏸ Chờ anh duyệt")}.`);
        return; // the decide hook resumes the job
      }
      // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] S127-B19 (found by scripts/quest-load.ts): a 429 on a step run alone failed the whole job ⇒ wait and run it again (≤ 2 times)
      if (out.error_code === RATE_LIMITED && rateRetries < RATE_RETRIES && deps.now() + RATE_BACKOFF_MS * (rateRetries + 1) < deadline) {
        rateRetries += 1;
        questLog(jobId, { step: step.id, kind: "info", text: `⏳ Nhà cung cấp báo quá tải — em chờ rồi chạy lại bước ${step.n}` });
        await (deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(RATE_BACKOFF_MS * rateRetries);
        continue;
      }
      if (out.status !== "ok") {
        await setStepCheckpoint(jobId, step.id, { output: out, reviews });
        await tell(tenantId, jobId, "progressed", q, step.id);
        return openContinuation(q, jobId, step, contCodeOf(out.error_code), deps); // S127-FB3 (was: failed + "Em dừng việc này ở đây" + finishJob)
      }
      // R-PROMPT-CHAIN PC-4 — [2026-10-22 01:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B6 (GE-1/GE-6): the GATE ENGINE (G1 schema · G2 permission · G3 evidence ·
      // G4 business · G5 approval, all code) judges this output BEFORE the reviewer — one gate-report@1 per attempt, its layers kept in the link-trace
      {
        const fam = familyOf(out.artifact_ref);
        const allow = q.contract.steps.find((s) => s.step_id === step.id)?.executor ? stepToolsOf(q, step) : [];
        const gateIn = (o: StepOutput, rr: StepRunResult, prior: string | null) => ({ jobId, stepId: step.id, attempt, role: roleOf(step), schemaId: schemaIdOfRole(roleOf(step)), summary: o.summary, data: o.data ?? null, family: familyOf(o.artifact_ref), priorFamily: prior, evidenceRefs: o.evidence_ref, files: rr.files, toolsOk: rr.toolsOk, toolsFailed: rr.toolsFailed.map((t) => t.name), toolOutputs: rr.toolOutputs, allow, maxToolCalls: maxToolCallsOf(step), risk: step.risk, product: !!step.product, now: new Date(deps.now()), enforceG2: g2Enforced(seed.accountId) });
        const problemsOf = (g: GateReport): GateProblem[] => (g.fix?.codes ?? []) as GateProblem[];
        let gateRep = await runGates(gateIn(out, r, keepFamily), gateDepsOf(seed, deps));
        const problems = problemsOf(gateRep);
        keepFamily = keepFamily ?? fam;
        out = { ...out, contract: STEP_OUTPUT_CONTRACT_V11, chain: { level, gate: problems } };
        const layers = gateLayersOf(gateRep);
        log.info({ jobId, step: step.id, attempt, level, gate: problems, verdict: gateRep.verdict, layers: layers.map((l) => `${l.g}:${l.r}${l.code ? `:${l.code}` : ""}`) }, "Cổng kiểm của mắt xích");
        tw.gate = { result: problems.length ? "fail" : "pass", codes: problems, fixSent: problems.length > 0 && !gateRound, layers, verdict: gateRep.verdict };
        await traceWrite(tw);
        questLog(jobId, { step: step.id, kind: "gate", text: gateRep.verdict === "refuse" ? `⛔ Cổng ${gateRep.gates.find((g) => g.result === "refuse")?.g ?? "G2"} chặn: ${gateRep.gates.find((g) => g.result === "refuse")?.code ?? ""}` : problems.length ? `↺ Cổng kiểm chưa đạt: ${problems.join(", ")}` : `✓ Cổng kiểm đạt (ngữ cảnh C${level})` });
        // G2 refuse: the step used what it was not given ⇒ stop the job here, never retry (GE-4: one sentence for the owner)
        if (gateRep.verdict === "refuse") {
          const code = gateRep.gates.find((g) => g.result === "refuse")?.code ?? "tool_not_allowed";
          await setStepCheckpoint(jobId, step.id, { output: { ...out, status: "blocked", error_code: code }, reviews });
          await setStep(jobId, step.id, "blocked_permission", [], { error_code: code });
          await tell(tenantId, jobId, "progressed", q, step.id);
          await deps.send(seed, `${stepLine(plan, step, "⏸ Em dừng")}. ${isGateCode(code) ? GATE_CODES[code].say : ""}`.trim());
          return finishJob(q, jobId, deps, code);
        }
        if (problems.length && !gateRound) {
          gateRound = true;
          // [2026-10-21 10:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127: format-only problems ⇒ ONE tool-less call that rewrites only the <ket_qua> block (case 22:03: a full re-run cost 198k tokens)
          const rf = await formatRound(q, jobId, step, r, problems, deps);
          const out2 = rf ? outputOf(jobId, step, attempt, rf, new Date(deps.now()).toISOString()) : null;
          const rep2 = out2 && rf ? await runGates(gateIn(out2, rf, keepFamily), gateDepsOf(seed, deps)) : null;
          if (out2 && rep2 && problemsOf(rep2).length === 0 && rep2.verdict !== "refuse") {
            out = { ...out2, contract: STEP_OUTPUT_CONTRACT_V11, chain: { level, gate: [] } };
            gateRep = rep2;
            tw.r = rf;
            tw.gate = { result: "pass", codes: ["format_fix", ...problems], fixSent: true, layers: gateLayersOf(rep2), verdict: rep2.verdict };
            await traceWrite(tw);
          } else {
            fix = gateFix(problems, { priorFile: out.artifact?.title ?? null, priorFamily: keepFamily, role: roleOf(step) }); // S127-B17
            await setStepCheckpoint(jobId, step.id, { output: out, reviews });
            continue;
          }
        }
        // W1 S128-B7 (GE-2): G4 lacks ONE required field that has a suggestion ⇒ ask the owner BY THAT FIELD, once per step / twice per job (D128-7); past the cap the
        // suggestion is not applied silently — the step goes on and the reviewer sees what is missing
        // [2026-10-24 05:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK, replaces D128-7 mid-run) — NO question: the suggestion fills the field in one extra round,
        // said as a suggestion in the result (the reviewer and the final message see it); a MONEY step never takes a suggested value — it stops with the friendly fallback (R-FAIL-FRIENDLY)
        if (gateRep.verdict === "ask_owner_once" && gateRep.ask) {
          if (isMoneyStep(step)) {
            await setStepCheckpoint(jobId, step.id, { output: { ...out, status: "failed", error_code: "field_missing" }, reviews });
            return openContinuation(q, jobId, step, "field_missing", deps, { name: gateRep.ask.field, suggest: gateRep.ask.suggest });
          }
          if (!fieldRound && gateRep.ask.suggest.trim()) {
            fieldRound = true;
            fix = suggestedFieldFixText(gateRep.ask.field, gateRep.ask.suggest);
            questLog(jobId, { step: step.id, kind: "gate", text: `Thiếu trường ${gateRep.ask.field} — dùng giá trị đề xuất «${clipWords(gateRep.ask.suggest, 60)}», không hỏi giữa chừng` });
            await setStepCheckpoint(jobId, step.id, { output: out, reviews });
            continue;
          }
          questLog(jobId, { step: step.id, kind: "gate", text: `Thiếu trường ${gateRep.ask.field} — ghi vào giới hạn, không hỏi giữa chừng` });
        }
      }
      if (step.review) {
        const c: { text: string | null; image?: { data: Buffer; mime: string } } = await deps.contentOf(seed, r.files).catch(() => ({ text: null }));
        const version = out.artifact?.version ?? null;
        const fileFact = out.artifact ? `${out.artifact.kind === "image" ? "Ảnh" : "Tệp"} «${out.artifact.title}»${out.artifact.version ? ` bản v${out.artifact.version}` : ""} đã được tạo${hold ? " (chưa gửi chủ — chỉ gửi bản soát đạt)" : " và gửi cho chủ"}.` : "";
        const facts = [fileFact, ownerSaidFacts((await controlOf(tenantId, jobId))?.asked ?? [])].filter(Boolean).join("\n"); // S128-B4 (K4)
        // PC-4: the reviewer marks the FIXED rubric; round 2 re-checks only what round 1 failed
        const lastRv = reviews[reviews.length - 1];
        const failedIds = new Set((lastRv?.checks ?? []).filter((x) => x.result === "fail").map((x) => x.id));
        const rub = lastRv && rubric.some((x) => failedIds.has(x.id)) ? rubric.filter((x) => failedIds.has(x.id)) : rubric;
        const rp = replanGroupsFor(q, step, reviews.length, deps); // S127-B14
        let rv = await deps.review({ seed, jobId, stepId: step.id, round: reviews.length + 1, goal: plan.goal, task: step.do, facts, rubric: rub, artifactRef: out.artifact_ref, version: out.artifact_ref?.startsWith("fv:") ? version : null, content: c.text ?? out.summary, ...(c.image ? { image: c.image } : {}), ...(rp.groups.length ? { replanGroups: rp.groups } : {}) });
        // S127-B14 (AC-8): the reviewer says work is MISSING ⇒ code adds one step before this one and the job runs on from there
        if (rv.verdict === "replan") {
          await setStepCheckpoint(jobId, step.id, { output: out, reviews: [...reviews, rv] });
          const added = rp.catalog.length ? await applyReplan(tenantId, jobId, q.contract, plan, step, rv, { asks: q.context.asks ?? [], skillColumns: q.skill?.plan.output.columns ?? [] }, rp.catalog) : null;
          if (added) {
            tw.review = rv;
            await traceWrite(tw);
            questLog(jobId, { step: step.id, kind: "review", text: `Soát vòng ${rv.round}: thiếu một phần việc ⇒ thêm bước «${clipWords(added.do, 80)}» (nhóm ${added.agent.group})` });
            await tell(tenantId, jobId, "progressed", q, step.id);
            questLog(jobId, { step: step.id, kind: "info", text: `${stepLine(plan, step, "↻ Em đọc lại thấy còn thiếu")}: ${clipWords(plainStepText(plan, rv.fixes[0]?.instruction ?? ""), 240)}. Em thêm bước ${added.n}: ${clipWords(plainStepText(plan, added.do), 160)} — rồi làm lại bước này. (không cần trả lời)` }); // [2026-10-24 05:17 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — on the Quest Map only
            return runInner(tenantId, jobId, deps); // the new plan is read again (still inside runQuestJob's guard)
          }
          // code refused the added step (limit, catalog, plan check) ⇒ the same words become a plain fix of this step
          const fv = out.artifact_ref?.startsWith("fv:") ?? false;
          rv = { ...rv, verdict: "fix", fixes: [{ kind: fv ? "revise_file" : "rerun_step", step_id: step.id, artifact_ref: fv ? out.artifact_ref : null, executor: null, group: null, instruction: rv.fixes[0]?.instruction ?? "Sửa theo các ô chưa đạt" }] };
        }
        reviews = [...reviews, rv];
        tw.review = rv;
        await traceWrite(tw);
        questLog(jobId, { step: step.id, kind: "review", text: `Soát vòng ${rv.round}: ${rv.verdict === "pass" ? "đạt" : rv.verdict === "fix" ? "cần sửa" : "cần anh quyết"}` });
        if (rv.verdict === "fix" && reviews.length < 2) {
          await setStepCheckpoint(jobId, step.id, { output: out, reviews });
          await setStep(jobId, step.id, "running");
          await tell(tenantId, jobId, "progressed", q, step.id);
          questLog(jobId, { step: step.id, kind: "info", text: `${sentenceEnd(`${stepLine(plan, step, "↺ Em đọc lại thấy chưa ổn")}: ${clipWords(plainStepText(plan, rv.fixes[0]?.instruction ?? ""), 300)}`)} ${hold ? "Em sửa xong mới gửi file cho anh." : "Em làm lại và gửi bản sửa — anh dùng bản gửi sau cùng nhé."}` }); // [2026-10-24 05:17 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — on the Quest Map only
          fix = rv.fixes[0]?.instruction ?? null;
          continue;
        }
      }
      // Q1.7 C2: the owner added something WHILE this product step ran ⇒ one more round with it, before the result is settled and sent
      if (step.product && !noteRound) {
        const late = await takeNotes(tenantId, jobId, step.id);
        if (late.length) {
          noteRound = true;
          fix = `Chủ nhắn thêm trong lúc em làm: ${late.join("; ")}`;
          reviews = [];
          await setStepCheckpoint(jobId, step.id, { output: out, reviews });
          questLog(jobId, { step: step.id, kind: "info", text: `${stepLine(plan, step, "🔄 Em áp ý Boss vừa nhắn")}. (không cần trả lời)` }); // [2026-10-24 05:17 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — on the Quest Map only
          continue;
        }
      }
      const st = await settleStep(q, step, { output: out, reviews }, deps, attempt, wanted(step, r.files).map((f) => f.outputId));
      // [2026-10-22 01:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B11 (doc 30 §4): the BRIDGE of an accepted step — checksums, the dependents now ready, the mapping,
      // the checkpoint key ⇒ bridge-log@1 (compact) in this attempt's link-trace. Code only, never a model call; a trace write never fails the step.
      if (st !== "owner") {
        const rowsB = await getSteps(jobId);
        if (rowsB.find((x) => x.step_id === step.id)?.status === "completed_verified") {
          const ctx = deps.bridgeContext ? await deps.bridgeContext(seed, jobId).catch(() => []) : []; // S128-C3: Bridge ⑤ — context by permission, never a model call
          const bl = buildBridgeLog({ plan, v2: planV2Of(q.contract.inputs as Record<string, unknown>, plan), stepId: step.id, attempt, at: new Date(deps.now()).toISOString(), artifactRef: out.artifact_ref, data: out.data ?? null, statusOf: new Map(rowsB.map((x) => [x.step_id, x.status])), context: ctx.slice(0, 5) });
          tw.bridge = { data: bl.data_checksum, artifact: bl.artifact?.checksum ?? null, ready: bl.dependents_ready, mapped: bl.mapped.map((m) => m.to), checkpoint: bl.checkpoint };
          await traceWrite(tw);
          if (bl.dependents_ready.length) questLog(jobId, { step: step.id, kind: "info", text: `↪ Bàn giao cho ${bl.dependents_ready.map((id) => `bước ${plan.steps.find((s) => s.id === id)?.n ?? id}`).join(", ")}` });
        }
      }
      // Q1.6: the version the review ended on reaches the chat now (passed ⇒ the result; ask_owner ⇒ the owner must see what is in doubt)
      if (hold && wanted(step, r.files).length) {
        const sent = await deps.deliver!(seed, wanted(step, r.files)).catch(() => false);
        if (!sent) log.warn({ jobId, step: step.id }, "Không gửi được file đã soát vào chat");
      }
      if (st === "owner") {
        // Q1.7 C1 (D125-16): the review needs the owner ⇒ the job WAITS for them (15 min, suggestion first) — it no longer ends here (case 2026-10-20 23:31)
        const prior = ck?.gate ? Number(/_(\d+)$/.exec(ck.gate.ask_id)?.[1] ?? "0") : 0;
        const last = reviews[reviews.length - 1];
        const g = reviewGate({ step, review: last ? { ...last, checks: last.checks.map((c) => ({ ...c, note: plainStepText(plan, c.note), ask: plainStepText(plan, c.ask) })) } : undefined, n: prior + 1, to: q.context.requester ?? "", now: new Date(deps.now()), waitMs: limitOf("QUEST_OWNER_WAIT_MIN", seed.accountId) * 60_000, money: isMoneyStep(step) }); // S127-B18b · GE-9: agent-config@1 limits.owner_wait_min (default 15)
        // [2026-10-22 12:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 S128-B1 (D128-7, K2): ≤ 1 question per step, ≤ 2 per job — past the cap the step keeps this
        // version (the step is already completed_verified by settleStep) and the doubt is the stated limitation; the same question is never asked again
        const asked = (await controlOf(tenantId, jobId))?.asked ?? [];
        // [2026-10-24 05:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK, replaces D125-1/13 "ask after 2 rounds") — the review never opens a mid-run question:
        // the version is kept and the doubt is the stated limitation (said once, in the final message); a MONEY step still stops (GE-9)
        if (isMoneyStep(step)) {
          // [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9: past the ask cap a MONEY step is never accepted by default — it stops and the owner is told
          await setStep(jobId, step.id, "failed", [], { error_code: "money_needs_owner" });
          await tell(tenantId, jobId, "progressed", q, step.id);
          questLog(jobId, { step: step.id, kind: "owner", text: "⛔ Khoản tiền cần Boss duyệt — em không tự duyệt, dừng việc" });
          await deps.send(seed, `${stepLine(plan, step, "⛔ Em dừng")}: khoản tiền này cần Boss duyệt trực tiếp, em không tự duyệt. Boss nhờ lại khi sẵn sàng nhé.`);
          return finishJob(q, jobId, deps, "money_needs_owner");
        }
        {
          const at = new Date(deps.now()).toISOString();
          const refs = [`rvw:cap.${g.ask_id}`, ...out.evidence_ref.filter((x) => !x.startsWith("rvw:"))].slice(0, 6);
          await setStepCheckpoint(jobId, step.id, { output: { ...out, attempt, evidence_ref: refs }, reviews, gate: { ...g, resolved: { n: GATE_ACCEPT, text: "", by: "default", at }, applied: true } });
          await setStep(jobId, step.id, "completed_verified", evidenceOfRefs(refs, at));
          await tell(tenantId, jobId, "progressed", q, step.id);
          questLog(jobId, { step: step.id, kind: "owner", text: `Soát còn băn khoăn — dùng bản hiện tại, ghi giới hạn (không hỏi giữa chừng; đã hỏi ${asked.length}, vòng ${prior})` });
          log.info({ jobId, step: step.id, askId: g.ask_id, asked: asked.length, prior }, "Soát cần chủ quyết — dùng bản hiện tại, ghi giới hạn (R-ONE-ASK)");
          break;
        }
      }
      break;
    }
  }
  // C3: the owner asked to redo a step this pass had already gone by ⇒ one more pass (each redo entry is used once, so this ends)
  const redoLeft = (await controlOf(tenantId, jobId))?.redo ?? [];
  if (redoLeft.length && !(await isCancelled(tenantId, jobId))) {
    const rowsNow = await getSteps(jobId);
    if (redoLeft.some((x) => rowsNow.find((r) => r.step_id === x.step_id)?.status === "pending")) return runInner(tenantId, jobId, deps); // still inside runQuestJob's guard
    await saveControl(tenantId, jobId, (c) => ({ ...c, redo: [] })); // stale entries (their step moved on) are dropped
  }
  await finishJob(q, jobId, deps, null);
}

/** PHASE-0.130 DP-8: what a direct step's addresses resolve against — req.<slot> = the owner's answers to the plan's asks (by ask id) + the request text; s<id>.out.* = finished steps' outputs */
function runCtxOf(q: Loaded, prev: Map<string, StepCheckpoint>): RunContext {
  const slots: Record<string, string> = { text: q.context.request || q.plan.goal };
  for (const a of q.context.asks ?? []) slots[a.id] = a.answer ?? a.suggest;
  const outputs = new Map<string, { data: Record<string, unknown> | null; summary: string; artifact_ref: string | null }>();
  for (const [id, ck] of prev) outputs.set(id, { data: ck.output.data ?? null, summary: ck.output.summary, artifact_ref: ck.output.artifact_ref });
  return { slots, files: [], outputs };
}

function stepToolsOf(q: Loaded, step: PlanStep): string[] {
  const tools = (q.contract.inputs as { tools?: Record<string, string[]> }).tools?.[step.id];
  return Array.isArray(tools) ? tools : [];
}

/** a finished step run ⇒ evidence + status + checkpoint + event + chat line. "done" | "owner" (review asked the owner) | "missing" (evidence not there) */
async function settleStep(q: Loaded, step: PlanStep, ck: StepCheckpoint, deps: QuestDeps, attempt: number, outputIds: readonly string[]): Promise<"done" | "owner" | "missing"> {
  const { seed, plan } = q;
  const jobId = ck.output.job_id;
  const refs = [...ck.output.evidence_ref];
  const last = ck.reviews[ck.reviews.length - 1];
  if (last?.verdict === "pass") refs.push(`rvw:${last.review_id}`);
  const outs = [...new Set([...outputIds, ...ck.output.evidence_ref.filter((r) => r.startsWith("out:")).map((r) => r.slice(4))])];
  if (step.acceptance.includes("journal_row") && outs.length) {
    const ids = await deps.journalOfOutputs(seed, outs).catch(() => ({}) as Record<string, number>);
    for (const id of Object.values(ids)) refs.push(`journal:${id}`);
  }
  const at = new Date(deps.now()).toISOString();
  const output: StepOutput = { ...ck.output, attempt, evidence_ref: [...new Set(refs)].slice(0, 6) };
  await setStepCheckpoint(jobId, step.id, { output, reviews: ck.reviews });
  // [2026-10-21 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B13 (D127-6): the reviewer could not judge ⇒ finished but NOT verified, said plainly (the job ends partial with this limitation)
  if (last?.verdict === "unsure") {
    await setStep(jobId, step.id, "submitted_unverified", evidenceOfRefs(output.evidence_ref, at), { error_code: "review_unsure" });
    await tell(seed.tenantId, jobId, "progressed", q, step.id);
    questLog(jobId, { step: step.id, kind: "info", text: `${stepLine(plan, step, "◐ Xong — chưa soát được")} (máy soát lỗi). ${clipWords(output.summary, 220)} Anh xem lại giúp em phần này nhé.`.trim() }); // [2026-10-24 05:17 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — on the Quest Map only
    return "missing";
  }
  const set = await setStep(jobId, step.id, "completed_verified", evidenceOfRefs(output.evidence_ref, at));
  if (!set.ok) await setStep(jobId, step.id, "submitted_unverified", [], { error_code: "evidence_rejected" });
  await tell(seed.tenantId, jobId, "progressed", q, step.id);
  if (last?.verdict === "ask_owner") return "owner";
  const missing = step.acceptance.filter((n) => !output.evidence_ref.some((r) => evidenceKindMatches(r, n)));
  // a journal row the client has not written YET is not a failure: the end of the job waits for it (chaseJournal)
  const tail = missing.filter((n) => n !== "journal_row").length ? ` (còn thiếu bằng chứng: ${missing.filter((n) => n !== "journal_row").join(", ")})` : "";
  // [2026-10-23 09:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR3 (D127-19 ③, doc 61) — a SHORT, soft report per step: what it produced (artifact title) or one sentence; the next step named.
  // The long summary stays in the checkpoint / Map (was: "✔ Xong — bước n/m: <do 90>. <summary 260>")
  const next = plan.steps.find((s) => s.n === step.n + 1);
  const say = stepSayOf(output).replace(/^Đã làm(?: \(một phần\))?: /, "");
  const tiep = next ? `Em làm tiếp bước ${next.n}: ${clipWords(plainStepText(plan, next.do), 60)}.` : ""; // [2026-10-24 02:34 AM Johnny Chu - Chu Hoàng Anh] owner: the last step report no longer says "Em ghép kết quả và gửi anh ngay." (the result follows by itself)
  questLog(jobId, { step: step.id, kind: "info", text: `${sentenceEnd(`✔ Bước ${step.n}/${plan.steps.length} xong${output.artifact ? ` — ${say}` : say ? ` ạ: ${say}` : " ạ"}${tail}`)} ${tiep}`.trim() }); // [2026-10-24 05:17 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — on the Quest Map only
  // [2026-10-24 09:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-7 R-SMALL-WIN-FIRST SW-2 — the draft step of a file job shows its draft in the chat at once (the file comes later)
  const nhap = earlyDraftMessage(plan.steps, step.id, output.summary);
  if (nhap) {
    await deps.send(seed, nhap);
    questLog(jobId, { step: step.id, kind: "owner", text: "Gửi bản nháp sớm cho chủ (small win)" });
  }
  // [2026-10-23 08:19 PM Johnny Chu - Chu Hoàng Anh] S127-OR10 (owner 19:59: "không gửi đường link questmap") — the start link failed ⇒ try again here, once it goes out stop trying
  if ((await controlOf(seed.tenantId, jobId))?.link_pending && (await deps.sendLink(seed, jobId).catch(() => false))) await saveControl(seed.tenantId, jobId, (c) => { const { link_pending: _l, ...rest } = c; return rest; });
  return missing.length ? "missing" : "done";
}

const evidenceKindMatches = (ref: string, need: string): boolean =>
  ({ journal: "journal_row", fv: "file_version", rvw: "review_pass", apv: "approval", fb_post: "post_link", sources: "sources", tool: "tool_receipt", receipt: "delivery_receipt" } as Record<string, string>)[ref.slice(0, ref.indexOf(":"))] === need;

/** the owner decided on the draft of a waiting step ⇒ settle it and resume the job */
export async function questOnDraftSettled(tenantId: number, actionId: string, deps: QuestDeps): Promise<boolean> {
  const att = await getDb().get<{ idempotency_key: string; job_id: string; step_id: string; attempt_no: number }>("SELECT idempotency_key, job_id, step_id, attempt_no FROM assistant_job_attempts WHERE provider_request_ref = ?", [actionId]);
  if (!att) return false;
  const job = await getJob(tenantId, att.job_id);
  const raw = await getDb().get<{ contract_json: string; skill_id: string }>("SELECT contract_json, skill_id FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, att.job_id]);
  if (!job || !raw || !raw.skill_id.startsWith("plan:") || job.status !== "waiting_approval") return false;
  const q = loadQuest(raw.contract_json, tenantId);
  const d = await deps.getDraft(tenantId, actionId);
  if (!q || !d || d.status === "pending" || d.status === "sending") return false;
  const step = q.plan.steps.find((s) => s.id === att.step_id);
  const row = (await getSteps(att.job_id)).find((r) => r.step_id === att.step_id);
  const ck = row ? stepCheckpointOf(row) : null;
  if (!step || !ck) return false;
  if (d.status !== "sent") {
    // rejected / expired / failed: the owner said no (or the send failed) — the job stops here, nothing is retried by itself
    await setStep(att.job_id, step.id, d.status === "failed" ? "failed" : "skipped", [], { error_code: d.errorCode || d.status });
    await moveJob(tenantId, att.job_id, "running");
    await deps.send(q.seed, `${stepLine(q.plan, step, d.status === "failed" ? "✖ Đăng không được" : "⏹ Anh chưa duyệt")}. Em dừng việc «${q.plan.goal.slice(0, 80)}».`);
    await finishJob(q, att.job_id, deps, d.status === "failed" ? d.errorCode || "send_failed" : d.status);
    return true;
  }
  const refs = [`apv:${actionId}`, ...(d.resultRef ? [`fb_post:${d.resultRef}`] : [])];
  const entry = await deps.journalRecord(q.seed, { key: `job:${att.job_id}.${step.id}`, kind: "mkt.post.output", title: `Bài đăng: ${q.plan.goal}`.slice(0, 255), summary: ck.output.summary.slice(0, 600), source_ref: d.resultRef ? `fb_post:${d.resultRef}` : actionId, job: { job_id: att.job_id, role: "output", step_ref: step.id } }).catch(() => null); // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 — the post row is linked to its Job (JB-)
  if (entry) refs.push(`journal:${entry}`);
  const out: StepOutput = { ...ck.output, artifact_ref: d.resultRef ? `fb_post:${d.resultRef}` : null, artifact: d.resultRef ? { kind: "post", title: "Bài đăng Fanpage", ...(d.link ? { url: d.link } : {}) } : null, evidence_ref: refs.slice(0, 6) };
  await setStepCheckpoint(att.job_id, step.id, { output: out, reviews: ck.reviews });
  await setStep(att.job_id, step.id, "completed_verified", evidenceOfRefs(out.evidence_ref, new Date(deps.now()).toISOString()));
  await moveJob(tenantId, att.job_id, "queued");
  await tell(tenantId, att.job_id, "progressed", q, step.id);
  await deps.send(q.seed, `${stepLine(q.plan, step, "✔ Đã đăng")}.${d.link ? ` ${d.link}` : ""}`);
  void runQuestJob(tenantId, att.job_id, deps);
  return true;
}

/** the end: write the delivery (code), review it once (D125-10), decide the final status from ALL evidence (steps + assemble), tell the owner */
/**
 * [2026-10-23 08:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR9 (owner test 19:47 + 19:51: the same "◐ Việc … xong một phần" sent TWICE) — a job is finished ONCE:
 * a second call while one runs (another path: a gate answer, a Map note re-queued the job) or after the job is final does nothing. The final status is written
 * before the message, and the message is sent only by the call that wrote it.
 */
const finishing = new Set<string>();
/** [2026-10-24 05:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-17 — stop codes whose fallback result was already in the chat (R-FAIL-FRIENDLY): the job ends without a second message */
/** the transport of an executor ("cell" ⇒ L1, anything else ⇒ L2); registry read once */
let transports: Map<string, Transport> | null = null;
function transportOf(executorId: string | undefined | null): Transport {
  if (!executorId) return null;
  if (!transports) {
    transports = new Map();
    try {
      for (const e of loadExecutorRegistry().executors) transports.set(e.id, e.binding.transport as Transport);
    } catch {
      /* no registry ⇒ unknown ⇒ L2 */
    }
  }
  return transports.get(executorId) ?? null;
}
export const QUIET_STOPS: ReadonlySet<string> = new Set(["continue_expired", "owner_stop", "owner_new_job", "superseded"]);
async function finishJob(q: Loaded, jobId: string, deps: QuestDeps, stopCode: string | null): Promise<void> {
  if (finishing.has(jobId)) return;
  const cur = await getJob(q.seed.tenantId, jobId);
  if (!cur || ["completed_verified", "completed_partial", "failed", "cancelled"].includes(cur.status)) return;
  finishing.add(jobId);
  try {
    await finishJobOnce(q, jobId, deps, stopCode);
  } finally {
    finishing.delete(jobId);
  }
}
async function finishJobOnce(q: Loaded, jobId: string, deps: QuestDeps, stopCode: string | null): Promise<void> {
  const { seed, plan, contract } = q;
  // a stopped job: the steps that never ran are skipped with the reason (never left pending)
  if (stopCode !== null) for (const r of await getSteps(jobId)) if (r.step_id !== ASSEMBLE_STEP && (r.status === "pending" || r.status === "running")) await setStep(jobId, r.step_id, "skipped", [], { error_code: stopCode });
  await chaseJournal(q, jobId, deps);
  const rows = (await getSteps(jobId)).filter((r) => r.step_id !== ASSEMBLE_STEP);
  const outs = rows.map((r) => stepCheckpointOf(r));
  const lines = outs
    .filter((ck) => ck?.output.artifact)
    .map((ck) => {
      const a = ck!.output.artifact!;
      return `• ${a.kind === "post" ? "Bài đăng" : a.kind === "image" ? "Ảnh" : a.kind === "text" ? "Bài viết" : "Tệp"}: ${a.title}${a.version ? ` (v${a.version})` : ""}${a.url ? ` — ${a.url}` : ""}`;
    });
  const steps = evaluateJob(contract.acceptance.filter((a) => a.step !== ASSEMBLE_STEP), (await stepViews(jobId)).filter((v) => v.step_id !== ASSEMBLE_STEP));
  const ready = steps.status === "completed_verified" && stopCode === null;
  const delivery = [plan.assemble.do, ...lines].join("\n").slice(0, 1500);
  const at = new Date(deps.now()).toISOString();
  const att = await beginAttempt(jobId, ASSEMBLE_STEP, 1);
  let review: Review | null = null;
  if (ready) {
    review = await deps
      .review({ seed, jobId, stepId: ASSEMBLE_STEP, round: 1, goal: plan.goal, task: plan.assemble.do, artifactRef: null, version: null, content: [delivery, ...outs.map((ck) => ck?.output.summary ?? "").filter(Boolean)].join("\n").slice(0, 6000) })
      .catch(() => null);
  }
  const out: StepOutput = {
    contract: STEP_OUTPUT_CONTRACT,
    job_id: jobId,
    step_id: ASSEMBLE_STEP,
    attempt: 1,
    status: ready ? "ok" : "partial",
    artifact_ref: null,
    artifact: null,
    evidence_ref: review?.verdict === "pass" ? [`rvw:${review.review_id}`] : [],
    summary: delivery,
    out_key: null,
    error_code: ready ? null : (stopCode ?? "steps_unmet"),
    usage: { tokens_in: 0, tokens_out: 0, ms: 0 },
    at,
  };
  await setStepCheckpoint(jobId, ASSEMBLE_STEP, { output: out, reviews: review ? [review] : [] });
  {
    // PHASE-0.127 S127-B1: the assemble link has its trace too (its only model call is the final review)
    const ta: AttemptTrace = { key: att.idempotency_key, role: "assemble", level: 4, minLevel: 4, tags: [], chars: delivery.length, r: null, gate: { result: ready ? "pass" : "fail", codes: ready ? [] : [stopCode ?? "steps_unmet"], fixSent: false }, review, wave: null };
    await traceWrite(ta);
  }
  await setStep(jobId, ASSEMBLE_STEP, ready ? "completed_verified" : "skipped", evidenceOfRefs(out.evidence_ref, at), ready ? {} : { error_code: out.error_code ?? "" });
  await finishAttempt(att.idempotency_key, { status: "ok" });
  const verdict = evaluateJob(contract.acceptance, await stepViews(jobId));
  const final: JobStatus = verdict.status === "completed_verified" ? "completed_verified" : lines.length === 0 && steps.status !== "completed_partial" ? "failed" : "completed_partial";
  const why = final === "completed_verified" ? "" : (stopCode ?? (review && review.verdict !== "pass" ? "assemble_review" : (verdict.unmet[0]?.why ?? "")));
  // S127-OR9: a job left `queued` (a Map note / an answer re-queued it while this pass ran) cannot move to a final status directly (job-acceptance NEXT) — the old
  // code then sent the message anyway, the job stayed queued, ran again and sent it a second time. Go through `running`; send only if THIS call wrote the final status.
  const before = await getJob(seed.tenantId, jobId);
  if (before?.status === "queued") await moveJob(seed.tenantId, jobId, "running");
  if (!(await moveJob(seed.tenantId, jobId, final, why))) {
    const now = await getJob(seed.tenantId, jobId);
    log.warn({ jobId, final, status: now?.status ?? null }, "Không ghi được trạng thái cuối của việc — không gửi tin kết việc lần nữa");
    if (!now || ["completed_verified", "completed_partial", "failed", "cancelled"].includes(now.status)) return;
  }
  questLog(jobId, { step: null, kind: "info", text: final === "completed_verified" ? "✅ Xong việc" : final === "failed" ? "✖ Việc chưa làm được" : "◐ Xong một phần" });
  if (final !== "failed") await openFeedbackBox(jobId, deps.now()); // [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3: the completed snapshot already carries the Map's feedback box
  await tell(seed.tenantId, jobId, "completed", q);
  const head = final === "completed_verified" ? `✅ Xong việc «${plan.goal}»` : final === "failed" ? `✖ Việc «${plan.goal}» chưa làm được` : `◐ Việc «${plan.goal}» xong một phần`;
  const notes = review && review.verdict !== "pass" ? `\nEm soát lần cuối thấy: ${review.checks.filter((c) => c.result !== "pass").map((c) => c.note || c.ask).join("; ").slice(0, 300)}` : "";
  // Q1.7 (Q125-14): a version the owner accepted with a doubt ⇒ the doubt is the stated limitation + what to send next time
  const limits = rows.flatMap((r) => {
    const g = stepCheckpointOf(r)?.gate;
    return g?.resolved?.n === GATE_ACCEPT && g.kind !== "info" ? [g.question.replace(/^Em còn băn khoăn:\s*/, "")] : []; // W1: a field answer is data, not a limitation
  });
  // C3 (D125-19): a step the owner skipped is said plainly — the job is partial by the owner's choice, not a failure to hide
  const skipped = rows.flatMap((r) => {
    const st = r.status === "skipped" && r.error_code === "owner_skip" ? plan.steps.findIndex((x) => x.id === r.step_id) : -1;
    return st < 0 ? [] : [`⏭ Bỏ theo ý Boss: bước ${st + 1} — ${clipWords(plainStepText(plan, plan.steps[st]!.do), 80)}`];
  });
  // [2026-10-21 10:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B15/B16 (AC-7, AC-13): one hand-over record next to the assemble step + a 24 h feedback window; the final message asks for 👍 / 👎 / sửa
  const asks = final !== "failed";
  // [2026-10-24 05:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-18 — 👍 / 👎 / sửa ONLY when the job is fully done (never on a partial); D128-17 — a job whose broken
  // step already sent its fallback result (the continuation's question was answered 0 / 2, timed out after 24 h, or a new job took over) ends QUIETLY: no second result
  const quiet = QUIET_STOPS.has(stopCode ?? "");
  if (!quiet) await deps.send(seed, [head, ...lines, ...skipped, notes, ...limitationLines(limits.join("; ")), final === "completed_verified" ? FEEDBACK_ASK : ""].filter(Boolean).join("\n"));
  // [2026-10-23 08:19 PM Johnny Chu - Chu Hoàng Anh] S127-OR10 (rule: link Quest Map khi nhận việc VÀ khi gửi file) — a fresh link with the delivered work, so the owner sees every step and its proof
  if (asks && !quiet) await deps.sendLink(seed, jobId).catch(() => false);
  if (asks) {
    const traces = await attemptTraces(jobId).catch(() => []);
    const tokens = traces.reduce((n, a) => n + (a.trace ? a.trace.usage.in + a.trace.usage.out + (a.trace.review ? a.trace.review.usage.in + a.trace.review.usage.out : 0) : 0), 0);
    const startedAt = (await getDb().get<{ created_at: string }>("SELECT created_at FROM assistant_jobs WHERE job_id = ?", [jobId]).catch(() => undefined))?.created_at;
    const minutes = startedAt ? Math.max(0, (deps.now() - Date.parse(startedAt) - waitedMs(rows, deps.now())) / 60_000) : null;
    const handoff = buildHandoff({ jobId, outcome: final, at: new Date(deps.now()).toISOString(), products: lines, evidence: outs.flatMap((ck) => ck?.output.evidence_ref ?? []), limits: [...limits, ...skipped, notes.trim()], llmCalls: traces.filter((a) => a.trace).length + traces.filter((a) => a.trace?.review).length + 1, tokens, minutes });
    await storeHandoff(jobId, handoff, deps.now());
    // [2026-10-22 01:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B13 (D128-10): final-output@1 = this hand-over + <ket_qua_cuoi> by plan@2 final_output (Điều phối reads it)
    const v2 = planV2Of(q.contract.inputs as Record<string, unknown>, plan);
    const lastLayers = (id: string) => [...traces].reverse().find((a) => a.step_id === id && a.trace?.gate.layers?.length)?.trace?.gate.layers ?? [];
    const fsteps = plan.steps.map((s) => { const r = rows.find((x) => x.step_id === s.id); return { id: s.id, n: s.n, status: r?.status ?? "pending", output: r ? (stepCheckpointOf(r)?.output ?? null) : null, layers: lastLayers(s.id) }; });
    await storeFinalOutput(jobId, { contract: FINAL_OUTPUT_CONTRACT, job_id: jobId, schema_id: v2.final_output.schema_id, xml: renderFinalOutput({ jobId, v2, steps: fsteps, limits: handoff.limits }), at: new Date(deps.now()).toISOString() });
  }
}

/**
 * The client's signal (D125-7): a product is proven by the journal row the SITE writes when the file reaches it (turn-complete → listener).
 * That road is asynchronous (outbox → Hub → site), so before the final status the runner keeps asking for the rows still missing —
 * QUEST_JOURNAL_ROUNDS more rounds, QUEST_JOURNAL_WAIT_MS apart — and only then lets a missing row count as missing.
 */
export const QUEST_JOURNAL_ROUNDS = 4;
export const QUEST_JOURNAL_WAIT_MS = 15_000;
async function chaseJournal(q: Loaded, jobId: string, deps: QuestDeps): Promise<void> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let round = 0; round < QUEST_JOURNAL_ROUNDS; round++) {
    const rows = await getSteps(jobId);
    const want = q.plan.steps
      .map((s) => ({ s, row: rows.find((r) => r.step_id === s.id) }))
      .filter(({ s, row }) => row && row.status === "completed_verified" && s.acceptance.includes("journal_row"))
      .map(({ s, row }) => ({ s, ck: stepCheckpointOf(row!) }))
      .filter(({ ck }) => ck && !ck.output.evidence_ref.some((r) => r.startsWith("journal:")) && ck.output.evidence_ref.some((r) => r.startsWith("out:")));
    if (want.length === 0) return;
    if (round > 0) await sleep(QUEST_JOURNAL_WAIT_MS);
    for (const { s, ck } of want) {
      const outs = ck!.output.evidence_ref.filter((r) => r.startsWith("out:")).map((r) => r.slice(4));
      const ids = await deps.journalOfOutputs(q.seed, outs).catch(() => ({}) as Record<string, number>);
      const found = Object.values(ids);
      log.info({ jobId, step: s.id, round, asked: outs.length, found: found.length }, "Chờ dòng journal của client");
      if (found.length === 0) continue;
      const refs = [...new Set([...ck!.output.evidence_ref, ...found.map((id) => `journal:${id}`)])].slice(0, 6);
      const output: StepOutput = { ...ck!.output, evidence_ref: refs };
      await setStepCheckpoint(jobId, s.id, { output, reviews: ck!.reviews });
      await setStep(jobId, s.id, "completed_verified", evidenceOfRefs(refs, new Date(deps.now()).toISOString()));
    }
  }
}

/** resume the planned jobs a previous process left (call once at boot, after lease recovery) */
export async function resumeQuestJobs(deps: QuestDeps, nowMs = Date.now()): Promise<number> {
  const since = new Date(nowMs - 24 * 3600_000).toISOString();
  const rows = await getDb().all<{ tenant_id: number; job_id: string }>("SELECT tenant_id, job_id FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND status IN ('queued', 'running', 'retryable_failed') AND created_at > ?", [since]);
  for (const r of rows) void runQuestJob(r.tenant_id, r.job_id, deps);
  // [2026-10-21 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — a job waiting for its owner keeps waiting after a restart: re-arm its reminder / timeout / gathering
  const waiting = await getDb().all<{ tenant_id: number; job_id: string }>("SELECT tenant_id, job_id FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND status = 'waiting_approval' AND created_at > ?", [since]);
  for (const w of waiting) {
    const open = openGateOf(await getSteps(w.job_id));
    if (open) deps.onGateOpened?.(w.tenant_id, w.job_id, open.gate);
  }
  return rows.length;
}

export type { Loaded as QuestLoaded };
export { sha16 as questSha16 };
export type QuestEvidence = Evidence;
export type QuestStepState = ProgressState;
