// @axis twin-agent-axis@1 surface channel
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-25 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-5/C-6/C-7 (R-ASSISTANT-FIRST AF-2/AF-3, doc 20 §1) — `ladder@1`: ONE name for the rungs of the road, wrapped around dispatch@1.0.0 (not a replacement).
//   L0 turn_context · L1 builtin_tool (transport "cell") · L2 mcp_tool (site_mcp / composio / automation) · L3 skill (workflow) · L4 subagent (agent)
// A sub agent (L4) is allowed only AFTER the context gate: the rung below said "missing context" AND the cell asked the client for scope once and it did not fill.
// PURE: no DB, no model, no env. The runner only READS it (log line + trace); the choice itself is still dispatch's four questions.
import type { Dispatch } from "./dispatch.js";

export const LADDER_CONTRACT = "ladder@1.0.0";
export const RUNGS = ["L0", "L1", "L2", "L3", "L4"] as const;
export type Rung = (typeof RUNGS)[number];
export const RUNG_NAME: Record<Rung, string> = { L0: "turn_context", L1: "builtin_tool", L2: "mcp_tool", L3: "skill", L4: "subagent" };
export const RUNG_LABEL: Record<Rung, string> = { L0: "Turn Context", L1: "tool dựng sẵn", L2: "MCP tool", L3: "skill", L4: "sub agent" };

export type LadderWhy = "turn_context_enough" | "one_builtin_tool" | "one_mcp_tool" | "fixed_chain" | "tool_lacks_context_after_gate" | "needs_reasoning_no_tool";
export type Climb = { from: Rung; reason: "tool_missing_input" | "tool_missing_context" | "tool_failed_twice" | "no_tool_for_work" };
export type ContextGate = { asked: boolean; filled: boolean; got_refs?: number };
export type Transport = "cell" | "site_mcp" | "composio" | "automation" | null | undefined;

export type Ladder = {
  contract: typeof LADDER_CONTRACT;
  scope: "turn" | "step";
  rung: Rung;
  why: LadderWhy;
  climbed_from: Climb | null;
  context_gate: ContextGate | null;
  /** the dispatch@1 it wraps (mode / answers / why), kept verbatim for the trace */
  dispatch_mode: Dispatch["mode"] | null;
  at: string;
};

/** the rung of a TOOL by where it runs: the cell's own tool is L1, a client / site / connector tool is L2 (so a count can tell them apart) */
export const rungOfTransport = (t: Transport): "L1" | "L2" => (t === "cell" ? "L1" : "L2");

/** dispatch's `why` ⇒ the reason the road climbed ("q1_input" = a required parameter has no address ⇒ missing input OR context; the caller says which) */
function climbOf(d: Dispatch, missingContext: boolean): Climb | null {
  if (d.mode === "direct") return null;
  if (d.why === "tool_failed") return { from: "L1", reason: "tool_failed_twice" };
  // no tool to call at all (a compose / reasoning step) is its own reason, whatever dispatch's first "no" was (a step with no tool also has no inputs)
  if (d.why === "q2_tool" || !d.candidate?.tool) return { from: "L1", reason: "no_tool_for_work" };
  if (d.why === "q1_input") return { from: "L1", reason: missingContext ? "tool_missing_context" : "tool_missing_input" };
  return { from: "L1", reason: "no_tool_for_work" };
}

/**
 * dispatch@1 (+ the transport of its tool) ⇒ ladder@1. `missingContext` = the missing parameters could come from the client's brain (a journal ref, a document the person
 * did not name) rather than from the person; `gate` = what the context gate did, null when it has not been used.
 */
export function ladderOfDispatch(d: Dispatch, o: { transport?: Transport; missingContext?: boolean; gate?: ContextGate | null; now?: Date } = {}): Ladder {
  const at = (o.now ?? new Date()).toISOString();
  const gate = o.gate ?? null;
  if (d.mode === "direct") {
    const rung = rungOfTransport(o.transport);
    return { contract: LADDER_CONTRACT, scope: d.scope, rung, why: rung === "L1" ? "one_builtin_tool" : "one_mcp_tool", climbed_from: null, context_gate: gate, dispatch_mode: d.mode, at };
  }
  if (d.mode === "workflow") return { contract: LADDER_CONTRACT, scope: d.scope, rung: "L3", why: "fixed_chain", climbed_from: null, context_gate: gate, dispatch_mode: d.mode, at };
  // agent: L4 — and WHY it is allowed
  const climbed = climbOf(d, o.missingContext === true);
  const lacksContext = climbed?.reason === "tool_missing_context" || climbed?.reason === "tool_failed_twice";
  return { contract: LADDER_CONTRACT, scope: d.scope, rung: "L4", why: lacksContext ? "tool_lacks_context_after_gate" : "needs_reasoning_no_tool", climbed_from: climbed, context_gate: gate, dispatch_mode: d.mode, at };
}

/** the turn answered from the Turn Context alone (status / "bản đó đâu" with the refs on screen): no tool, no rung above */
export function ladderOfTurnContext(now = new Date()): Ladder {
  return { contract: LADDER_CONTRACT, scope: "turn", rung: "L0", why: "turn_context_enough", climbed_from: null, context_gate: null, dispatch_mode: null, at: now.toISOString() };
}

/**
 * AF-3: may a sub agent be created? Never for missing input that only the PERSON can give; for a tool that lacks context the cell must have asked the client first
 * (gate.asked) and it must not have filled it (gate.filled === false). A step with no tool at all (reasoning work: compose, research synthesis) is allowed — nothing
 * to fetch, the worker IS the work. Returns the code the Gate Engine / log can show.
 */
export function subagentAllowed(l: Pick<Ladder, "climbed_from" | "context_gate">): { ok: true } | { ok: false; code: "ask_the_person" | "context_gate_not_asked" | "context_gate_filled" } {
  const c = l.climbed_from;
  if (!c || c.reason === "no_tool_for_work") return { ok: true };
  if (c.reason === "tool_missing_input") return { ok: false, code: "ask_the_person" };
  const g = l.context_gate;
  if (!g || !g.asked) return { ok: false, code: "context_gate_not_asked" };
  if (g.filled) return { ok: false, code: "context_gate_filled" };
  return { ok: true };
}

/** one short line for the Quest Map / log: "nấc L2 · MCP tool" (+ why it climbed) */
export function ladderLabel(l: Pick<Ladder, "rung" | "climbed_from">): string {
  const base = `nấc ${l.rung} · ${RUNG_LABEL[l.rung]}`;
  const why = l.climbed_from ? ({ tool_missing_input: "thiếu thông tin người dùng", tool_missing_context: "tool thiếu ngữ cảnh", tool_failed_twice: "tool hỏng 2 lần", no_tool_for_work: "việc cần suy luận, không có tool" } as const)[l.climbed_from.reason] : "";
  return why ? `${base} (${why})` : base;
}
