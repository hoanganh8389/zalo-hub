/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-3 (R-AGENTIC-CELL AC-18/AC-19, doc 20 §3) — new file.
//
// The STATE of a registry row for one account, from the real sources (never written by hand — CC-4):
//   no_permission  the executor needs an owner mode the number's principal does not have (owner-agent-block modes)
//   not_connected  a Composio executor whose toolkit has no ACTIVE connection on the tenant (or Composio is off on this cell)
//   disabled       every cell tool of the executor is switched off on the number or its agent (/tools)
//   degraded       the registry itself says so (executor status "degraded")
//   available      none of the above
// First reason wins in that order (the one a toggle cannot fix comes first). Each state carries `fix`: where a person changes it.
import type { Executor } from "../executors/executor-registry.js";

export const ROW_STATES = ["available", "disabled", "not_connected", "no_permission", "degraded"] as const;
export type RowState = (typeof ROW_STATES)[number];
export type RowStateOf = { state: RowState; reason: string | null; fix: string | null };

/** executor `connector` ⇒ Composio toolkit slug (composio_connections.toolkit) */
export const TOOLKIT_OF_CONNECTOR: Readonly<Record<string, string>> = { gmail: "gmail", drive: "googledrive", sheets: "googlesheets", googlecalendar: "googlecalendar", fb_composio: "facebook" };

export type StateSources = {
  /** tools off on the number ∪ its agent */
  disabled: ReadonlySet<string>;
  /** toolkits with an ACTIVE connection on the tenant */
  connected: ReadonlySet<string>;
  composioOn: boolean;
  /** the owner principal's modes; null = unknown (no owner agent block) ⇒ mode is not checked */
  modes: ReadonlySet<string> | null;
};

/** pure: the state of one executor for one account */
export function executorState(e: Pick<Executor, "connector" | "binding" | "cell_tools" | "mode" | "status">, s: StateSources): RowStateOf {
  if (e.mode && s.modes && !s.modes.has(e.mode)) return { state: "no_permission", reason: `mode:${e.mode}`, fix: "site:bot-studio:modes" };
  if (e.binding.transport === "composio") {
    const tk = TOOLKIT_OF_CONNECTOR[e.connector] ?? e.connector;
    if (!s.composioOn) return { state: "not_connected", reason: "composio:off", fix: "cell:env:COMPOSIO" };
    if (!s.connected.has(tk)) return { state: "not_connected", reason: `connector:${tk}`, fix: "panel:connect" };
  }
  if (e.cell_tools.length > 0 && e.cell_tools.every((t) => s.disabled.has(t))) return { state: "disabled", reason: `cell_tool:${e.cell_tools[0]}`, fix: `cell:/tools#${e.cell_tools[0]}` };
  if (e.status === "degraded") return { state: "degraded", reason: "status:degraded", fix: "ops:/ops?view=registry" };
  return { state: "available", reason: null, fix: null };
}

/** pure: a recipe (built-in skill) is available only when every step is; otherwise the first step that is not, `step:<n>:<reason>` */
export function recipeState(steps: readonly { n: number; executor: string }[], stateOf: (executorId: string) => RowStateOf | undefined): RowStateOf {
  for (const st of steps) {
    const s = stateOf(st.executor);
    if (!s) return { state: "degraded", reason: `step:${st.n}:executor_missing`, fix: "ops:/ops?view=registry" };
    if (s.state !== "available") return { state: s.state, reason: `step:${st.n}:${s.reason ?? s.state}`, fix: s.fix };
  }
  return { state: "available", reason: null, fix: null };
}
