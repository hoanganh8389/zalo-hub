// @axis twin-agent-axis@1 surface channel
import type { Executor } from "../executors/executor-registry.js";
import { pickConnection, riskRank, type RiskLevel, type UserWorkspace } from "../brain-core/identity/user-workspace.js";

/**
 * PHASE-0.117 S117-K2 (doc 20 §3) — readiness of an executor / a skill FOR ONE PERSON. Pure: registry + workspace snapshot + health in,
 * a table out. One place computes it (the cell); the site route is a thin proxy and never recomputes (doc 20 §3.2).
 *
 *   installed   executor is in the registry (and, for site tools, the site lists it)
 *   healthy     status coded | verified · transport on (Composio, harness) · breaker closed
 *   connected   the person has an ACTIVE connection / assistant for the connector
 *   authorized  person's level ≥ risk, plan ceiling ≥ risk, mode granted, not switched off
 *
 * ready = all four + `verified` · needs_validation = all four, only `coded` · setup_required = not connected / not authorized ·
 * unsupported = not installed / not healthy. `needs_approval` is an extra flag on R2 / R3 steps.
 */
// [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — new file.

export const SKILL_READINESS_CONTRACT = "skill-readiness@1.0.0";

export type ReadinessState = "ready" | "needs_validation" | "setup_required" | "unsupported";
export type ReadinessReason =
  | "not_in_registry"
  | "not_built"
  | "degraded"
  | "transport_off"
  | "breaker_open"
  | "site_missing"
  | "not_connected"
  | "connection_paused"
  | "level_too_low"
  | "plan_ceiling"
  | "mode_not_granted"
  | "switched_off";

export type ReadinessHealth = {
  composio: boolean;
  harness: boolean;
  /** executor ids the site currently offers (site_mcp); `null` = unknown ⇒ not held against the person */
  site_executors: readonly string[] | null;
  /** connectors whose breaker is open right now */
  open_breakers?: readonly string[];
};

export type ExecutorReadiness = {
  executor: string;
  /** registry label in Vietnamese, for the Editor ("" when unknown) — [2026-10-17 04:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K5 */
  label: string;
  connector: string;
  risk: RiskLevel;
  state: ReadinessState;
  needs_approval: boolean;
  reasons: ReadinessReason[];
  /** which account would be used (ref + label only, never an address) */
  uses?: { ref: string; label: string; noted: boolean };
};

export type StepReadiness = ExecutorReadiness & { step: string };
export type SkillReadiness = { contract: typeof SKILL_READINESS_CONTRACT; state: ReadinessState; needs_approval: boolean; steps: StepReadiness[] };

/** connectors served through the person's own Zalo / chat assistants (not a Composio connection) */
const ASSISTANT_CONNECTORS: Record<string, UserWorkspace["assistants"][number]["kind"]> = { zalo_personal: "zalo_personal" };
/** connectors that are the tenant's own site or the cell itself: always "connected" for a member of the tenant */
const SELF_CONNECTORS = new Set(["cell", "site", "self_wp", "cf7"]);

const ORDER: ReadinessState[] = ["ready", "needs_validation", "setup_required", "unsupported"];
const worst = (a: ReadinessState, b: ReadinessState): ReadinessState => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

export function executorReadiness(ex: Executor | undefined, id: string, ws: UserWorkspace, health: ReadinessHealth): ExecutorReadiness {
  if (!ex) return { executor: id, label: "", connector: "", risk: "R0", state: "unsupported", needs_approval: false, reasons: ["not_in_registry"] };
  const reasons: ReadinessReason[] = [];
  const out: ExecutorReadiness = { executor: ex.id, label: ex.label, connector: ex.connector, risk: ex.risk, state: "ready", needs_approval: riskRank(ex.risk) >= 2, reasons };

  // installed + healthy ⇒ otherwise unsupported
  if (ex.status === "planned" || ex.status === "adapter_required") reasons.push("not_built");
  if (ex.status === "degraded") reasons.push("degraded");
  if (ex.binding.transport === "composio" && !health.composio) reasons.push("transport_off");
  if (ex.id === "harness.job.request" && !health.harness) reasons.push("transport_off");
  if (ex.binding.transport === "site_mcp" && health.site_executors !== null && !health.site_executors.includes(ex.id)) reasons.push("site_missing");
  if ((health.open_breakers ?? []).includes(ex.connector)) reasons.push("breaker_open");
  if (reasons.length) return { ...out, state: "unsupported" };

  // connected
  let level: RiskLevel = ws.plan.max_risk;
  const kind = ASSISTANT_CONNECTORS[ex.connector];
  if (kind) {
    const mine = ws.assistants.filter((a) => a.kind === kind && a.status !== "planned");
    const active = mine.filter((a) => a.status === "active");
    if (!active.length) reasons.push(mine.length ? "connection_paused" : "not_connected");
    else level = active.reduce<RiskLevel>((m, a) => (riskRank(a.level) > riskRank(m) ? a.level : m), "R0");
  } else if (!SELF_CONNECTORS.has(ex.connector)) {
    const pick = pickConnection(ws, ex.connector, { interactive: false });
    if (pick.kind === "none") reasons.push(ws.connections.some((c) => c.connector === ex.connector) ? "connection_paused" : "not_connected");
    else if (pick.kind === "use") {
      level = pick.connection.level;
      out.uses = { ref: pick.connection.ref, label: pick.connection.label, noted: pick.noted };
    }
  }

  // authorized
  if (!reasons.length && riskRank(level) < riskRank(ex.risk)) reasons.push("level_too_low");
  // [2026-10-17 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — same ceiling as bizcityExecutorsFor (D116-38): a plain `member` account gets R0 only, whatever the plan says
  const ceiling = ws.profile.role === "member" ? "R0" : ws.plan.max_risk;
  if (riskRank(ceiling) < riskRank(ex.risk)) reasons.push("plan_ceiling");
  if (ex.mode && !(ws.modes as readonly string[]).includes(ex.mode)) reasons.push("mode_not_granted");
  if (ws.off.includes(ex.id) || ws.off.includes(ex.connector)) reasons.push("switched_off");
  if (reasons.length) return { ...out, state: "setup_required" };

  return { ...out, state: ex.status === "verified" ? "ready" : "needs_validation" };
}

/** Readiness of each step of a skill (`steps[].executor`) for one person; the skill is as ready as its least ready step. */
export function skillReadiness(steps: readonly { id: string; executor: string }[], registry: readonly Executor[], ws: UserWorkspace, health: ReadinessHealth): SkillReadiness {
  const byId = new Map(registry.map((e) => [e.id, e]));
  const rows = steps.map((s) => ({ step: s.id, ...executorReadiness(byId.get(s.executor), s.executor, ws, health) }));
  return {
    contract: SKILL_READINESS_CONTRACT,
    state: rows.reduce<ReadinessState>((m, r) => worst(m, r.state), "ready"),
    needs_approval: rows.some((r) => r.needs_approval),
    steps: rows,
  };
}

/** Executors the compiler may offer this person (doc 20 §2.3 step 2): everything except `unsupported`. */
export function offerableExecutors(registry: readonly Executor[], ws: UserWorkspace, health: ReadinessHealth): ExecutorReadiness[] {
  return registry.map((e) => executorReadiness(e, e.id, ws, health)).filter((r) => r.state !== "unsupported");
}
