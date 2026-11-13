/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4 (R-AGENTIC-CELL AC-12, doc 52 §6) — new file.
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import type { SqlParam } from "../db/port.js";
import { dayBoundsUtc } from "../brain-core/activity/activity-rollup.js";
import { usageByKind, usageOfTurns, type UsageByKind } from "../brain-core/usage/orch-usage.js";
import { attemptTraces, stepCheckpointOf } from "../jobs/job-store.js";
import type { LinkTrace } from "../jobs/agentic-contracts.js";

/**
 * `ops-day@1` — the day of the cell as an Orchestrator (PHASE-0.127 doc 30 §3, doc 52 §6):
 *   how many prompts came in, how many became background jobs (the owner's "kịch bản"), how each job went through its links
 *   (code gate, context level, review rounds, owner questions, tokens, minutes) and how the requester felt (feedback, W3).
 * Two copies from ONE builder (doc 52 §6.1):
 *   admin  every number incl. tokens — the cell dashboard only (Q127-1)
 *   owner  counts only — no tokens, no money, no maturity level (0.112 "bản tin không tiền, không token"); goes cell → Hub → site BrainLedger
 * The numbers are computed in code (p50/p95 too) — SQLite (dev) and MySQL (prod) never disagree. `measured` says which parts had data:
 * a part without data is `null`, never 0 (R-ACTIVITY-7).
 */
export const OPS_DAY_CONTRACT = "ops-day@1.0.0";

export type OpsScope = { tenantId: number; accountId?: string } | "all";

export type StepFact = { step_id: string; status: string; depends: boolean; traces: (LinkTrace | null)[]; asked: boolean; timeoutDefault: boolean };
export type JobFact = {
  job_id: string;
  tenant_id: number;
  account_id: string;
  created_at: string;
  finished_at: string | null;
  status: string;
  goal: string;
  source: "intent" | "skill" | "schedule";
  steps: StepFact[];
  waited_ms: number;
  tokens: { in: number; out: number; calls: number } | null;
  /** [2026-10-21 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B16 — the owner's feedback on the hand-over (assemble checkpoint data.feedback.items) */
  feedback?: { verdict: "up" | "down" | "fix"; lesson: string | null }[];
  /** [2026-10-23 12:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB7 (doc 59 §5.6) — a step broke (continuation@1 opened) · the owner continued it as a chat turn and it settled */
  broken?: boolean;
  continued?: boolean;
  // [2026-10-24 09:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B11 (TC-13 đo, chủ 2026-10-24: "đo số ghi chú không ai đọc") — the owner's notes on this job (contract inputs.notes) and how many no step ever read (step = null)
  notes?: { total: number; unread: number };
};
export type TurnFact = { source: string; reply_kind: string | null; request_kind: string | null; /** S127-B2: router + planner tokens of the turn (meta.orch), part of the turn total */ orch_tokens?: number };
// [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23) — + tc: the Turn Context adherence summary of the window (null = not measured)
export type OpsInput = { day: string; turns: TurnFact[]; jobs: JobFact[]; orch: UsageByKind | null; tc?: import("../agent/turn-context/adherence-load.js").AdherenceSummary | null };

const FINAL = new Set(["completed_verified", "completed_partial", "failed", "cancelled"]);
const pct = (xs: number[], p: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
};
const rate = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 1000 : null);
const avg = (xs: number[]): number | null => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);
const countBy = (xs: string[]): Record<string, number> => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

export type OpsMetrics = ReturnType<typeof computeOpsMetrics>;

/** share of orchestration tokens: ledger side kinds + router/plan tokens counted inside the chat turns (meta.orch) over all ledger tokens */
function orchShareWithTurns(u: UsageByKind, turns: readonly TurnFact[]): number | null {
  const total = Object.values(u).reduce((s, k) => s + k.in + k.out, 0);
  if (total === 0) return null;
  const side = total - (u.work.in + u.work.out);
  const inTurns = turns.reduce((s, t) => s + (t.orch_tokens ?? 0), 0);
  return Math.round((Math.min(total, side + inTurns) / total) * 1000) / 1000;
}

/** pure: the facts of a day ⇒ every number of doc 30 §3 (admin copy) */
export function computeOpsMetrics(i: OpsInput) {
  const chatTurns = i.turns.filter((t) => t.source !== "schedule");
  const kinds = chatTurns.map((t) => t.request_kind).filter((k): k is string => !!k);
  const jobs = i.jobs;
  const done = jobs.filter((j) => FINAL.has(j.status));
  const verified = jobs.filter((j) => j.status === "completed_verified");
  const steps = jobs.flatMap((j) => j.steps.filter((s) => s.step_id !== "assemble"));
  const traces = jobs.flatMap((j) => j.steps.flatMap((s) => s.traces.filter((t): t is LinkTrace => t !== null)));
  const firstTraces = jobs.flatMap((j) => j.steps.map((s) => s.traces[0]).filter((t): t is LinkTrace => !!t && t.role !== "assemble"));
  const reviewed = jobs.map((j) => j.steps.reduce((n, s) => n + s.traces.filter((t) => t?.review).length, 0));
  const verdicts = traces.map((t) => t.review?.verdict).filter((v): v is NonNullable<typeof v> => !!v);
  const waves = new Set(traces.map((t) => t.wave?.id && `${t.wave.id}`).filter(Boolean));
  const minutes = done.filter((j) => j.finished_at).map((j) => Math.max(0, (Date.parse(j.finished_at!) - Date.parse(j.created_at) - j.waited_ms) / 60_000));
  const tok = jobs.map((j) => j.tokens).filter((t): t is NonNullable<typeof t> => !!t);
  const asked = jobs.filter((j) => j.steps.some((s) => s.asked));
  const fb = jobs.flatMap((j) => j.feedback ?? []);
  return {
    turns_total: chatTurns.length,
    turns_fallback_error: chatTurns.filter((t) => t.reply_kind === "fallback_error").length,
    prompts: chatTurns.filter((t) => t.reply_kind !== "silent").length,
    /** W2 (job-request@1): null until the turns carry `meta.request.kind` */
    prompts_by_kind: kinds.length ? countBy(kinds) : null,
    jobs_opened: jobs.length,
    jobs_by_source: countBy(jobs.map((j) => j.source)),
    jobs_outcome: countBy(jobs.map((j) => (FINAL.has(j.status) ? j.status : "running"))),
    jobs_no_rescue_rate: rate(verified.filter((j) => !j.steps.some((s) => s.asked)).length, done.length),
    steps_avg: avg(jobs.map((j) => j.steps.filter((s) => s.step_id !== "assemble").length)),
    steps_p95: pct(jobs.map((j) => j.steps.filter((s) => s.step_id !== "assemble").length), 95),
    handoffs: steps.filter((s) => s.depends && s.status === "completed_verified").length,
    gate_first_pass_rate: rate(firstTraces.filter((t) => t.gate.result === "pass").length, firstTraces.length),
    gate_fail_codes: countBy(traces.flatMap((t) => t.gate.codes)),
    context_c_avg: avg(traces.map((t) => t.level)),
    context_c_min: traces.length ? Math.min(...traces.map((t) => t.level)) : null,
    review_rounds_avg: avg(reviewed),
    review_verdicts: countBy(verdicts),
    review_unsure_rate: rate(verdicts.filter((v) => v === "unsure").length, verdicts.length),
    replans: verdicts.filter((v) => v === "replan").length,
    owner_asked_rate: rate(asked.length, jobs.length),
    owner_timeout_default_rate: rate(jobs.filter((j) => j.steps.some((s) => s.timeoutDefault)).length, asked.length),
    tokens_per_job_p50: pct(tok.map((t) => t.in + t.out), 50),
    tokens_per_job_p95: pct(tok.map((t) => t.in + t.out), 95),
    llm_calls_per_job_avg: avg(tok.map((t) => t.calls)),
    // router + plan live in the turn trace (meta.orch, part of the billed turn total); review / compact / assemble are their own ledger rows
    orchestration_token_share: i.orch ? orchShareWithTurns(i.orch, i.turns) : null,
    parallel_waves: waves.size,
    parallel_max_width: traces.reduce((m, t) => Math.max(m, t.wave?.width ?? 0), 0),
    /** PC-6: share of client-MCP links that returned a receipt — null until the runner marks which links are client-MCP (trace `receipt` + step binding) */
    mcp_steps_receipt_rate: null as number | null,
    duration_p50_min: pct(minutes, 50),
    duration_p95_min: pct(minutes, 95),
    /** feedback@1 (S127-B16): count, score = (up − down − fix) / count, lessons = downs / fixes kept */
    feedback_count: fb.length ? fb.length : null,
    feedback_score: fb.length ? Math.round(((fb.filter((f) => f.verdict === "up").length - fb.filter((f) => f.verdict !== "up").length) / fb.length) * 100) / 100 : null,
    lessons_day: fb.length ? fb.filter((f) => f.lesson).length : null,
    feedback_up: fb.filter((f) => f.verdict === "up").length,
    feedback_down: fb.filter((f) => f.verdict !== "up").length,
    /** S127-FB7 (R-FALLBACK-CONTINUITY): jobs that broke at a step, and how many of those the owner finished as a chat turn */
    jobs_broken: jobs.filter((j) => j.broken).length,
    jobs_continued: jobs.filter((j) => j.continued).length,
    continued_rate: rate(jobs.filter((j) => j.continued).length, jobs.filter((j) => j.broken).length),
    // [2026-10-24 09:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B11 (TC-13 đo, chủ 2026-10-24: "đo số ghi chú không ai đọc") — notes taken while jobs ran; unread_closed = notes on a FINISHED job that no step read (the owner's words that went nowhere — must stay 0)
    notes_total: jobs.reduce((n, j) => n + (j.notes?.total ?? 0), 0),
    notes_unread_closed: done.reduce((n, j) => n + (j.notes?.unread ?? 0), 0),
    notes_unread_rate: rate(done.reduce((n, j) => n + (j.notes?.unread ?? 0), 0), done.reduce((n, j) => n + (j.notes?.total ?? 0), 0)),
    // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23) — did the answers stick to the Turn Context they were given (8 code checks TCA-1…8)
    tc_turns: i.tc?.turns ?? 0,
    tc_adherence_rate: i.tc?.rate ?? null,
    tc_check_rates: i.tc ? Object.fromEntries(Object.entries(i.tc.by_check).map(([k, v]) => [k, rate(v.pass, v.pass + v.fail)])) : null,
    tc_ref_hallucination: i.tc?.ref_hallucination ?? 0,
    tc_asked_known: i.tc?.asked_known ?? 0,
    tc_truncated_rate: i.tc ? rate(i.tc.truncated, i.tc.turns) : null,
    tc_source_unavailable_rate: i.tc ? rate(i.tc.source_unavailable, i.tc.turns) : null,
    // [2026-10-24 07:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 T132-09 (doc 50 §DoD, "không khẳng định thắng nếu chưa đo") — input tokens per turn WITH a Turn Context vs the same window WITHOUT one
    tc_tokens_in_p50: i.tc?.tokens_in_p50 ?? null,
    tc_tokens_in_p95: i.tc?.tokens_in_p95 ?? null,
    tc_baseline_turns: i.tc?.baseline_turns ?? 0,
    tc_baseline_tokens_in_avg: i.tc?.baseline_tokens_in_avg ?? null,
    measured: { turns: i.turns.length > 0, jobs: jobs.length > 0, traces: traces.length > 0, request_kind: kinds.length > 0, feedback: fb.length > 0 },
  };
}

export type OpsJobLine = { job_id: string; tenant_id: number; account_id: string; at: string; goal: string; source: string; steps: string; status: string; minutes: number | null; tokens: number | null; reviews: number; asked: boolean; /** [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON: the role of each step (its first trace), in plan order — the job's team */ agents: string[] };

export type OpsDay = {
  contract: typeof OPS_DAY_CONTRACT;
  audience: "admin";
  date: string;
  scope: { tenant: number | null; account: string | null };
  metrics: OpsMetrics;
  jobs: OpsJobLine[];
};

export type OpsDayOwner = {
  contract: typeof OPS_DAY_CONTRACT;
  audience: "owner";
  date: string;
  scope: { tenant: number; account: string };
  counts: { prompts: number; jobs_opened: number; jobs_outcome: Record<string, number>; steps_avg: number | null; owner_asked: number; duration_p50_min: number | null; feedback_up: number | null; feedback_down: number | null };
  measured: OpsMetrics["measured"];
  jobs: { job_id: string; goal: string; status: string; steps: string; minutes: number | null }[];
  /**
   * [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (doc 35 C-BM2) — tuỳ chọn, CỘNG THÊM: số liệu ngày theo Guru của số này (guru_day_counters, guru_id gắn lúc ghi).
   * ≤ 20 mục, mọi số nguyên ≥ 0, guru_id 0 = lượt không gắn Guru. Vắng khi ngày không có số nào (Hub / site cũ bỏ qua được).
   */
  gurus?: import("./guru-feedback.js").OpsGuru[];
};

const clipGoal = (s: string): string => {
  const t = s.replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
};

export function jobLines(jobs: readonly JobFact[]): OpsJobLine[] {
  return jobs.map((j) => {
    const own = j.steps.filter((s) => s.step_id !== "assemble");
    return {
      job_id: j.job_id,
      tenant_id: j.tenant_id,
      account_id: j.account_id,
      at: j.created_at,
      goal: clipGoal(j.goal),
      source: j.source,
      steps: `${own.filter((s) => s.status === "completed_verified").length}/${own.length}`,
      status: j.status,
      minutes: j.finished_at ? Math.round(((Date.parse(j.finished_at) - Date.parse(j.created_at) - j.waited_ms) / 60_000) * 10) / 10 : null,
      tokens: j.tokens ? j.tokens.in + j.tokens.out : null,
      reviews: j.steps.reduce((n, s) => n + s.traces.filter((t) => t?.review).length, 0),
      asked: j.steps.some((s) => s.asked),
      agents: own.map((s) => s.traces.find((t) => t?.role)?.role ?? "other"),
    };
  });
}

/** the owner copy: counts only (doc 52 §6.1). Throws if a money / token key slipped in — that copy leaves the cell. */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 (C-BM2) — + `gurus` (tuỳ chọn): khối theo Guru, chỉ gắn khi có ít nhất một mục
export function ownerCopy(d: OpsDay, tenantId: number, accountId: string, gurus?: readonly import("./guru-feedback.js").OpsGuru[]): OpsDayOwner {
  const m = d.metrics;
  const out: OpsDayOwner = {
    contract: OPS_DAY_CONTRACT,
    audience: "owner",
    date: d.date,
    scope: { tenant: tenantId, account: accountId },
    counts: { prompts: m.prompts, jobs_opened: m.jobs_opened, jobs_outcome: m.jobs_outcome, steps_avg: m.steps_avg, owner_asked: d.jobs.filter((j) => j.asked).length, duration_p50_min: m.duration_p50_min, feedback_up: m.measured.feedback ? m.feedback_up : null, feedback_down: m.measured.feedback ? m.feedback_down : null },
    measured: m.measured,
    jobs: d.jobs.slice(0, 20).map((j) => ({ job_id: j.job_id, goal: j.goal, status: j.status, steps: j.steps, minutes: j.minutes })),
  };
  if (gurus?.length) out.gurus = gurus.slice(0, 20).map((g) => ({ guru_id: g.guru_id, replies: g.replies, customers: g.customers, praise: g.praise, complaints: g.complaints, tool_ok: g.tool_ok, tool_err: g.tool_err }));
  assertOwnerSafe(out);
  return out;
}

const MONEY_OR_TOKEN = /^(?:token|tokens|cost|price|billed|revenue|usd|vnd|spend|level|levels)(?:_|$)/i;
/** no key of the owner copy (at any depth) may speak of money, tokens or the cell's maturity */
export function assertOwnerSafe(v: unknown, path = ""): void {
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (MONEY_OR_TOKEN.test(k)) throw new Error(`ops-day owner copy has a forbidden key: ${path}${k}`);
    assertOwnerSafe(x, `${path}${k}.`);
  }
}

export const opsDayHash = (o: OpsDayOwner): string => createHash("sha256").update(JSON.stringify({ ...o })).digest("hex");

// ── loaders (DB) ────────────────────────────────────────────────────────────────────────────────────────────────────────

type JobRowDb = { job_id: string; tenant_id: number; contract_json: string; status: string; created_at: string; finished_at: string | null };
type StepRowDb = { job_id: string; step_id: string; status: string; output_json: string | null };

// [2026-10-24 09:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B11 (TC-13 đo, chủ 2026-10-24: "đo số ghi chú không ai đọc") — THUẦN: notes of a job contract — total and unread (no step took them); unreadable ⇒ zero
export function notesOf(raw: string): { total: number; unread: number } {
  try {
    const list = (JSON.parse(raw) as { inputs?: { notes?: unknown } }).inputs?.notes;
    const notes = Array.isArray(list) ? list.filter((n): n is { text: string; step?: unknown } => !!n && typeof (n as { text?: unknown }).text === "string") : [];
    return { total: notes.length, unread: notes.filter((n) => typeof n.step !== "string" || !n.step).length };
  } catch {
    return { total: 0, unread: 0 };
  }
}

function factOfContract(raw: string): { account_id: string; goal: string; source: JobFact["source"]; deps: Record<string, boolean> } {
  try {
    const c = JSON.parse(raw) as { origin?: { account_id?: unknown; surface?: unknown }; inputs?: { plan?: { goal?: unknown; steps?: { id?: unknown; depends_on?: unknown }[] }; skill?: unknown } };
    const steps = Array.isArray(c.inputs?.plan?.steps) ? c.inputs!.plan!.steps! : [];
    return {
      account_id: String(c.origin?.account_id ?? ""),
      goal: typeof c.inputs?.plan?.goal === "string" ? c.inputs.plan.goal : "",
      source: c.origin?.surface === "schedule" ? "schedule" : c.inputs?.skill ? "skill" : "intent",
      deps: Object.fromEntries(steps.map((s) => [String(s.id ?? ""), Array.isArray(s.depends_on) && s.depends_on.length > 0])),
    };
  } catch {
    return { account_id: "", goal: "", source: "intent", deps: {} };
  }
}

function gateOf(raw: string | null): { asked: boolean; timeoutDefault: boolean; waited: number } {
  if (!raw) return { asked: false, timeoutDefault: false, waited: 0 };
  try {
    const g = (JSON.parse(raw) as { gate?: { asked_at?: string; resolved?: { by?: string; at?: string } | null } }).gate;
    if (!g?.asked_at) return { asked: false, timeoutDefault: false, waited: 0 };
    const end = g.resolved?.at ? Date.parse(g.resolved.at) : Date.now();
    return { asked: true, timeoutDefault: g.resolved?.by === "timeout", waited: Math.max(0, end - Date.parse(g.asked_at)) };
  } catch {
    return { asked: false, timeoutDefault: false, waited: 0 };
  }
}

/** the planned jobs (plan@1 ⇒ skill_id `plan:*`) created in [from, to) of a scope, with their steps, traces and tokens */
export async function loadJobFacts(scope: OpsScope, from: string, to: string): Promise<JobFact[]> {
  const db = getDb();
  const where = ["skill_id LIKE 'plan:%'", "created_at >= ?", "created_at < ?"];
  const args: SqlParam[] = [from, to];
  if (scope !== "all") {
    where.push("tenant_id = ?");
    args.push(scope.tenantId);
  }
  const rows = await db.all<JobRowDb>(`SELECT job_id, tenant_id, contract_json, status, created_at, finished_at FROM assistant_jobs WHERE ${where.join(" AND ")} ORDER BY created_at LIMIT 500`, args);
  const out: JobFact[] = [];
  for (const r of rows) {
    const f = factOfContract(r.contract_json);
    if (scope !== "all" && scope.accountId && f.account_id !== scope.accountId) continue;
    const srows = await db.all<StepRowDb>("SELECT job_id, step_id, status, output_json FROM assistant_job_steps WHERE job_id = ? ORDER BY position", [r.job_id]);
    const atts = await attemptTraces(r.job_id);
    let waited = 0;
    let feedback: JobFact["feedback"] = [];
    let broken = false;
    let continued = false;
    const steps: StepFact[] = srows.map((s) => {
      const cont = stepCheckpointOf(s)?.continuation; // S127-FB7
      if (cont) {
        broken = true;
        if (cont.resolved?.n === 1 && s.status === "completed_verified") continued = true;
      }
      if (s.step_id === "assemble" && s.output_json) {
        try {
          const items = (JSON.parse(s.output_json) as { output?: { data?: { feedback?: { items?: { verdict?: string; lesson?: string | null }[] } } } }).output?.data?.feedback?.items ?? [];
          feedback = items.filter((x) => x.verdict === "up" || x.verdict === "down" || x.verdict === "fix").map((x) => ({ verdict: x.verdict as "up" | "down" | "fix", lesson: x.lesson ?? null }));
        } catch {
          /* unreadable checkpoint: no feedback */
        }
      }
      const g = gateOf(s.output_json);
      waited += g.waited;
      return { step_id: s.step_id, status: s.status, depends: f.deps[s.step_id] === true, traces: atts.filter((a) => a.step_id === s.step_id).map((a) => a.trace), asked: g.asked, timeoutDefault: g.timeoutDefault };
    });
    const turnIds = atts.map((a) => a.turn_id).filter((t): t is number => t !== null);
    const tokens = turnIds.length ? await usageOfTurns(Number(r.tenant_id), turnIds) : null;
    out.push({ job_id: r.job_id, tenant_id: Number(r.tenant_id), account_id: f.account_id, created_at: r.created_at, finished_at: r.finished_at, status: r.status, goal: f.goal, source: f.source, steps, waited_ms: waited, tokens, feedback, broken, continued, notes: notesOf(r.contract_json) });
  }
  return out;
}

/** the turns of a scope in [from, to): source + reply kind (+ request kind from W2) — no content */
export async function loadTurnFacts(scope: OpsScope, from: string, to: string): Promise<TurnFact[]> {
  const where = ["created_at >= ?", "created_at < ?"];
  const args: SqlParam[] = [from, to];
  if (scope !== "all") {
    where.push("tenant_id = ?");
    args.push(scope.tenantId);
    if (scope.accountId) {
      where.push("account_id = ?");
      args.push(scope.accountId);
    }
  }
  const rows = await getDb().all<{ source: string; meta: string | null }>(`SELECT source, meta FROM agent_turns WHERE ${where.join(" AND ")} LIMIT 20000`, args);
  return rows.map((r) => {
    let reply: string | null = null;
    let kind: string | null = null;
    let orch = 0;
    try {
      const m = r.meta ? (JSON.parse(r.meta) as { reply_kind?: unknown; request?: { kind?: unknown }; orch?: Record<string, { in?: unknown; out?: unknown }> }) : {};
      reply = typeof m.reply_kind === "string" ? m.reply_kind : null;
      kind = typeof m.request?.kind === "string" ? m.request.kind : null;
      orch = Object.values(m.orch ?? {}).reduce((s, b) => s + (Number(b?.in) || 0) + (Number(b?.out) || 0), 0);
    } catch {
      /* unreadable meta ⇒ counted as a plain turn */
    }
    return { source: r.source, reply_kind: reply, request_kind: kind, ...(orch ? { orch_tokens: orch } : {}) };
  });
}

/** the admin copy of one day (bot time zone) of a scope */
export async function buildOpsDay(scope: OpsScope, day: string, tz: string): Promise<OpsDay> {
  const { from, to } = dayBoundsUtc(day, tz);
  const [turns, jobs, orch, tc] = await Promise.all([
    loadTurnFacts(scope, from, to),
    loadJobFacts(scope, from, to),
    scope === "all" ? usageByKind(null, from, to) : scope.accountId ? Promise.resolve(null) : usageByKind(scope.tenantId, from, to),
    tcSummaryOf(scope, from, to), // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23)
  ]);
  return {
    contract: OPS_DAY_CONTRACT,
    audience: "admin",
    date: day,
    scope: { tenant: scope === "all" ? null : scope.tenantId, account: scope === "all" ? null : (scope.accountId ?? null) },
    metrics: computeOpsMetrics({ day, turns, jobs, orch, tc }),
    jobs: jobLines(jobs),
  };
}

// ── PHASE-0.127 S127-B5 — a window of days (7 / 30) for the maturity levels ───────────────────────────────────────────
// [2026-10-21 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B5

/** the metrics of [fromDay, toDay] (inclusive, bot days) of a scope, and how many of those days had any measured job / trace */
export async function buildOpsRange(scope: OpsScope, fromDay: string, toDay: string, tz: string): Promise<{ metrics: OpsMetrics; days_measured: number }> {
  const from = dayBoundsUtc(fromDay, tz).from;
  const to = dayBoundsUtc(toDay, tz).to;
  const [turns, jobs, orch] = await Promise.all([loadTurnFacts(scope, from, to), loadJobFacts(scope, from, to), scope === "all" ? usageByKind(null, from, to) : scope.accountId ? Promise.resolve(null) : usageByKind(scope.tenantId, from, to)]);
  const days = new Set(jobs.filter((j) => j.steps.some((s) => s.traces.some(Boolean))).map((j) => j.created_at.slice(0, 10)));
  const tc = await tcSummaryOf(scope, from, to); // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23)
  return { metrics: computeOpsMetrics({ day: `${fromDay}..${toDay}`, turns, jobs, orch, tc }), days_measured: days.size };
}

/** metrics of a window ⇒ the inputs of levelsOf (ops-level.ts). Feedback / plan quality / receipts stay null until their wave lands. */
export function windowOf(m: OpsMetrics, daysMeasured: number): import("./ops-level.js").AgenticWindow {
  const outcome = m.jobs_outcome;
  const finished = (outcome.completed_verified ?? 0) + (outcome.completed_partial ?? 0) + (outcome.failed ?? 0) + (outcome.cancelled ?? 0);
  return {
    days_measured: daysMeasured,
    stable_days: 0, // needs the daily history of levels (brain:scoreboard --day writes it); unknown at runtime
    jobs_real: finished,
    jobs_no_rescue_rate: m.jobs_no_rescue_rate,
    duration_p95_min: m.duration_p95_min,
    plan_first_valid_rate: null,
    replans: m.replans,
    replan_rate: m.jobs_opened > 0 ? m.replans / m.jobs_opened : null,
    mcp_steps_receipt_rate: m.mcp_steps_receipt_rate,
    tool_error_rate: null,
    context_c_min: m.context_c_min,
    journal_rows_per_job: null,
    feedback_count: m.feedback_count ?? 0,
    feedback_score: m.feedback_score,
    lessons_to_draft: 0, // a lesson becomes a skill DRAFT on the client (S127-C4) — not counted until that road exists
    review_unsure_rate: m.review_unsure_rate,
    tc_turns: m.tc_turns, // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23)
    tc_adherence_rate: m.tc_adherence_rate,
    tc_ref_hallucination: m.tc_ref_hallucination,
  };
}

// [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23) — the adherence summary of a scope + window (scored on read from agent_turns / agent_steps / messages; null when nothing could be read)
async function tcSummaryOf(scope: OpsScope, from: string, to: string): Promise<import("../agent/turn-context/adherence-load.js").AdherenceSummary | null> {
  try {
    const { scoreTurnsInRange } = await import("../agent/turn-context/adherence-load.js");
    const r = await scoreTurnsInRange(scope === "all" ? {} : { tenantId: scope.tenantId, accountId: scope.accountId ?? null }, from, to);
    return r.summary.turns > 0 ? r.summary : null;
  } catch {
    return null;
  }
}
