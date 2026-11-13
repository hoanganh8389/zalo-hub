// @axis twin-agent-axis@1 surface zalo_personal
import type { SmallLlm } from "../agent/outreach-wording.js";
import type { Executor } from "../executors/executor-registry.js";
import { createLogger } from "../shared/logger.js";
import { createJob, jobIdempotencyKey, newJobId } from "./job-store.js";
import { questCatalog, stepTools, type PlanKnown } from "./quest-catalog.js";
import { builtinHintLines, builtinSkillHints } from "../skills/builtin-skills.js"; // PHASE-0.130 W2-2
import { COMPOSE_EXECUTOR, JOB_CONTRACT_V11, jobMatchesPlan, planHash, type JobContractV11, type Plan, type PlanStep } from "./quest-contracts.js";
import { smallWinOf } from "./small-win.js"; // [2026-10-24 10:05 AM Johnny Chu - Chu Hoàng Anh] W6-13: the draft step is named in the ack
import { questContextOf, questSkillOf, type QuestAskCtx, type QuestContext, type QuestSkill } from "./quest-context.js";
import { planQuest } from "./quest-planner.js";
import { limitOf, thinkConfig } from "../config/agent-config.js";
import { fanOutResearch, type ThinkWide } from "./quest-think-wide.js"; // [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-6
import { rubricOf, type RubricItem } from "./quest-chain.js";
import { matchDelegation, mergeRubric } from "./quest-delegation.js";
import type { SkillPlan } from "../skills/skill-plan.js";
import type { SkillProbe } from "../skills/skill-probe.js";
import type { SkillBody } from "../skills/skill-body.js"; // [2026-10-22 11:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2
import { upgradePlan } from "./plan-v2.js";
import { ASSEMBLE_STEP, cancelQuestJob, loadQuest, openStartGate, plainStepText, questParallel, saveControl, type QuestDeps } from "./quest-runner.js";
import { startCardTail } from "./quest-gate.js"; // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14
import type { Gate } from "./quest-contracts.js";

const log = createLogger("quest-start");

/**
 * PHASE-0.125 Q1 — the door from the owner's chat turn to a background job (D125-8: answer at once, run in the background, send the Quest Map link).
 * Called by agent-loop when the intent layer saw ≥ 2 tasks. Returns the reply of the turn, or null (no runnable plan ⇒ the normal turn runs).
 */
// [2026-10-20 02:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — new file.

export type QuestStartInput = {
  tenantId: number;
  accountId: string;
  threadId: string;
  /** the owner's user ref (64 hex) */
  userRef: string;
  turnRef: string;
  text: string;
  recent: readonly string[];
  tasks: readonly { goal: string; group: string }[];
  executors: readonly Executor[];
  available: ReadonlySet<string>;
  llm: SmallLlm;
  modelName: string;
  deps: QuestDeps;
  now?: () => Date;
  /** planner rounds: 1 = no repair round (a guess from the ranking must not delay a normal chat turn) */
  rounds?: number;
  /** false = only create the job (tests run it themselves) */
  autoRun?: boolean;
  /** [2026-10-20 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B2 — the approved skill this sentence pinned (≥ 2 steps): the planner follows it, each step keeps its source guard */
  skill?: { plan: SkillPlan; userUrls: readonly string[]; /** [2026-10-22 11:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 — the approved body (pinned version), read by the turn with skills.get */ body?: SkillBody | null } | null;
  /** [2026-10-21 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 (Q125-16) — display name of the person who gave the job; the job asks them by name */
  requester?: string;
  /** [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B10 — the job-request@1 <yeu_cau> block for the planner */
  requestXml?: string;
  /** [2026-10-23 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-7 — what the request made known (slot names, files in the turn) so code answers Q1 "đủ input?" per step */
  known?: PlanKnown;
  /** [2026-10-23 12:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB5 (D127-18 RF-6) — the broken job this one continues; its done products ride in requestXml (<viec_truoc>) */
  continues?: { job_id: string };
  /** [2026-10-21 10:19 PM Johnny Chu - Chu Hoàng Anh] skill-probe@1 of the turn that opened the job — kept in the contract, shown on the Quest Map */
  skillProbe?: SkillProbe;
  /** S127-B26 — who gave the job (staff ⇒ R0 / R1 catalog only); absent = owner */
  role?: "owner" | "staff";
};

/** PHASE-0.125 B3 — the journal read never holds the owner's reply long */
export const QUEST_JOURNAL_READ_MS = 4000;

const SIDE = { R0: "read", R1: "draft", R2: "external_send", R3: "money" } as const;

/** plan@1 ⇒ job-contract@1.1.0 (pure). `inputs` holds what only the cell needs: the plan, the 1-1 chat, each step's tools */
export function contractOfPlan(plan: Plan, i: { jobId: string; tenantId: number; userRef: string; threadId: string; tools: Record<string, string[]>; skill?: QuestSkill | null; context?: QuestContext; rubric?: Record<string, RubricItem[]>; skillProbe?: SkillProbe; delegation?: Record<string, string[]>; thinkWide?: ThinkWide; /** S127-FB5 */ continues?: { job_id: string } }): JobContractV11 {
  return {
    contract: JOB_CONTRACT_V11,
    job_id: i.jobId,
    idempotency_key: jobIdempotencyKey(i.tenantId, i.userRef, "plan", 0, `${plan.origin.account_id}:${plan.origin.turn_id}`),
    tenant_ref: plan.tenant_ref,
    owner_user_ref: i.userRef,
    identity_ref: plan.identity_ref,
    actor: { type: "user", ref: i.userRef },
    origin: plan.origin,
    skill: { id: `plan:${plan.plan_id}`, version: 0, hash: planHash(plan) },
    plan_ref: { plan_id: plan.plan_id, hash: planHash(plan), round: 0 },
    steps: plan.steps.map((s) => ({ step_id: s.id, position: s.n, executor: s.agent.executor ?? null, group: s.agent.group, depends_on: s.depends_on, side_effect: SIDE[s.risk], risk: s.risk, review: s.review, product_kind: s.product?.kind ?? null })),
    inputs: { plan, thread_id: i.threadId, tools: i.tools, ...(i.skill ? { skill: i.skill } : {}), ...(i.context ? { context: i.context } : {}), ...(i.rubric ? { rubric: i.rubric } : {}), ...(i.skillProbe ? { skill_probe: i.skillProbe } : {}), ...(i.delegation ? { delegation: i.delegation } : {}), ...(i.thinkWide ? { think_wide: i.thinkWide } : {}), ...(i.continues ? { continues: { job_id: i.continues.job_id } } : {}) /* S127-FB5 */, plan_v2: upgradePlan(plan) /* [2026-10-22 01:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B10 */ },
    execution_policy: {
      allowed_executors: [...new Set(plan.steps.flatMap((s) => (s.agent.executor ? [s.agent.executor] : [])))].length ? [...new Set(plan.steps.flatMap((s) => (s.agent.executor ? [s.agent.executor] : [])))] : [COMPOSE_EXECUTOR],
      approvals: plan.steps.filter((s) => s.approval === "owner").map((s) => s.id),
      deadline_s: plan.limits.deadline_s,
      max_repairs: plan.limits.max_repairs,
      report: { per_step: true, quest_link: true },
    },
    acceptance: [...plan.steps.flatMap((s) => s.acceptance.map((need) => ({ step: s.id, need }))), { step: ASSEMBLE_STEP, need: "review_pass" }],
  };
}

/** the reply the owner gets at once (the cell's own words, no model) */
export function questAckText(plan: Plan, asks: readonly QuestAskCtx[] = [], /** [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] D128-14: the confirm card's gate ⇒ "Boss nhắn ok là em chạy…" + until when */ gate: Pick<Gate, "expires_at"> | null = null): string {
  // [2026-10-23 09:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR1 (D127-19 ①, doc 61) — the ORCHESTRATOR is named and the DAG is said in words: which step waits for which, which run side by side
  const light = (s: PlanStep): boolean => !!s.agent.executor && (s.risk === "R0" || s.risk === "R1") && !s.review && !s.product;
  const roots = plan.steps.filter((s) => s.depends_on.length === 0 && light(s));
  const dag = (s: PlanStep): string => {
    const parts: string[] = [];
    if (s.depends_on.length) parts.push(`cần kết quả bước ${s.depends_on.map((d) => plan.steps.find((x) => x.id === d)?.n ?? "?").join(", ")}`);
    if (roots.length >= 2 && roots.includes(s)) parts.push("chạy song song");
    if (s.approval === "owner") parts.push("chờ Boss duyệt");
    if (draftId === s.id) parts.push("bản nháp gửi Boss xem trước"); // W6-7 SW-2
    return parts.length ? ` (${parts.join(" · ")})` : "";
  };
  // [2026-10-24 10:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-13 (owner 10:0x: "câu trả lời chuyên nghiệp, đẹp, không khô cứng · thêm markdown · thay Anh/chị bằng Boss · mở output ~100%") —
  // Markdown (bold goal, a plan block, the assumptions as a list), each step said in full (240 chars, was 120: "…so sánh kè" was cut mid-word), the owner called "Boss".
  // Still the cell's own words (no model); the DAG phrases ("chạy song song", "cần kết quả bước k") and "lập N bước" stay so the Quest Map and tests read the same.
  const draftId = smallWinOf(plan.steps).draft;
  const lines = plan.steps.map((s) => `${s.n}. **${plainStepText(plan, s.do).slice(0, 240)}**${dag(s)}`);
  // [2026-10-21 11:16 AM Johnny Chu - Chu Hoàng Anh] Q1.7 C2 (Q125-17, R-ASK-SUGGEST) — what the request left open is said WITH the assumption in use; the owner corrects it on the map or in chat
  const tam = asks.length ? ["", "**Em tạm hiểu** (khác thì Boss sửa trên bản đồ việc hoặc nhắn em):", ...asks.map((a) => `• ${a.q}: ${a.suggest}`)] : [];
  return [
    `Dạ Boss, em nhận việc **«${plan.goal}»**.`,
    "",
    `Việc nhiều phần nên em làm người điều phối: lập ${plan.steps.length} bước, giao từng bước cho trợ lý con và kiểm kết quả trước khi chuyển bước sau:`,
    "",
    "**Kế hoạch**",
    ...lines,
    ...tam,
    "",
    // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK): the card asks ONCE — "ok" confirms AND starts; nothing runs before it
    ...(gate ? ["Bản đồ việc (xem trước từng bước) em gửi link ngay sau tin này.", ...startCardTail(gate)] : ["Em chạy nền, xong cả chuỗi em gửi kết quả một lần trong chat này; bản đồ việc em gửi link ngay sau tin này ạ."]),
  ].join("\n");
}

export async function startQuest(i: QuestStartInput): Promise<string | null> {
  if (i.tenantId <= 0 || !/^[0-9a-f]{64}$/.test(i.userRef) || !/^\d{1,30}$/.test(i.threadId)) return null;
  // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] S127-B26 — a job a STAFF member gives never plans an outside send / money step (R2 / R3 stay the owner's)
  const catalog = questCatalog(i.executors, i.available).filter((e) => i.role !== "staff" || e.risk === "R0" || e.risk === "R1");
  if (catalog.length === 0) return null;
  const lookup = (id: string) => catalog.find((e) => e.id === id);
  const now = (i.now ?? (() => new Date()))();
  const jobId = newJobId();
  // B3: the newest rows of the owner's client journal — context for the planner and every step (read once, kept in the contract)
  const seed = { tenantId: i.tenantId, accountId: i.accountId, threadId: i.threadId, userRef: i.userRef };
  const journal = i.deps.journalContext
    ? await Promise.race([i.deps.journalContext(seed).catch(() => [] as string[]), new Promise<string[]>((r) => setTimeout(() => r([]), QUEST_JOURNAL_READ_MS).unref?.())])
    : [];
  const skill = i.skill ? questSkillOf(i.skill.plan, i.skill.userUrls, i.skill.body ?? null) : null; // S127-SK2: + body (kept in the contract)
  let asks: QuestAskCtx[] = [];
  // [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] S127-B20 — a skill with `delegation`: the plan must cover every piece (code check, one repair round)
  const pieces = skill?.plan.delegation ?? [];
  // [2026-10-23 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-2 — no tenant skill leads this job ⇒ ≤ 2 built-in recipes whose tools are all available, as hints for the planner
  const builtinHints = skill ? [] : builtinSkillHints(i.text, i.available);
  if (builtinHints.length) log.info({ hints: builtinHints.map((s) => s.name) }, "Gợi ý mẫu quy trình built-in cho planner");
  const planned = await planQuest({
    ...(pieces.length ? { check: (p: Plan) => matchDelegation(p, pieces).problems } : {}),
    onMissing: (m) => {
      asks = m;
    },
    text: i.text,
    recent: i.recent,
    tasks: i.tasks,
    catalog,
    lookup: (id) => {
      const e = lookup(id);
      return e ? { group: e.group, risk: e.risk } : undefined;
    },
    llm: i.llm,
    skill: skill?.plan ?? null,
    journal,
    ...(i.requestXml ? { requestXml: i.requestXml } : {}),
    ...(i.known ? { known: i.known } : {}), // PHASE-0.130 DP-7
    ...(builtinHints.length ? { builtin: builtinHintLines(builtinHints) } : {}), // PHASE-0.130 W2-2
    ...(i.rounds ? { rounds: i.rounds } : {}),
    modelName: i.modelName,
    base: { plan_id: `pln_${jobId.slice(4)}`, tenant_ref: `t_${i.tenantId}`, identity_ref: i.userRef, origin: { surface: "zalo_1_1", account_id: i.accountId, turn_id: i.turnRef.slice(0, 120) }, created_at: now.toISOString() },
    log: (msg, data) => log.info(data ?? {}, msg),
  });
  // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 limits.deadline_s of THIS number (default 900 = QUEST_DEFAULT_LIMITS), set before the contract hash
  const plan0 = planned ? { ...planned, limits: { ...planned.limits, deadline_s: limitOf("QUEST_DEADLINE_S", i.accountId) } } : null;
  if (!plan0 || plan0.steps.length < 2) return null; // one step is a normal turn's job
  // [2026-10-22 04:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 G-6 (PC-11): a research step that needs many sources ⇒ N angles in one wave + a merge, by code, only when the number runs steps in parallel
  const wideOut = fanOutResearch(plan0, thinkConfig(i.accountId), questParallel(i.accountId), null, (id) => { const e = lookup(id); return e ? { group: e.group, risk: e.risk } : undefined; });
  const plan = wideOut?.plan ?? plan0;
  const thinkWide: ThinkWide | null = wideOut?.wide ?? null;
  if (thinkWide) log.info({ jobId, source: thinkWide.source_step, angles: thinkWide.angles, why: thinkWide.why }, "Nghĩ rộng: tách bước tìm thành nhiều góc song song");
  const tools = Object.fromEntries(plan.steps.map((s) => [s.id, stepTools(s, catalog)]));
  const dlg = pieces.length ? matchDelegation(plan, pieces) : null; // S127-B20: the piece rubric (dlg_*) joins each step's fixed rubric; pieceOf goes in the contract for the Map
  const contract = contractOfPlan(plan, { jobId, tenantId: i.tenantId, userRef: i.userRef, threadId: i.threadId, tools, skill, context: questContextOf(i.text, i.recent, journal, i.requester ?? "", asks), rubric: Object.fromEntries(plan.steps.map((s) => [s.id, mergeRubric(rubricOf(s, { asks, skillColumns: skill?.plan.output.columns ?? [] }), dlg?.rubric[s.id] ?? [])])), ...(dlg ? { delegation: dlg.pieceOf } : {}), ...(i.skillProbe ? { skillProbe: i.skillProbe } : {}), ...(thinkWide ? { thinkWide } : {}), ...(i.continues ? { continues: i.continues } : {}) }); // R-PROMPT-CHAIN PC-4: the fixed rubric of every step, made at plan time // S127-FB5: + continues
  const mismatch = jobMatchesPlan(contract, plan);
  if (mismatch.length) {
    log.warn({ mismatch }, "Hợp đồng việc nền lệch kế hoạch — không chạy");
    return null;
  }
  const rows = [
    ...plan.steps.map((s) => ({ step_id: s.id, executor_id: s.agent.executor ?? COMPOSE_EXECUTOR, side_effect: SIDE[s.risk] })),
    { step_id: ASSEMBLE_STEP, executor_id: COMPOSE_EXECUTOR, side_effect: "read" },
  ];
  const made = await createJob(i.tenantId, contract, rows);
  if (!made.ok) {
    log.warn({ code: made.code, message: made.message }, "Không tạo được việc nền");
    return null;
  }
  if (!made.created) return `Dạ việc này em đang làm rồi ạ (mã ${made.job.job_id}), em báo từng bước trong chat này.`;
  const q = loadQuest(JSON.stringify(contract), i.tenantId);
  if (!q) return null;
  // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — the job WAITS for its one confirm (the `start` gate, 15 min): the card is this turn's reply,
  // the Quest Map link follows it (OR10: the owner reads the plan on the map before saying ok). Nothing runs here any more — "ok" runs the chain (questResolveGate).
  let gate: Gate | null = null;
  if (i.autoRun !== false) {
    gate = await openStartGate(q, jobId, i.deps);
    if (!gate) {
      await cancelQuestJob(i.tenantId, jobId, "start_gate_failed", i.deps, null).catch(() => false);
      log.warn({ jobId }, "Không mở được thẻ xác nhận — không chạy việc nền");
      return null;
    }
    setTimeout(() => {
      void (async () => {
        // [2026-10-23 08:19 PM Johnny Chu - Chu Hoàng Anh] S127-OR10 — no silent miss: say the link is late, retry at the first step report
        if (!(await i.deps.sendLink(q.seed, jobId).catch(() => false))) {
          await saveControl(i.tenantId, jobId, (c) => ({ ...c, link_pending: true })).catch(() => null);
          await i.deps.send(q.seed, "(Link bản đồ việc chưa gửi được lúc này — em gửi lại khi chạy bước đầu.)").catch(() => undefined);
        }
      })();
    }, 1500).unref?.();
  }
  // (autoRun:false: the caller runs it — tests)
  log.info({ jobId, steps: plan.steps.map((s) => s.agent.executor ?? "compose"), skill: skill ? `${skill.name}@${skill.version}` : null, journal: journal.length, confirm: gate ? gate.expires_at : null }, "Việc nền theo kế hoạch đã kiểm — chờ xác nhận một lần");
  return questAckText(plan, asks, gate);
}

/**
 * [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-15 + D128-20 (turn context) — the owner asks to run a job whose confirm card EXPIRED ("chạy đi / làm lại việc đó"):
 * never run it — clone its plan + contract into a NEW job and ask again (a fresh card, 15 min, the Quest Map link). Called by the turn-context route `revive:<job>`
 * (PHASE-0.132, agent-loop). Only the person + number of that job, only `cancelled · confirm_expired`, only inside REVIVE_MAX_MS.
 */
export const REVIVE_MAX_MS = 24 * 3_600_000;
export async function questReaskExpired(
  tenantId: number,
  jobId: string,
  deps: { send(text: string): Promise<void> },
  run: { deps?: QuestDeps; principal?: { accountId: string; userRef: string }; now?: () => Date } = {},
): Promise<{ ok: true; newJobId: string } | { ok: false; why: "not_found" | "not_expired" | "too_old" | "not_owner" }> {
  const { getDb } = await import("../db/index.js");
  const raw = await getDb().get<{ contract_json: string; skill_id: string; status: string; failure_code: string; finished_at: string | null; updated_at: string }>("SELECT contract_json, skill_id, status, failure_code, finished_at, updated_at FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const old = raw && raw.skill_id.startsWith("plan:") ? loadQuest(raw.contract_json, tenantId) : null;
  if (!raw || !old) return { ok: false, why: "not_found" };
  if (raw.status !== "cancelled" || raw.failure_code !== "confirm_expired") return { ok: false, why: "not_expired" };
  if (run.principal && (run.principal.accountId !== old.seed.accountId || run.principal.userRef !== old.seed.userRef)) return { ok: false, why: "not_owner" };
  const now = (run.now ?? (() => new Date()))();
  const endedAt = Date.parse(raw.finished_at ?? raw.updated_at);
  if (!Number.isFinite(endedAt) || now.getTime() - endedAt > REVIVE_MAX_MS) return { ok: false, why: "too_old" };
  const questDeps = run.deps ?? (await import("./quest-live.js")).liveQuestDeps();
  const fresh = newJobId();
  const plan: Plan = { ...old.plan, plan_id: `pln_${fresh.slice(4)}`, created_at: now.toISOString(), origin: { ...old.plan.origin, turn_id: `revive:${jobId}`.slice(0, 120) } };
  const c0 = old.contract;
  const contract = contractOfPlan(plan, {
    jobId: fresh,
    tenantId,
    userRef: old.seed.userRef,
    threadId: old.seed.threadId,
    tools: (c0.inputs as { tools?: Record<string, string[]> }).tools ?? {},
    ...(old.skill ? { skill: old.skill } : {}),
    context: old.context,
    ...((c0.inputs as { rubric?: Record<string, RubricItem[]> }).rubric ? { rubric: (c0.inputs as { rubric: Record<string, RubricItem[]> }).rubric } : {}),
  });
  const rows = [...plan.steps.map((s) => ({ step_id: s.id, executor_id: s.agent.executor ?? COMPOSE_EXECUTOR, side_effect: SIDE[s.risk] })), { step_id: ASSEMBLE_STEP, executor_id: COMPOSE_EXECUTOR, side_effect: "read" }];
  const made = await createJob(tenantId, contract, rows);
  if (!made.ok || !made.created) return { ok: false, why: "not_found" };
  const q = loadQuest(JSON.stringify(contract), tenantId);
  if (!q) return { ok: false, why: "not_found" };
  const gate = await openStartGate(q, fresh, questDeps);
  if (!gate) {
    await cancelQuestJob(tenantId, fresh, "start_gate_failed", questDeps, null).catch(() => false);
    return { ok: false, why: "not_found" };
  }
  await deps.send(questAckText(plan, q.context.asks ?? [], gate).replace(/^Dạ Boss, em nhận việc/, "Dạ Boss, em nhận lại việc"));
  if (!(await questDeps.sendLink(q.seed, fresh).catch(() => false))) await saveControl(tenantId, fresh, (cc) => ({ ...cc, link_pending: true })).catch(() => null);
  log.info({ from: jobId, jobId: fresh, expiresAt: gate.expires_at }, "Việc hết hạn xác nhận — mở lại thẻ, hỏi lại (không chạy)");
  return { ok: true, newJobId: fresh };
}

