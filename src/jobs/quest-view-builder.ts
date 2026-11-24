// @axis twin-agent-axis@1 surface channel
import type { Evidence, JobStatus, StepStatus } from "./job-contracts.js";
import { traceBrief, type LinkTrace } from "./agentic-contracts.js";
import { handoffTag, priorOfOutput, roleOf } from "./quest-chain.js";
import { workerOfRole } from "./worker-registry.js";
import type { SkillProbe } from "../skills/skill-probe.js";
import { QUEST_HANDOFF_MAX, QUEST_VIEW_CONTRACT, QUEST_VIEW_CONTRACT_V11, QUEST_VIEW_CONTRACT_V12, QUEST_VIEW_CONTRACT_V13, QUEST_VIEW_CONTRACT_V14, QUEST_VIEW_CONTRACT_V15, QUEST_VIEW_CONTRACT_V16, QUEST_VIEW_CONTRACT_V17, QUEST_VIEW_CONTRACT_V18, QUEST_VIEW_CONTRACT_V19, QUEST_VIEW_CONTRACT_V110, SKILL_NAME_RE, type Continuation, type Gate, PROGRESS_STATES, evidenceKindOf, progressState, questViewSchema, type JobContractV11, type Plan, type ProgressState, type QuestView, type StepCheckpoint } from "./quest-contracts.js";

/**
 * PHASE-0.125 Q1 (D125-3, D125-14) — the Quest Map snapshot is DERIVED from the job ledger rows (migration 053 + 057), never stored as a second state:
 * node.state comes only from `progressState(step status, evidence, review)` — what the step's agent said about itself is not an input.
 * Pure: the runner passes the rows it already read.
 */
// [2026-10-20 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — new file.

export type QuestRows = {
  job: { job_id: string; status: JobStatus; event_seq: number; updated_at: string };
  contract: JobContractV11;
  plan: Pick<Plan, "goal" | "steps">;
  steps: { step_id: string; status: StepStatus; attempts: number; evidence_json: string; checkpoint: StepCheckpoint | null; /** 1.3.0 */ error_code?: string }[];
  assemble: { state: ProgressState; review: StepCheckpoint["reviews"][number] | null; artifact_ref: string | null };
  repairs: number;
  link: boolean;
  /** PHASE-0.125 B4 — the approved skill the job follows (contract inputs.skill); absent / null = a plan from the intent layer */
  skill?: { name: string; version: number } | null;
  /** [2026-10-21 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — the owner question that is open (quest-view@1.2.0) */
  gate?: Gate | null;
  /** [2026-10-23 12:31 AM Johnny Chu - Chu Hoàng Anh] 1.9.0 (S127-FB6) — the broken step's continuation (open or resolved) + the job this one continues (FB5) */
  continuation?: Continuation | null;
  continuesFrom?: string | null;
  /** [2026-10-21 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (Q125-17) — what the request left open + the assumption in use / the owner answer */
  asks?: { id: string; q: string; suggest: string; answer: string | null }[];
  /** C3 (D125-19): the live log lines + paused by the owner */
  log?: { at: string; step: string | null; kind: "step" | "tool" | "gate" | "review" | "owner" | "info"; text: string }[];
  paused?: boolean;
  /** [2026-10-21 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B7 — the attempts of the job with their link-trace@1 (job-store attemptTraces) + tokens per orchestration kind; absent ⇒ a 1.2 view as before */
  traces?: { step_id: string; attempt_no: number; trace: LinkTrace | null }[];
  byKind?: Partial<Record<"router" | "plan" | "review" | "compact" | "assemble" | "work", number>>;
  /** [2026-10-21 10:19 PM Johnny Chu - Chu Hoàng Anh] 1.4.0 — skill-probe@1 of the turn that opened the job (contract inputs.skill_probe) */
  skillProbe?: SkillProbe | null;
  /** [2026-10-22 12:14 AM Johnny Chu - Chu Hoàng Anh] 1.6.0 — step id ⇒ the skill's delegation pieces it covers (contract inputs.delegation) */
  delegation?: Record<string, string[]> | null;
  /** [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] S128-B15 — 1.7.0: the final-output@1 of the job (assemble checkpoint data.final_output), schema + time only */
  finalOutput?: { schema_id: string; at: string } | null;
  /** [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3 — 1.5.0: the feedback box of the assemble checkpoint (finished jobs only); `open` computed by the caller (window + nothing given yet) */
  /** [2026-10-24 01:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 — 1.10.0: steps the runner moved from ⚡ direct to the agent road (control.escalated) */
  escalated?: readonly string[];
  feedback?: { open: boolean; open_until: string; items: { verdict: "up" | "down" | "fix"; at: string; source: "zalo_reply" | "map" | "web" }[] } | null;
};

/** 1.4.0: the hand-off the next link read, cut at QUEST_HANDOFF_MAX (the site keeps the whole view ≤ 40 KB) */
const handoffOf = (stepId: string, n: number, o: NonNullable<StepCheckpoint["output"]>): string => {
  const x = handoffTag(priorOfOutput(stepId, n, o));
  return x.length > QUEST_HANDOFF_MAX ? `${x.slice(0, QUEST_HANDOFF_MAX)}
…(cắt bớt)` : x;
};

const kindsOf = (json: string): Set<string> => {
  try {
    return new Set((JSON.parse(json || "[]") as Evidence[]).map((e) => e.kind));
  } catch {
    return new Set();
  }
};

export function buildQuestView(r: QuestRows): QuestView | null {
  const acceptance = r.contract.acceptance;
  // PHASE-0.130 W4: roads are shown only when dispatch changed something — at least one step is ⚡ direct / ⛓ workflow; an all-agent plan renders exactly as before 0.130
  const roads = r.plan.steps.some((s) => s.mode === "direct" || s.mode === "workflow");
  const nodes: QuestView["nodes"] = r.contract.steps.map((cs) => {
    const row = r.steps.find((s) => s.step_id === cs.step_id);
    const ps = r.plan.steps.find((s) => s.id === cs.step_id);
    const status: StepStatus = row?.status ?? "pending";
    const have = kindsOf(row?.evidence_json ?? "[]");
    const needs = acceptance.filter((a) => a.step === cs.step_id).map((a) => a.need);
    const proven = needs.filter((n) => n !== "review_pass");
    const ck = row?.checkpoint ?? null;
    const last = ck?.reviews[ck.reviews.length - 1] ?? null;
    const unmet = needs.filter((n) => !have.has(n)).length;
    const derived = progressState({ status, review: cs.review, review_verdict: last?.verdict ?? null, unmet });
    const o = ck?.output ?? null;
    // PHASE-0.127 S127-B7: every attempt of this step (not only the last checkpoint) — tokens / ms are their sum (G127-23)
    const atts = (r.traces ?? []).filter((a) => a.step_id === cs.step_id && a.trace).sort((a, b) => a.attempt_no - b.attempt_no);
    const briefs = atts.slice(-5).map((a) => traceBrief(a.attempt_no, a.trace!));
    const sumTok = atts.reduce((s, a) => s + traceBrief(a.attempt_no, a.trace!).in + traceBrief(a.attempt_no, a.trace!).out, 0);
    const sumMs = atts.reduce((s, a) => s + traceBrief(a.attempt_no, a.trace!).ms, 0);
    const lastModel = atts.length ? atts[atts.length - 1]!.trace!.model : "";
    const artifact =
      o?.artifact && o.artifact_ref
        ? { kind: o.artifact.kind, title: o.artifact.title.slice(0, 120), ref: o.artifact_ref, version: o.artifact.version ?? null, url: o.artifact.url ?? null }
        : null;
    return {
      step_id: cs.step_id,
      n: cs.position,
      label: (ps?.do ?? cs.step_id).slice(0, 120),
      group: cs.group,
      executor: cs.executor,
      depends_on: cs.depends_on,
      step_status: status,
      needs_review: cs.review,
      state: derived.state,
      reason: derived.reason,
      attempts: row?.attempts ?? 0,
      artifact,
      checks: { artifact: artifact !== null, evidence: proven.every((n) => have.has(n)), acceptance: unmet === 0 },
      review: last ? { round: last.round, verdict: last.verdict } : null,
      ms: atts.length ? sumMs : (o?.usage.ms ?? 0),
      tokens: atts.length ? sumTok : o ? o.usage.tokens_in + o.usage.tokens_out : 0,
      ...(atts.length ? { trace: briefs, ...(lastModel ? { model: lastModel } : {}) } : {}),
      ...(row?.error_code && /^[a-z][a-z0-9_]{0,39}$/.test(row.error_code) ? { error_code: row.error_code } : {}),
      ...(derived.state === "done" && o && o.status === "ok" ? { handoff: handoffOf(cs.step_id, cs.position, o) } : {}),
      // S128-B15 (1.7.0): the gate ladder of the newest attempt that has one + the worker role next to it
      ...(() => {
        const g = [...atts].reverse().find((a) => a.trace!.gate.layers?.length === 5)?.trace!.gate.layers;
        return g ? { gates: g.map((x) => ({ g: x.g, r: x.r, ...(x.code ? { code: x.code } : {}), ...(x.field ? { field: x.field } : {}) })), ...(ps ? { worker: workerOfRole(roleOf(ps)) } : {}) } : {};
      })(),
      ...(r.delegation?.[cs.step_id]?.length ? { pieces: r.delegation[cs.step_id]!.filter((p) => /^[a-z][a-z_]{1,29}$/.test(p)).slice(0, 8) } : {}),
      // [2026-10-24 12:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (1.10.0) — the step road from the plan; escalated = the runner recorded the move to the agent road (control.escalated — not the attempt count, which a 429 retry also bumps)
      ...(ps?.mode && roads ? { mode: ps.mode, ...(ps.mode === "agent" && ps.dispatch?.why && /^[a-z][a-z0-9_]{1,39}$/.test(ps.dispatch.why) ? { why: ps.dispatch.why } : {}), ...(ps.mode === "direct" && r.escalated?.includes(cs.step_id) ? { escalated: true as const } : {}) } : {}),
    };
  });
  const count = (st: ProgressState) => nodes.filter((n) => n.state === st).length;
  const usageTokens = nodes.reduce((s, n) => s + n.tokens, 0);
  const llmCalls = r.steps.reduce((s, x) => s + (x.attempts ?? 0) + (x.checkpoint?.reviews.length ?? 0), 0) + (r.assemble.review ? 1 : 0) + 1; // +1 = the plan call
  // [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] S127-SK3 (1.8.0) — the client's KN-<id>@v<n> when the opening turn's probe loaded this very skill + version
  const kn = r.skill && r.skillProbe?.loaded?.name === r.skill.name && r.skillProbe.loaded.version === r.skill.version ? r.skillProbe.loaded.ref : undefined;
  const skill = r.skill && SKILL_NAME_RE.test(r.skill.name) ? { name: r.skill.name, version: r.skill.version, version_ref: kn ?? `skill:${r.skill.name}@v${r.skill.version}` } : null;
  const byKind = r.byKind && Object.keys(r.byKind).length ? Object.fromEntries(Object.entries(r.byKind).map(([k, n]) => [k, Math.max(0, Math.trunc(n ?? 0))])) : undefined;
  const fb = r.feedback && ["completed_verified", "completed_partial"].includes(r.job.status) ? { open: r.feedback.open && r.feedback.items.length === 0, open_until: r.feedback.open_until, items: r.feedback.items.slice(-5).map((x) => ({ verdict: x.verdict, at: x.at, source: x.source })) } : null;
  const fo = r.finalOutput && ["completed_verified", "completed_partial"].includes(r.job.status) && /^[a-z][a-z0-9_.-]{1,59}$/.test(r.finalOutput.schema_id) ? { schema_id: r.finalOutput.schema_id, at: r.finalOutput.at } : null;
  const v14 = nodes.some((n) => n.handoff !== undefined) || !!r.skillProbe;
  const v13 = nodes.some((n) => n.trace !== undefined || n.model !== undefined || n.error_code !== undefined) || byKind !== undefined;
  const v = {
    contract: nodes.some((n) => n.mode !== undefined) ? QUEST_VIEW_CONTRACT_V110 : r.continuation || r.continuesFrom ? QUEST_VIEW_CONTRACT_V19 : skill?.version_ref.startsWith("KN-") ? QUEST_VIEW_CONTRACT_V18 : nodes.some((n) => n.gates) || fo ? QUEST_VIEW_CONTRACT_V17 : nodes.some((n) => n.pieces?.length) ? QUEST_VIEW_CONTRACT_V16 : fb ? QUEST_VIEW_CONTRACT_V15 : v14 ? QUEST_VIEW_CONTRACT_V14 : v13 ? QUEST_VIEW_CONTRACT_V13 : r.gate || r.asks?.length || r.log?.length || r.paused ? QUEST_VIEW_CONTRACT_V12 : skill ? QUEST_VIEW_CONTRACT_V11 : QUEST_VIEW_CONTRACT,
    ...(r.log?.length ? { log: r.log.slice(-20).map((l) => ({ at: l.at, step: l.step && /^[a-z][a-z0-9_]{0,39}$/.test(l.step) ? l.step : null, kind: l.kind, text: l.text.slice(0, 200) })) } : {}),
    ...(r.paused ? { paused: true as const } : {}),
    ...(r.asks?.length ? { asks: r.asks.slice(0, 3).map((a) => ({ id: a.id, q: a.q, suggest: a.suggest, answer: a.answer })) } : {}),
    job_id: r.job.job_id,
    ...(fb ? { feedback: fb } : {}),
    ...(r.skillProbe ? { skill_probe: r.skillProbe } : {}),
    ...(fo ? { final_output: fo } : {}),
    ...(r.continuation ? { continuation: { step_id: r.continuation.step_id, reason: r.continuation.reason, code: r.continuation.code, done: r.continuation.done.length, pending: r.continuation.pending.length, question: r.continuation.question, resolved: r.continuation.resolved ? { n: r.continuation.resolved.n, by: r.continuation.resolved.by } : null } } : {}), // S127-FB6
    ...(r.continuesFrom && /^job_[0-9A-Za-z]{10,40}$/.test(r.continuesFrom) ? { continues_from: r.continuesFrom } : {}), // S127-FB5
    ...(r.gate ? { gate: { ask_id: r.gate.ask_id, kind: r.gate.kind, step_id: r.gate.step_id, question: r.gate.question, options: r.gate.options, default: r.gate.default, to: r.gate.to, expires_at: r.gate.expires_at, answers: r.gate.answers.length } } : {}),
    ...(skill ? { skill } : {}),
    seq: r.job.event_seq,
    goal: r.plan.goal.slice(0, 200),
    status: r.job.status,
    progress: { done: count("done"), total: nodes.length, by_state: Object.fromEntries(PROGRESS_STATES.map((s) => [s, count(s)])) },
    nodes,
    assemble: { state: r.assemble.state, review: r.assemble.review ? { round: r.assemble.review.round, verdict: r.assemble.review.verdict } : null, artifact_ref: r.assemble.artifact_ref },
    repairs: r.repairs,
    link: r.link ? { panel: "jobs.quest" as const, via: "panel-link@1" as const } : null,
    usage: { tokens: usageTokens, llm_calls: llmCalls, ...(byKind ? { by_kind: byKind } : {}) },
    updated_at: r.job.updated_at,
  };
  const p = questViewSchema.safeParse(v);
  return p.success ? p.data : null;
}

/** the evidence kinds a list of typed refs proves (for setStep) */
export function evidenceOfRefs(refs: readonly string[], at: string): Evidence[] {
  const out: Evidence[] = [];
  refs.forEach((ref, i) => {
    const kind = evidenceKindOf(ref);
    // [2026-10-22 01:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B6 (G3): no fake "read_back" — a journal row was looked up on the site (provider_lookup), an approval /
    // post was acknowledged by the provider, everything else (file version, output id, tool hash, review) is checked by code against what the attempt produced (computed)
    if (kind) out.push({ id: `evi_${i + 1}`, kind, ref, method: kind === "approval" || kind === "post_link" ? "provider_ack" : kind === "journal_row" ? "provider_lookup" : "computed", verified_at: at });
  });
  return out;
}
