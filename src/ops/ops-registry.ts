/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14 (D128-3, mockup ①) — new file.
//
// registry-view@1 — ONE table of who can do work for a tenant, from three sources: the cell's builtin executors (contracts/executors/*.json,
// executor-registry@1), the site MCP tools the tenant's owner last listed (cache only — the dashboard never calls the site), the client skills that
// carry a `delegation` block (skill_plans). Plus the two code layers every background step passes: the Gate Engine (G1–G5) and the reviewer.
// Column "loại việc" (work kind) is DERIVED by code from fields the planner already uses (group · id · product), overridable by `work_kind`
// in the executor JSON — it is what decides the road: executor ⇒ a normal turn · subagent ⇒ one checked link · hermes ⇒ a planned background job ·
// workflow ⇒ a skill with delegation · gate ⇒ code · evaluation ⇒ the reviewer model. "Vào việc nền?" = in questCatalog, else why not.
import { z } from "zod";
import { getDb } from "../db/index.js";
import { listAccountsOfTenant } from "../config/account-store.js";
import { peekSiteTools } from "../brain-core/mcp/site-tools.js";
import { loadExecutorRegistry, type Executor } from "../executors/executor-registry.js";
import { acceptanceOf, questCatalog } from "../jobs/quest-catalog.js";
import { roleOf } from "../jobs/quest-chain.js";
import { OUTPUT_SCHEMAS, schemaIdOfRole } from "../jobs/gate/output-schemas.js";
// [2026-10-23 11:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-3 — row states + built-in skills
import { executorState, recipeState, ROW_STATES, type RowStateOf, type StateSources } from "./registry-state.js";
import { BUILTIN_SKILLS } from "../skills/builtin-skills.js";
import { getAgentForAccount } from "../config/agent-store.js";
import { bizcityListComposioConnections } from "../composio/composio-store.js";
import { composioEnabled } from "../composio/composio-client.js";

export const REGISTRY_VIEW_CONTRACT = "registry-view@1.0.0";
export const WORK_KINDS = ["executor", "subagent", "hermes", "workflow", "gate", "evaluation"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];
export const WORK_KIND_LABEL: Record<WorkKind, string> = {
  executor: "Executor trực tiếp",
  subagent: "Subagent chuyên biệt",
  hermes: "Hermes + subagent",
  workflow: "Workflow Runner (skill)",
  gate: "Gate Engine",
  evaluation: "Evaluation Agent",
};

/** ids of executors that turn content into a structured record (no product of their own) — the extractor kind of link */
const EXTRACT_RE = /(^|\.)(ocr|extract|normalize|transcribe)(\.|$)|^document\.(text|file)\.read$|^media\.image\.read$/;
/** ids that MAKE something from earlier results (a file, an image, a draft contract) */
const MAKE_RE = /\.(create|compose)$/;

/** pure: the work kind of one builtin executor — the override in its JSON wins, else group · id · product decide */
export function workKindOf(e: Pick<Executor, "id" | "group"> & { work_kind?: "executor" | "subagent" | "hermes" }): WorkKind {
  if (e.work_kind) return e.work_kind;
  if (e.group === "research") return "hermes";
  if (EXTRACT_RE.test(e.id)) return "subagent";
  if (MAKE_RE.test(e.id) && (e.group === "document" || e.group === "contract" || e.group === "media")) return "hermes";
  return "executor";
}

const rowSchema = z
  .object({
    id: z.string().min(1).max(120),
    label: z.string().max(160),
    source: z.enum(["builtin", "mcp", "skill", "cell_code", "builtin_skill"]),
    group: z.string().max(40).nullable(),
    risk: z.enum(["R0", "R1", "R2", "R3"]).nullable(),
    work_kind: z.enum(WORK_KINDS),
    schema_id: z.string().max(60).nullable(),
    side_effect: z.string().max(40).nullable(),
    evidence: z.array(z.string().max(40)).max(6),
    in_quest: z.boolean(),
    /** why it is NOT offered to the background-job planner: mcp_only (no cell tool) · excluded (never in a job: calendar / settings / own background) · not_a_tool */
    why_not: z.enum(["mcp_only", "excluded", "not_a_tool"]).nullable(),
    status: z.string().max(40).nullable(),
    // [2026-10-23 11:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-3 (AC-18/19) — OPTIONAL (only when the caller asks `states` / `builtinSkills`; the site's read stays 1.0.0 byte-equal):
    // state of the row for one account + why + where to fix it · intents declared (examples + keywords) · mode hint (⚡ direct / ⛓ workflow / 🤖 agent) · scenario / stage of a built-in skill
    state: z.enum(ROW_STATES).optional(),
    reason: z.string().max(80).nullable().optional(),
    fix: z.string().max(80).nullable().optional(),
    intents: z.number().int().min(0).optional(),
    mode_hint: z.enum(["direct", "workflow", "agent"]).optional(),
    scenario: z.string().max(40).optional(),
    stage: z.string().max(40).optional(),
    steps: z.array(z.object({ n: z.number().int(), executor: z.string().max(80), tool: z.string().max(80), role: z.string().max(40) }).strict()).max(8).optional(),
  })
  .strict();
export type RegistryRow = z.infer<typeof rowSchema>;
export const registryViewSchema = z
  .object({
    contract: z.literal(REGISTRY_VIEW_CONTRACT),
    tenant_id: z.number().int().min(0).nullable(),
    sources: z.object({ builtin: z.number().int().min(0), mcp: z.number().int().min(0), skill: z.number().int().min(0), mcp_cache: z.enum(["listed", "empty", "no_tenant"]), builtin_skill: z.number().int().min(0).optional() }).strict(),
    /** PHASE-0.130 W2-3: the account the `state` column is about (only with `states`) */
    account_id: z.string().max(64).nullable().optional(),
    counts: z.object(Object.fromEntries(WORK_KINDS.map((k) => [k, z.number().int().min(0)])) as Record<WorkKind, z.ZodNumber>).strict(),
    rows: z.array(rowSchema).max(700),
  })
  .strict();
export type RegistryView = z.infer<typeof registryViewSchema>;

/** the rules a view must keep (besides the schema): counts = rows; a row out of the job planner says why; ids unique per source */
export function registryViewProblems(v: RegistryView): string[] {
  const out: string[] = [];
  for (const k of WORK_KINDS) if (v.counts[k] !== v.rows.filter((r) => r.work_kind === k).length) out.push(`count_${k}_mismatch`);
  for (const r of v.rows) {
    if (!r.in_quest && r.why_not === null) out.push(`${r.id}:why_not_missing`);
    if (r.in_quest && r.why_not !== null) out.push(`${r.id}:why_not_on_quest_row`);
  }
  const seen = new Set<string>();
  for (const r of v.rows) {
    const k = `${r.source}:${r.id}`;
    if (seen.has(k)) out.push(`${k}:duplicate`);
    seen.add(k);
  }
  return out;
}

/** the two code layers every background step passes (fixed rows, not tools) */
const CODE_ROWS: RegistryRow[] = [
  { id: "gate.engine", label: "G1 schema · G2 quyền · G3 bằng chứng · G4 nghiệp vụ · G5 duyệt — mã, không model", source: "cell_code", group: null, risk: null, work_kind: "gate", schema_id: "gate-report@1", side_effect: null, evidence: [], in_quest: true, why_not: null, status: "coded" },
  { id: "review.rubric", label: "Người soát theo rubric cố định (review@1.1: pass · fix · replan · ask_owner · unsure)", source: "cell_code", group: null, risk: null, work_kind: "evaluation", schema_id: "review@1.1", side_effect: null, evidence: ["review_pass"], in_quest: true, why_not: null, status: "coded" },
];

/** pure: the builtin rows (executor registry + the job planner's catalog) */
export function builtinRows(executors: readonly Executor[]): RegistryRow[] {
  const catalog = questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
  const inCat = new Map(catalog.map((c) => [c.id, c] as const));
  return executors.map((e) => {
    const c = inCat.get(e.id);
    const product = c?.product;
    const schemaId = schemaIdOfRole(roleOf({ agent: { group: e.group ?? "other", executor: e.id } as never, product }));
    return {
      id: e.id,
      label: e.label.slice(0, 160),
      source: "builtin" as const,
      group: e.group ?? null,
      risk: e.risk,
      work_kind: workKindOf(e as Executor & { work_kind?: "executor" | "subagent" | "hermes" }),
      schema_id: schemaId,
      side_effect: e.side_effect,
      evidence: c ? acceptanceOf({ risk: e.risk, group: e.group ?? "other", product, review: !!product }).slice(0, 6) : [],
      in_quest: !!c,
      why_not: c ? null : e.cell_tools.length === 0 ? ("mcp_only" as const) : ("excluded" as const),
      status: e.status ?? null,
    };
  });
}

/** pure: the site MCP rows of one listing (tools the owner's number last saw) — a site tool is a direct executor, never in the job planner */
export function mcpRows(tools: readonly { name: string; title: string; readOnly: boolean; destructive: boolean; bizcity: { group?: string; deprecatedAliasOf: string | null } }[]): RegistryRow[] {
  return tools
    .filter((t) => !t.bizcity.deprecatedAliasOf)
    .map((t) => ({
      id: t.name.slice(0, 120),
      label: (t.title || t.name).slice(0, 160),
      source: "mcp" as const,
      group: t.bizcity.group ?? null,
      risk: t.readOnly ? ("R0" as const) : t.destructive ? ("R2" as const) : ("R1" as const),
      work_kind: "executor" as const,
      schema_id: null,
      side_effect: t.readOnly ? "read" : "write",
      evidence: ["tool_receipt"],
      in_quest: false,
      why_not: "mcp_only" as const,
      status: null,
    }));
}

/** pure: one row per client skill that carries a delegation block (twin-skill@1.1) */
export function skillRows(skills: readonly { name: string; version: number; status: string; pieces: number }[]): RegistryRow[] {
  return skills
    .filter((s) => s.pieces > 0)
    .map((s) => ({ id: `skill:${s.name}@v${s.version}`.slice(0, 120), label: `${s.pieces} mảnh uỷ quyền (delegation)`, source: "skill" as const, group: null, risk: null, work_kind: "workflow" as const, schema_id: null, side_effect: null, evidence: ["journal_row"], in_quest: s.status === "ready" || s.status === "rules_only", why_not: s.status === "ready" || s.status === "rules_only" ? null : ("excluded" as const), status: s.status }));
}

async function tenantSkills(tenantId: number): Promise<{ name: string; version: number; status: string; pieces: number }[]> {
  const rows = await getDb().all<{ name: string; version: number; status: string; plan_json: string | null }>("SELECT name, version, status, plan_json FROM skill_plans WHERE tenant_id = ? ORDER BY name LIMIT 200", [tenantId]).catch(() => []);
  return rows.map((r) => {
    let pieces = 0;
    try {
      const d = r.plan_json ? (JSON.parse(r.plan_json) as { delegation?: unknown[] }).delegation : undefined;
      pieces = Array.isArray(d) ? d.length : 0;
    } catch {
      pieces = 0;
    }
    return { name: r.name, version: Number(r.version) || 1, status: r.status, pieces };
  });
}

/** PHASE-0.130 W2-3: the real state sources of one account (disabled tools of the number + its agent, ACTIVE Composio toolkits, owner modes) */
export async function stateSourcesOf(tenantId: number, accountId: string | null): Promise<{ account_id: string | null; src: StateSources }> {
  const accounts = await listAccountsOfTenant(tenantId).catch(() => []);
  const acc = (accountId ? accounts.find((a) => a.id === accountId) : null) ?? accounts.find((a) => a.ownerAgent?.enabled) ?? accounts[0] ?? null;
  const agentOff = acc ? ((await getAgentForAccount(acc.agentId).catch(() => null))?.disabledTools ?? []) : [];
  const conns = await bizcityListComposioConnections(tenantId).catch(() => []);
  const modes = acc?.ownerAgent?.principal?.modes;
  return {
    account_id: acc?.id ?? null,
    src: { disabled: new Set([...(acc?.disabledTools ?? []), ...agentOff]), connected: new Set(conns.filter((c) => c.status === "ACTIVE").map((c) => c.toolkit)), composioOn: composioEnabled(), modes: modes ? new Set<string>(modes) : null },
  };
}

/** pure: the mode hint of an executor row (R-DISPATCH): R0 / R1 with a cell tool ⇒ ⚡ direct; research / extraction / making from results ⇒ 🤖 agent; the rest ⇒ direct */
export function modeHintOf(e: Pick<Executor, "risk" | "cell_tools" | "id" | "group">): "direct" | "agent" {
  const wk = workKindOf(e);
  return wk === "hermes" || wk === "subagent" ? "agent" : "direct";
}

/** pure: one row per built-in skill (doc 52), state = its worst step */
export function builtinSkillRows(stateOf?: (executorId: string) => RowStateOf | undefined): RegistryRow[] {
  return BUILTIN_SKILLS.map((s) => {
    // PHASE-0.130 W5: a compose step (the model writes, no tool) is always available
    const st = stateOf ? recipeState(s.steps, (id) => (id === "model.compose.text" ? { state: "available" as const, reason: null, fix: null } : stateOf(id))) : null;
    const agentStep = s.steps.some((x) => x.role !== "executor" && x.role !== "notifier" && x.role !== "ledger-writer");
    return {
      id: `builtin:${s.name}`,
      label: s.label.slice(0, 160),
      source: "builtin_skill" as const,
      group: s.domain,
      risk: s.risk as RegistryRow["risk"],
      work_kind: "workflow" as const,
      schema_id: null,
      side_effect: null,
      evidence: [],
      in_quest: s.in_quest,
      why_not: s.in_quest ? null : ("excluded" as const),
      status: "builtin",
      intents: s.triggers.length,
      mode_hint: agentStep ? ("agent" as const) : ("workflow" as const),
      scenario: s.scenario,
      stage: s.stage,
      steps: s.steps.map((x) => ({ n: x.n, executor: x.executor, tool: x.tool, role: x.role })),
      ...(st ? { state: st.state, reason: st.reason, fix: st.fix } : {}),
    };
  });
}

/** the registry view of one tenant (or of the cell only when tenantId is null): builtin + cached site tools + skills with delegation + code layers.
 *  PHASE-0.130 W2-3: `states` adds state / reason / fix / intents / mode hint per builtin row for one account; `builtinSkills` adds the 50 built-in skills.
 *  Without options the view is the 1.0.0 one (the site's "Cấu hình" tab reads it unchanged). */
export async function buildRegistryView(tenantId: number | null, opts: { states?: boolean; builtinSkills?: boolean; accountId?: string | null } = {}): Promise<RegistryView> {
  const executors = loadExecutorRegistry().executors;
  const rows: RegistryRow[] = [...builtinRows(executors)];
  let accountId: string | null = null;
  let stateOf: ((id: string) => RowStateOf | undefined) | undefined;
  if (opts.states && tenantId !== null && tenantId > 0) {
    const s = await stateSourcesOf(tenantId, opts.accountId ?? null);
    accountId = s.account_id;
    const byId = new Map(executors.map((e) => [e.id, e] as const));
    stateOf = (id) => { const e = byId.get(id); return e ? executorState(e, s.src) : undefined; };
    for (const r of rows) {
      const e = byId.get(r.id);
      if (!e) continue;
      const st = executorState(e, s.src);
      Object.assign(r, { state: st.state, reason: st.reason, fix: st.fix, intents: (e.intents?.examples.length ?? 0) + (e.intents?.keywords.length ?? 0), mode_hint: modeHintOf(e) });
    }
  }
  let mcpCache: RegistryView["sources"]["mcp_cache"] = "no_tenant";
  let mcp = 0;
  let skill = 0;
  if (tenantId !== null && tenantId > 0) {
    mcpCache = "empty";
    const seen = new Set<string>();
    for (const a of await listAccountsOfTenant(tenantId).catch(() => [])) {
      const hash = a.ownerAgent?.principal?.userHash ?? "";
      const hit = hash ? peekSiteTools(tenantId, a.id, hash) : null;
      if (!hit?.ok) continue;
      mcpCache = "listed";
      for (const r of mcpRows(hit.tools)) if (!seen.has(r.id)) (seen.add(r.id), rows.push(r), mcp++);
    }
    const sr = skillRows(await tenantSkills(tenantId));
    skill = sr.length;
    rows.push(...sr);
  }
  const bs = opts.builtinSkills ? builtinSkillRows(stateOf) : [];
  rows.push(...bs);
  rows.push(...CODE_ROWS.map((r) => ({ ...r })));
  const counts = Object.fromEntries(WORK_KINDS.map((k) => [k, rows.filter((r) => r.work_kind === k).length])) as Record<WorkKind, number>;
  const view: RegistryView = { contract: REGISTRY_VIEW_CONTRACT, tenant_id: tenantId, sources: { builtin: rows.filter((r) => r.source === "builtin").length, mcp, skill, mcp_cache: mcpCache, ...(opts.builtinSkills ? { builtin_skill: bs.length } : {}) }, counts, rows: rows.slice(0, 700) };
  if (opts.states) view.account_id = accountId;
  return view;
}

/** used by tests: the side effect the gate layer expects of a schema (read only from the gate's table) */
export const sideEffectOfSchema = (schemaId: string | null): string | null => (schemaId ? (OUTPUT_SCHEMAS[schemaId]?.sideEffect ?? null) : null);

// [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 (mockup ②) — worker-view: the eight worker roles (worker-registry@1, read only) + how many background
// steps each role took in a window (role derived from each job's contract steps, the same way the Map labels them), and how many ended verified.
export type WorkerViewRow = { id: string; goal: string; benefit: string[]; output_schemas: string[]; tools_from: string; bounds: string[]; gates: string[]; steps: number; verified: number; /** PHASE-0.130 W2-4 (R-DISPATCH D-8) */ called_when?: string };
// [2026-10-23 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-4 (R-DISPATCH D-8) — "khi nào tôi được gọi": which of the four questions answers "no" ⇒ this role
export const CALLED_WHEN: Readonly<Record<string, string>> = {
  executor: "Bốn câu đều \"có\" (đủ tham số · biết đúng một tool · được phép · kiểm được bằng mã) ⇒ ⚡ một lời gọi tool, không suy luận, không người soát",
  extractor: "Q4 \"chưa\": nguồn là chữ / ảnh / thư chưa có cấu trúc ⇒ rút thành bản ghi trước khi ghi",
  "ledger-writer": "Dòng sổ nằm giữa một việc nhiều bước (một câu chỉ là ghi sổ ⇒ ⚡ tool, không vai)",
  researcher: "Q1 \"chưa\": tham số phải TÌM ra (nguồn, số liệu) — chọn nguồn, đọc, trích",
  writer: "Q1 \"chưa\": nội dung phải SINH ra từ dữ liệu trong thẻ (báo cáo, văn bản, kịch bản)",
  publisher: "Bài / ảnh cần nháp nhiều phiên bản chờ chủ duyệt",
  notifier: "Gửi ra ngoài sau khi bước ghi đã đạt; người nhận do chủ chỉ",
  evaluator: "Chỉ chấm bước 🤖 và sản phẩm ghép cuối — không bao giờ chấm bước ⚡ / ⛓ (D-5)",
};
export type DispatchSummary = { direct: number; workflow: number; agent: number; escalated: number; why: Record<string, number> };
/** pure: the dispatch counts of a set of stored plan steps (mode absent = agent, as before PHASE-0.130) */
export function dispatchSummaryOf(steps: readonly { mode?: string; dispatch?: { why?: string | null; escalated_from?: string | null } }[]): DispatchSummary {
  const out: DispatchSummary = { direct: 0, workflow: 0, agent: 0, escalated: 0, why: {} };
  for (const s of steps) {
    const m = s.mode === "direct" || s.mode === "workflow" ? s.mode : "agent";
    out[m] += 1;
    if (s.dispatch?.escalated_from) out.escalated += 1;
    if (m === "agent" && s.dispatch?.why) out.why[s.dispatch.why] = (out.why[s.dispatch.why] ?? 0) + 1;
  }
  return out;
}
export async function buildWorkerView(fromIso: string, tenantId: number | null = null): Promise<{ contract: "worker-view@1.0.0"; from: string; tenant_id: number | null; rows: WorkerViewRow[]; /** PHASE-0.130 W2-4 */ dispatch?: DispatchSummary }> {
  const { WORKERS, workerOfRole } = await import("../jobs/worker-registry.js");
  const jobs = await getDb()
    .all<{ job_id: string; contract_json: string }>(`SELECT job_id, contract_json FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND created_at >= ?${tenantId === null ? "" : " AND tenant_id = ?"} ORDER BY created_at DESC LIMIT 500`, tenantId === null ? [fromIso] : [fromIso, tenantId])
    .catch(() => []);
  const steps = new Map<string, number>();
  const verified = new Map<string, number>();
  const planSteps: { mode?: string; dispatch?: { why?: string | null; escalated_from?: string | null } }[] = [];
  for (const j of jobs) {
    try {
      planSteps.push(...(((JSON.parse(j.contract_json) as { inputs?: { plan?: { steps?: typeof planSteps } } }).inputs?.plan?.steps) ?? []));
    } catch {
      /* an unreadable contract counts nothing */
    }
    let cs: { step_id: string; group: string; executor: string | null; product_kind: string | null }[] = [];
    try {
      cs = ((JSON.parse(j.contract_json) as { steps?: typeof cs }).steps ?? []).filter((s) => s.step_id !== "assemble");
    } catch {
      cs = [];
    }
    const done = new Set((await getDb().all<{ step_id: string }>("SELECT step_id FROM assistant_job_steps WHERE job_id = ? AND status = 'completed_verified'", [j.job_id]).catch(() => [])).map((r) => r.step_id));
    for (const s of cs) {
      const w = workerOfRole(roleOf({ agent: { group: s.group, executor: s.executor } as never, product: s.product_kind ? ({ kind: s.product_kind } as never) : undefined }));
      steps.set(w, (steps.get(w) ?? 0) + 1);
      if (done.has(s.step_id)) verified.set(w, (verified.get(w) ?? 0) + 1);
    }
  }
  const rows = WORKERS.map((w) => ({ id: w.id, goal: w.goal, benefit: [...w.benefit], output_schemas: [...w.output_schemas], tools_from: Array.isArray(w.tools_from) ? (w.tools_from as readonly string[]).join(", ") || "không tool" : "tool của executor bước", bounds: [...w.bounds], gates: [...w.gates], steps: steps.get(w.id) ?? 0, verified: verified.get(w.id) ?? 0, called_when: CALLED_WHEN[w.id] ?? "" }));
  return { contract: "worker-view@1.0.0", from: fromIso, tenant_id: tenantId, rows, dispatch: dispatchSummaryOf(planSteps) };
}
