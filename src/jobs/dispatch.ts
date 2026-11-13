// @axis twin-agent-axis@1 surface channel
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-7 (R-DISPATCH v1.0, docs/rules/PHASE-0-RULE-DISPATCH.md; doc 70 §3–§5, doc 72 §3) — new file.
//
// The dispatch rule, by CODE: Tool (⚡ direct) · Workflow (⛓) · Subagent (🤖 agent). Four questions, in order, no model:
//   Q1 enough input?   every parameter the planner named has an ADDRESS that resolves (req.<slot> · file.<n> · s<id>.out.<field> · journal.<ref> · 'literal')
//   Q2 tool known?     one executor with a cell tool (a "compose" step has none)
//   Q3 allowed?        the executor is in the tenant's catalog (already filtered by availability) and its risk is R0 / R1 for a direct call (R2 / R3 keep the
//                      agent road: the draft → approve sequence is a tool conversation, 0.128 Q1-R4)
//   Q4 code-checkable? the result is proven by a tool receipt / a journal row / a file version — no rubric needed
// All four "yes" ⇒ direct (one tool call, no ReAct, no reviewer). Any "no" ⇒ agent, `why` = the first "no". The planner only PROPOSES a mode (D-2): code
// lowers agent ⇒ direct when the four answers allow it, never the reverse inside a running job (D-9: a direct step that fails twice opens an agent step).
// `DISPATCH=off` (env) ⇒ every step is agent, as before PHASE-0.130 (q46).

export const DISPATCH_CONTRACT = "dispatch@1.0.0";
export const DISPATCH_MODES = ["direct", "workflow", "agent"] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];
export type DispatchAnswers = { q1_input: boolean; q2_tool: boolean; q3_allowed: boolean; q4_checkable: boolean };
export const DISPATCH_WHY = ["q1_input", "q2_tool", "q3_allowed", "q4_checkable", "planner_over_agent", "input_unresolved", "tool_failed", "dispatch_off"] as const;
export type DispatchWhy = (typeof DISPATCH_WHY)[number];
export type Dispatch = {
  contract: typeof DISPATCH_CONTRACT;
  scope: "turn" | "step";
  mode: DispatchMode;
  answers: DispatchAnswers;
  candidate: { executor: string | null; tool: string | null } | null;
  /** the first "no" (agent), or why a planner "agent" became direct, or why a direct step was escalated (D-9) */
  why: DispatchWhy | null;
  /** "executor" for a direct step; the worker id for an agent step (worker-registry@1.1) */
  worker: string | null;
  escalated_from: "direct" | null;
  at: string;
};

/** `DISPATCH` (env, the way back): `on` (default) = four questions decide direct / agent per step · `off` = every step is agent (q46 behaviour) */
export function dispatchMode(): "on" | "off" {
  return (process.env.DISPATCH ?? "on").trim().toLowerCase() === "off" ? "off" : "on";
}

// ── addresses (plan@2.1 `inputs`: parameter ⇒ where its value comes from) ───────────────────────────────────────────────────
export const ADDRESS_RE = /^(?:req\.[a-z][a-z0-9_]{0,39}|file\.[1-9][0-9]?|s[a-z0-9_]{1,40}\.out(?:\.[a-z][a-z0-9_]{0,39})?|journal\.[A-Za-z0-9:_.-]{1,40}|'[^'\n]{0,400}')$/;
// [2026-10-24 02:39 AM Johnny Chu - Chu Hoàng Anh] DP-5: tool parameters are camelCase (fileName, ...) — the lowercase-only rule dropped them silently, which is why the 02:29 job ran create_excel_file with no fileName
export const PARAM_RE = /^[a-z][A-Za-z0-9_]{0,39}$/;
export type AddressKind = "req" | "file" | "step" | "journal" | "literal";
export type StepInputs = Record<string, string>;

export function addressKind(a: string): AddressKind | null {
  if (!ADDRESS_RE.test(a)) return null;
  if (a.startsWith("req.")) return "req";
  if (a.startsWith("file.")) return "file";
  if (a.startsWith("journal.")) return "journal";
  if (a.startsWith("'")) return "literal";
  return "step";
}
/** the step id an `s<id>.out[.field]` address points to (the planner writes the step's own id after `s`; "s" + id, or the id itself when it already starts with s) */
export function stepIdOfAddress(a: string): string | null {
  const m = /^s([a-z0-9_]{1,40})\.out(?:\.|$)/.exec(a);
  return m ? m[1]! : null;
}
export function fieldOfAddress(a: string): string | null {
  const m = /\.out\.([a-z][a-z0-9_]{0,39})$/.exec(a);
  return m ? m[1]! : null;
}
/** planner JSON ⇒ clean inputs map (invalid parameter names / addresses are dropped; null when nothing valid was given) */
export function cleanInputs(raw: unknown): StepInputs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: StepInputs = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!PARAM_RE.test(k) || typeof v !== "string") continue;
    const a = v.trim();
    if (ADDRESS_RE.test(a)) out[k] = a;
    else if (a.length > 0 && a.length <= 400 && !a.includes("'") && !a.includes("\n")) out[k] = `'${a}'`; // a bare value the planner wrote = a literal
  }
  return Object.keys(out).length ? out : null;
}

/** what is known at PLAN time: slots the request named, files in the turn, steps this step may read (its depends_on), journal reachable? */
export type KnownAtPlan = { slots: ReadonlySet<string>; files: number; steps: ReadonlySet<string>; journal: boolean };
export function addressResolvable(a: string, k: KnownAtPlan): boolean {
  const kind = addressKind(a);
  if (kind === "literal") return true;
  if (kind === "req") return k.slots.has(a.slice(4));
  if (kind === "file") return Number(a.slice(5)) <= k.files;
  if (kind === "journal") return k.journal;
  if (kind === "step") return k.steps.has(stepIdOfAddress(a) ?? "");
  return false;
}

// ── the four questions for one step (plan time, fillStep) ───────────────────────────────────────────────────────────────────
export type StepDispatchInput = {
  /** what the planner proposed (null = said nothing) */
  proposed: DispatchMode | null;
  executor: string | null;
  tool: string | null;
  inputs: StepInputs | null;
  /** DP-5: the tool's own required parameters (tool-required.ts); empty / absent = unknown ⇒ only the addresses are checked */
  required?: readonly string[];
  risk: "R0" | "R1" | "R2" | "R3";
  /** the executor is in the tenant's catalog (questCatalog already filters by availability + role) */
  allowed: boolean;
  known: KnownAtPlan;
  /** the worker this step would get as an agent (workerOfRole) */
  agentWorker: string;
  now?: Date;
};

export function dispatchStep(i: StepDispatchInput): Dispatch {
  const at = (i.now ?? new Date()).toISOString();
  const off = dispatchMode() === "off";
  const q2_tool = !!i.executor && !!i.tool;
  const q3_allowed = q2_tool && i.allowed && (i.risk === "R0" || i.risk === "R1");
  const q1_input = !!i.inputs && Object.keys(i.inputs).length > 0 && Object.values(i.inputs).every((a) => addressResolvable(a, i.known)) && (i.required ?? []).every((k) => !!i.inputs && k in i.inputs); // DP-5: every REQUIRED parameter of the tool has an address
  const q4_checkable = q3_allowed; // R0 / R1 with a tool: receipt / journal row / file version — the same condition today; kept apart so a schema check can tighten it (DP-5)
  const answers: DispatchAnswers = { q1_input, q2_tool, q3_allowed, q4_checkable };
  const firstNo = (["q1_input", "q2_tool", "q3_allowed", "q4_checkable"] as const).find((q) => !answers[q]) ?? null;
  const direct = !off && firstNo === null;
  const candidate = i.executor ? { executor: i.executor, tool: i.tool } : null;
  if (direct) {
    return { contract: DISPATCH_CONTRACT, scope: "step", mode: "direct", answers, candidate, why: i.proposed === "agent" ? "planner_over_agent" : null, worker: "executor", escalated_from: null, at };
  }
  return { contract: DISPATCH_CONTRACT, scope: "step", mode: "agent", answers, candidate, why: off ? "dispatch_off" : firstNo, worker: i.agentWorker, escalated_from: null, at };
}

/** D-9: the agent step opened after a direct step failed (same goal) */
export function escalated(d: Dispatch, agentWorker: string, now = new Date()): Dispatch {
  return { ...d, mode: "agent", why: "tool_failed", worker: agentWorker, escalated_from: "direct", at: now.toISOString() };
}

// ── resolving the addresses at RUN time (the runner, before a direct tool call) ─────────────────────────────────────────────
export type RunContext = {
  /** req.<slot> ⇒ value: the request's known slots + the owner's answers (asks) */
  slots: Readonly<Record<string, string>>;
  /** file.<n> ⇒ a file ref of the turn (1-based) */
  files: readonly string[];
  /** s<id>.out[.field] ⇒ the step's structured data / summary */
  outputs: ReadonlyMap<string, { data: Record<string, unknown> | null; summary: string; artifact_ref: string | null }>;
};
export type Resolved = { ok: true; values: Record<string, unknown> } | { ok: false; missing: string[] };

const literalValue = (a: string): unknown => {
  const s = a.slice(1, -1);
  if (/^\s*[[{]/.test(s)) {
    try {
      return JSON.parse(s);
    } catch {
      return s;
    }
  }
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === "true" || s === "false") return s === "true";
  return s;
};

export function resolveInputs(inputs: StepInputs, ctx: RunContext): Resolved {
  const values: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [param, a] of Object.entries(inputs)) {
    const kind = addressKind(a);
    let v: unknown = undefined;
    if (kind === "literal") v = literalValue(a);
    else if (kind === "req") v = ctx.slots[a.slice(4)];
    else if (kind === "file") v = ctx.files[Number(a.slice(5)) - 1];
    else if (kind === "step") {
      const o = ctx.outputs.get(stepIdOfAddress(a) ?? "");
      const f = fieldOfAddress(a);
      v = !o ? undefined : f ? (o.data?.[f] ?? undefined) : (o.artifact_ref ?? (o.data && Object.keys(o.data).length ? o.data : o.summary));
    } else if (kind === "journal") v = a.slice(8); // the ref itself — the tool reads the row (journal.<TL-…>)
    if (v === undefined || v === null || v === "") missing.push(`${param}=${a}`);
    else values[param] = v;
  }
  return missing.length ? { ok: false, missing } : { ok: true, values };
}

/** one line for the Quest Map / log: ⚡ tool · ⛓ workflow · 🤖 vai */
export function dispatchLabel(d: Pick<Dispatch, "mode" | "worker"> | null | undefined): string {
  if (!d) return "🤖";
  return d.mode === "direct" ? "⚡ tool" : d.mode === "workflow" ? "⛓ workflow" : `🤖 ${d.worker ?? "vai"}`;
}
