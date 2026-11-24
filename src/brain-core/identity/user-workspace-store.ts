// @axis twin-agent-axis@1 surface channel
import { getDb } from "../../db/index.js";
import { loadExecutorRegistry, type Executor } from "../../executors/executor-registry.js";
import { parseUserWorkspace, riskRank, type UserWorkspace } from "./user-workspace.js";

/**
 * PHASE-0.116 S116-I5 — the cell KEEPS the latest workspace bundle of each person: `(tenant, user_ref)` → bundle at `rev`.
 *   - only a HIGHER rev replaces; an older (or equal) bundle never changes what a person may do ("rev cũ ⇒ không mở quyền")
 *   - the bundle is validated by `parseUserWorkspace` before it is stored (forbidden personal keys refused)
 *   - executors are COMPUTED here from the bundle + the registry (D116-38), never taken from the site
 */
// [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5

export type PutOutcome = { ok: true; outcome: "stored" | "same" | "stale"; rev: number } | { ok: false; code: "personal_key" | "invalid"; message: string };

export async function bizcityPutUserWorkspace(tenantId: number, raw: unknown): Promise<PutOutcome> {
  const p = parseUserWorkspace(raw);
  if (!p.ok) return p;
  const { tenant_ref: hubOnly, ...clean } = p.value;
  void hubOnly;
  const ws = p.value;
  const cur = await getDb().get<{ rev: number }>("SELECT rev FROM user_workspaces WHERE tenant_id = ? AND user_ref = ?", [tenantId, ws.user_ref]);
  const json = JSON.stringify(clean);
  if (!cur) {
    await getDb().run("INSERT INTO user_workspaces (tenant_id, user_ref, rev, bundle, updated_at) VALUES (?, ?, ?, ?, ?)", [tenantId, ws.user_ref, ws.rev, json, new Date().toISOString()]);
    return { ok: true, outcome: "stored", rev: ws.rev };
  }
  if (ws.rev < cur.rev) return { ok: true, outcome: "stale", rev: cur.rev };
  if (ws.rev === cur.rev) return { ok: true, outcome: "same", rev: cur.rev };
  await getDb().run("UPDATE user_workspaces SET rev = ?, bundle = ?, updated_at = ? WHERE tenant_id = ? AND user_ref = ? AND rev < ?", [ws.rev, json, new Date().toISOString(), tenantId, ws.user_ref, ws.rev]);
  return { ok: true, outcome: "stored", rev: ws.rev };
}

export async function bizcityGetUserWorkspace(tenantId: number, userRef: string): Promise<UserWorkspace | null> {
  const r = await getDb().get<{ bundle: string }>("SELECT bundle FROM user_workspaces WHERE tenant_id = ? AND user_ref = ?", [tenantId, userRef]);
  if (!r) return null;
  try {
    const p = parseUserWorkspace(JSON.parse(r.bundle));
    return p.ok ? p.value : null;
  } catch {
    return null;
  }
}

export type PersonExecutor = { id: string; connector: string; risk: Executor["risk"]; confirm: Executor["confirm"]; status: Executor["status"] };

/**
 * What THIS person may run (D116-38). An executor is allowed when ALL hold:
 *   - it can run at all (status not `planned` / `adapter_required`)
 *   - it is meant for people of the shop (audience owner / staff), not customer-only
 *   - its risk is within the plan ceiling, and `member` (a plain account) gets R0 only
 *   - its agent mode (if it needs one) is granted to the person
 *   - the person did not switch it off (`off[]`)
 * Connections are NOT required here: Composio logins live on the cell (Lane B), so the connection check happens when the executor runs.
 */
export function bizcityExecutorsFor(ws: Pick<UserWorkspace, "plan" | "modes" | "off" | "profile">, list: readonly Executor[] = loadExecutorRegistry().executors): PersonExecutor[] {
  const ceiling = ws.profile.role === "member" ? "R0" : ws.plan.max_risk;
  return list
    .filter((e) => e.status !== "planned" && e.status !== "adapter_required")
    .filter((e) => e.audience.includes("owner") || e.audience.includes("staff"))
    .filter((e) => riskRank(e.risk) <= riskRank(ceiling))
    .filter((e) => e.mode === undefined || (ws.modes as string[]).includes(e.mode))
    .filter((e) => !ws.off.includes(e.id))
    .map((e) => ({ id: e.id, connector: e.connector, risk: e.risk, confirm: e.confirm, status: e.status }));
}

// [2026-10-18 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-MX / Q117-MX-1 — the cell tool keys a person switched OFF (their `off[]` executors → `cell_tools`).
// The site folds the ROLE switches (owner / staff) into each person's `off[]`, so one list carries role + person. Only SUBTRACTS (permissions never add).
export async function bizcityToolsOffFor(tenantId: number, userRef: string, list: readonly Executor[] = loadExecutorRegistry().executors): Promise<string[]> {
  if (!userRef) return [];
  const ws = await bizcityGetUserWorkspace(tenantId, userRef).catch(() => null);
  if (!ws || ws.off.length === 0) return [];
  const off = new Set(ws.off);
  return [...new Set(list.filter((e) => off.has(e.id)).flatMap((e) => e.cell_tools))];
}
