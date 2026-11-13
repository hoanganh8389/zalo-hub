/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U1/U2/U3 — client của `/api/ops/*` (khớp tay với src/server/routes/ops-routes.ts + src/ops/ops-day.ts).
import { request } from "./dashboard-api-client";

export type OpsMetrics = {
  turns_total: number;
  turns_fallback_error: number;
  prompts: number;
  prompts_by_kind: Record<string, number> | null;
  jobs_opened: number;
  jobs_by_source: Record<string, number>;
  jobs_outcome: Record<string, number>;
  jobs_no_rescue_rate: number | null;
  steps_avg: number | null;
  steps_p95: number | null;
  handoffs: number;
  gate_first_pass_rate: number | null;
  gate_fail_codes: Record<string, number>;
  context_c_avg: number | null;
  context_c_min: number | null;
  review_rounds_avg: number | null;
  review_verdicts: Record<string, number>;
  review_unsure_rate: number | null;
  replans: number;
  owner_asked_rate: number | null;
  owner_timeout_default_rate: number | null;
  tokens_per_job_p50: number | null;
  tokens_per_job_p95: number | null;
  llm_calls_per_job_avg: number | null;
  orchestration_token_share: number | null;
  parallel_waves: number;
  parallel_max_width: number;
  mcp_steps_receipt_rate: number | null;
  duration_p50_min: number | null;
  duration_p95_min: number | null;
  feedback_count: number | null;
  feedback_score: number | null;
  lessons_day: number | null;
  measured: { turns: boolean; jobs: boolean; traces: boolean; request_kind: boolean; feedback: boolean };
};
export type OpsJobLine = { job_id: string; tenant_id: number; account_id: string; at: string; goal: string; source: string; steps: string; status: string; minutes: number | null; tokens: number | null; reviews: number; asked: boolean; /** R-AGENT-ICON (2026-10-23): step roles in plan order */ agents?: string[] };
export type OpsDay = { contract: string; audience: "admin"; date: string; scope: { tenant: number | null; account: string | null }; metrics: OpsMetrics; jobs: OpsJobLine[] };
export type OpsJobs = { date: string; total: number; page: number; jobs: OpsJobLine[]; turns_by_number: { tenant_id: number; account_id: string; turns: number }[]; metrics: OpsMetrics };
export type OpsRequestLine = { turn_id: number; tenant_id: number; account_id: string; domain: string; at: string; source: string; kind: string | null; decision: string | null; role: string | null; reply_kind: string | null; skill: string | null; skill_reason: string | null; text_chars: number | null; tokens: number; model: string };
export type OpsRequests = { date: string; total: number; page: number; by_kind: Record<string, number>; requests: OpsRequestLine[] };
export type OpsClients = { clients: { tenant_id: number; domain: string }[] };
export type LinkTrace = {
  role: string;
  level: number;
  min_level: number;
  tags: string[];
  input_chars: number;
  model: string;
  usage: { in: number; out: number; tool_calls: number };
  ms: number;
  gate: { result: "pass" | "fail" | "skip"; codes: string[]; fix_sent: boolean; /** [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] S128-U2 — Gate Engine G1–G5 (W1) */ layers?: { g: "G1" | "G2" | "G3" | "G4" | "G5"; r: "pass" | "warn" | "fail" | "refuse" | "wait" | "skip"; code?: string; field?: string }[]; verdict?: string };
  /** S128-U2 — Bridge (W2): what the next step received from this one */
  bridge?: { data: string | null; artifact: string | null; ready: string[]; mapped: string[]; checkpoint: string };
  review: { round: number; verdict: string; failed: string[]; usage: { in: number; out: number }; model: string; ms: number } | null;
  tools: { name: string; ok: boolean }[];
  wave: { id: string; width: number } | null;
  receipt: string | null;
};
export type OpsJobStep = {
  step_id: string;
  status: string;
  attempts: number;
  error_code: string;
  summary: string | null;
  artifact: { kind: string; title: string; version: number | null } | null;
  reviews: { round: number; verdict: string; failed: string[] }[];
  gate: { question: string; options: { n: number; label: string }[]; default: number | null; asked_at: string; resolved: { n: number | null; by: string; at: string } | null } | null;
  trace: { attempt: number; status: string; error_code: string; started_at: string; finished_at: string | null; turn_id: number | null; trace: LinkTrace | null }[];
  /** S128-U5: stopped before any attempt (budget / deadline / context) */
  stopped_before_run?: boolean;
  stop?: StopExplain | null;
};
export type OpsJob = {
  job_id: string;
  tenant_id: number;
  account_id: string;
  status: string;
  failure_code: string;
  created_at: string;
  finished_at: string | null;
  request: unknown;
  intake: { text: string; requester: string; skill: { name: string; version: number } | null };
  plan: { goal: string; assemble: string; steps: { id: string; do: string; depends_on: string[]; rubric: { id: string; ask: string }[]; /** PHASE-0.130 W4 */ mode?: "direct" | "workflow" | "agent"; tool?: string | null; why?: string | null }[]; asks: { q: string; suggest: string; answer: string | null }[]; plan_ref: unknown };
  steps: OpsJobStep[];
  /** [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] S128-U2 — final-output@1 of the job (XML masked, ≤ 4000) */
  final_output?: { schema_id: string; at: string | null; xml: string } | null;
  /** [2026-10-23 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — budget, retry links, the stop explained (src/ops/ops-fix-links.ts) */
  budget?: { limit: number | null; spent: number; by_step: Record<string, number> };
  retry_of?: string | null;
  /** [2026-10-23 10:40 PM Johnny Chu - Chu Hoàng Anh] S128-U5: the chat turn that gave the job (trace page) */
  origin_turn_id?: number | null;
  retries?: { job_id: string; status: string; created_at: string }[];
  stop?: StopExplain | null;
};
export type StopExplain = { code: string; title: string; why: string; links: { label: string; href: string }[]; retry: boolean };
export type OpsCall = { n: number; attempt: number; tools: string[]; tokens_in: number; tokens_out: number; result_chars: number; finish: string };
export type OpsRetry = { ok: true; job_id: string; kept: string[]; rerun: string[] };
export type Capability = "autonomy" | "planning" | "tools" | "memory" | "feedback";
export type OpsScoreboard = { contract: string; window: { from: string; to: string; days_measured: number }; capabilities: Capability[]; levels: Record<Capability, number>; published_level: number; static: Record<string, boolean | number>; metrics: OpsMetrics };

// [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U5 — ⑤ Phản hồi & học (GET /api/ops/feedback)
export type OpsFeedbackLine = { at: string; job_id: string; tenant_id: number; account_id: string; goal: string; job_status: string; verdict: "up" | "down" | "fix"; source: "zalo_reply" | "map" | "web"; text: string; lesson: string | null };
export type OpsFeedback = { from: string; days: number; total: number; counts: { up: number; down: number; fix: number; lessons: number }; score: number | null; items: OpsFeedbackLine[] };

const q = (o: Record<string, string | number | undefined>): string => {
  const s = Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
  return s ? `?${s}` : "";
};

// [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U4 — agent-config@1 (GET / PUT /api/agent-config, src/config/agent-config.ts)
export type AgentConfigView = {
  contract: string;
  tenant_id: number;
  account_id: string | null;
  purposes: Record<string, { model: string; origin: string; locked: string | null }>;
  tools: { off: string[] };
  memory: { history: number; compact_after_messages: number; session_idle_hours: number };
  limits: { deadline_s: number; parallel: number; owner_wait_min: number; review_rounds: number; plan_max_steps: number; staff_quest: boolean };
  origin: Record<string, string>;
  locks: Record<string, string>;
};
export type AgentConfigAll = { cell: AgentConfigView; numbers: AgentConfigView[] };

// [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U1 — registry-view@1 (GET /api/ops/registry, src/ops/ops-registry.ts)
// [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 — worker-view@1 (GET /api/ops/workers)
// [2026-10-23 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-4 — + called_when / dispatch (R-DISPATCH D-8) · row state / mode hint / built-in skills (AC-18/19)
export type WorkerViewRow = { id: string; goal: string; benefit: string[]; output_schemas: string[]; tools_from: string; bounds: string[]; gates: string[]; steps: number; verified: number; called_when?: string };
export type DispatchSummary = { direct: number; workflow: number; agent: number; escalated: number; why: Record<string, number> };
export type WorkerView = { contract: string; from: string; tenant_id: number | null; rows: WorkerViewRow[]; dispatch?: DispatchSummary };
export type WorkKind = "executor" | "subagent" | "hermes" | "workflow" | "gate" | "evaluation";
export type RowState = "available" | "disabled" | "not_connected" | "no_permission" | "degraded";
export type RegistryRow = {
  id: string; label: string; source: "builtin" | "mcp" | "skill" | "cell_code" | "builtin_skill"; group: string | null; risk: string | null; work_kind: WorkKind; schema_id: string | null; side_effect: string | null; evidence: string[]; in_quest: boolean; why_not: "mcp_only" | "excluded" | "not_a_tool" | null; status: string | null;
  state?: RowState; reason?: string | null; fix?: string | null; intents?: number; mode_hint?: "direct" | "workflow" | "agent"; scenario?: string; stage?: string; steps?: { n: number; executor: string; tool: string; role: string }[];
};
export type TryIntentHit = { tool: string; label: string; score: number; executor: string | null; risk: string | null; road: "direct" | "agent" | "approval"; state: RowState; reason: string | null; fix: string | null; /** try-intent@1.1 */ siblings?: string[] };
export type TryIntentStep = { n: number; group: string; tool: string; label: string; executor: string | null; road: "direct" | "agent" | "approval"; state: RowState };
// [2026-10-24 01:54 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 — try-intent@1.2: recipes (built-in + the number's own skills) + the dry run (src/ops/try-simulate.ts)
export type TryRecipe = { name: string; label: string; source: "builtin" | "tenant"; scenario: string | null; stage: string | null; match: number; why: string[] };
export type SimStep = { n: number; label: string; executor: string; tool: string; road: "direct" | "agent" | "approval" | "compose"; worker: string; tools: string[]; gates: string[]; acceptance: string[]; review: boolean; model_calls: number; depends_on: number[]; state: RowState; reason: string | null; fix: string | null; trace: string[] };
export type Simulation = { contract: string; source: string; steps: SimStep[]; score: { steps: number; direct: number; agent: number; compose: number; approvals: number; blocked: number; model_calls: number; model_calls_all_agent: number; verdict: "ok" | "needs_connect" | "blocked" | "empty"; notes: string[] } };
export type TryIntent = { contract: string; text_chars: number; hits: TryIntentHit[]; ambiguous: boolean; ledger_entry: boolean; /** 1.1 */ kind?: "none" | "one" | "multi"; steps?: TryIntentStep[]; /** 1.2 */ recipes?: TryRecipe[]; sim?: Simulation | null; skills: { name: string; label: string; scenario: string; stage: string }[] };
export type RegistryView = { contract: string; tenant_id: number | null; account_id?: string | null; sources: { builtin: number; mcp: number; skill: number; mcp_cache: "listed" | "empty" | "no_tenant"; builtin_skill?: number }; counts: Record<WorkKind, number>; rows: RegistryRow[] };

export const opsApi = {
  day: (date?: string, tenant?: string) => request<OpsDay>(`/api/ops/day${q({ date, tenant })}`),
  jobs: (p: { date?: string; tenant?: string; account?: string; outcome?: string; page?: number }) => request<OpsJobs>(`/api/ops/jobs${q(p)}`),
  clients: () => request<OpsClients>("/api/ops/clients"),
  requests: (p: { date?: string; tenant?: string; account?: string; kind?: string; page?: number }) => request<OpsRequests>(`/api/ops/requests${q(p)}`),
  job: (id: string) => request<OpsJob>(`/api/ops/job/${encodeURIComponent(id)}`),
  jobCalls: (id: string, turn: number) => request<{ turn: number; calls: OpsCall[] }>(`/api/ops/job/${encodeURIComponent(id)}/calls${q({ turn })}`),
  cancelJob: (id: string) => request<{ ok: true; code: string }>(`/api/ops/job/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" }),
  retryJob: (id: string, b: { from_step?: string; budget?: number; notify: boolean }) => request<OpsRetry>(`/api/ops/job/${encodeURIComponent(id)}/retry`, { method: "POST", body: JSON.stringify(b) }),
  scoreboard: () => request<OpsScoreboard>("/api/ops/scoreboard"),
  feedback: (p: { days?: number; tenant?: string; account?: string }) => request<OpsFeedback>(`/api/ops/feedback${q(p)}`),
  workers: (days?: number, tenant?: string) => request<WorkerView>(`/api/ops/workers${q({ days, tenant })}`),
  registry: (tenant?: string, account?: string) => request<RegistryView>(`/api/ops/registry${q({ tenant, account })}`),
  // [2026-10-24 12:21 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-2 — "Thử ý định" (src/ops/try-intent.ts)
  forkBuiltinSkill: (name: string, account: string, order: number[]) => request<{ ok: boolean; name?: string; steps?: number; code?: string; detail?: string }>(`/api/ops/builtin-skills/${encodeURIComponent(name)}/fork`, { method: "POST", body: JSON.stringify({ account, order }) }),
  tryIntent: (text: string, account?: string) => request<TryIntent>("/api/ops/try-intent", { method: "POST", body: JSON.stringify({ text, ...(account ? { account } : {}) }) }),
  calls: (p: Record<string, string | number | undefined>) => request<CallsList>(`/api/calls${q(p)}`),
  callDetail: (turnId: number) => request<CallDetail>(`/api/calls/${encodeURIComponent(String(turnId))}`),
  agentConfig: (account?: string) => request<AgentConfigAll>(`/api/agent-config${q({ account })}`),
  saveAgentConfig: (b: { layer: "cell" | "identity"; key: string; value: number | null; account?: string }) => request<{ ok: true }>("/api/agent-config", { method: "PUT", body: JSON.stringify(b) }),
};

// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — "Lượt & công cụ" (GET /api/calls, /api/calls/:turnId; src/server/routes/calls-routes.ts)
export type CallRow = {
  turn_id: number;
  at: string;
  account_id: string;
  thread: string;
  ask: string;
  kind: string | null;
  flow: string | null;
  expect_domain: string | null;
  expect_tools: string[];
  called: { tool: string; ok: boolean }[];
  dropped_expected: string[];
  files: number;
  asked: boolean;
  score: number | null;
  why: string[];
  followup: string | null;
};
export type CallsSummary = { total: number; scored: number; ok: number; review: number; bad: number; pct_ok: number | null; top_why: { why: string; n: number }[] };
export type CallsList = { items: CallRow[]; next_before: number | null; summary: CallsSummary; days: number };
export type CallDetail = {
  item: CallRow;
  frame: { tool_drops?: { gate: string; n: number; keys: string[] }[] | null; door?: unknown; open_ask?: unknown; decision?: string | null };
  steps: { n: number; calls: number; errors: number; finish?: string | null }[];
};

export const CAP_LABEL: Record<Capability, string> = { autonomy: "Tự chủ", planning: "Lập kế hoạch", tools: "Dùng công cụ", memory: "Bộ nhớ", feedback: "Phản hồi & tự sửa" };
export const OUTCOME_LABEL: Record<string, string> = { completed_verified: "Xong, đã kiểm", completed_partial: "Xong một phần", failed: "Chưa làm được", cancelled: "Đã huỷ", running: "Đang chạy", queued: "Chờ chạy", waiting_approval: "Chờ chủ", blocked_permission: "Chặn quyền", retryable_failed: "Chờ thử lại" };
export const pct = (v: number | null): string => (v === null ? "—" : `${Math.round(v * 100)}%`);
export const num = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : v.toLocaleString("vi-VN"));
