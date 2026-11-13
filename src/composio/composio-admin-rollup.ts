// @axis twin-agent-axis@1 surface channel
import type { ComposioAction, ComposioConnection } from "./composio-store.js";
import { maskLabel } from "./composio-user-scope.js";

/**
 * PHASE-0.117 S117-M6 (doc 80 §6) — the cell's half of the admin "Người dùng" page: per PERSON (owner_user_ref), which Composio logins they
 * hold and how many drafts wait for their approval. Pure (no DB, no network) so the shape is tested without a cell.
 *
 * What leaves the cell (site admin only, through the Hub relay): toolkit, status, MASKED label, default flag, scope, and counts. Never a
 * connected_account_id, a Composio user id, an args body or a draft text. `user_ref` is the site's own user_hash (64 hex): the site maps it
 * back to a WordPress user and drops it before anything reaches a browser.
 */
// [2026-10-17 12:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-M6 — new file.

export const ADMIN_ROLLUP_CONTRACT = "admin-users-rollup@1.0.0";

export type RollupConn = { toolkit: string; status: string; label: string; default: boolean; scope: "user" | "shop" };
export type RollupPerson = { user_ref: string; connections: RollupConn[]; pending_approval: number };
export type AdminRollup = {
  contract: string;
  people: RollupPerson[];
  /** logins and drafts that belong to the shop (Facebook Page) or to nobody yet (pre-049 rows) */
  shop: { connections: RollupConn[]; pending_approval: number; unassigned: number };
  connections_failing: number;
};

/** a login is "working" when Composio says ACTIVE, or the person is in the middle of connecting it */
const OK_STATES = new Set(["ACTIVE", "INITIATED", "INITIALIZING"]);
export const isFailing = (status: string): boolean => !OK_STATES.has(String(status ?? "").toUpperCase());

function view(c: ComposioConnection): RollupConn {
  return { toolkit: c.toolkit, status: String(c.status ?? "").toUpperCase(), label: maskLabel(c.label), default: c.defaultSlot !== null && c.defaultSlot !== "", scope: c.scope === "shop" ? "shop" : "user" };
}

export function bizcityAdminRollup(conns: ComposioConnection[], pending: ComposioAction[]): AdminRollup {
  const people = new Map<string, RollupPerson>();
  const person = (ref: string): RollupPerson => {
    let p = people.get(ref);
    if (!p) {
      p = { user_ref: ref, connections: [], pending_approval: 0 };
      people.set(ref, p);
    }
    return p;
  };
  const shop = { connections: [] as RollupConn[], pending_approval: 0, unassigned: 0 };
  let failing = 0;
  for (const c of conns) {
    if (isFailing(c.status)) failing++;
    const ref = /^[0-9a-f]{64}$/.test(c.ownerUserRef ?? "") ? c.ownerUserRef : "";
    if (c.scope === "shop" || ref === "") {
      shop.connections.push(view(c));
      if (ref === "" && c.scope !== "shop") shop.unassigned++;
      continue;
    }
    person(ref).connections.push(view(c));
  }
  for (const a of pending) {
    if (a.status !== "pending") continue;
    const ref = /^[0-9a-f]{64}$/.test(a.ownerUserRef ?? "") ? a.ownerUserRef : "";
    if (ref === "") shop.pending_approval++;
    else person(ref).pending_approval++;
  }
  return { contract: ADMIN_ROLLUP_CONTRACT, people: [...people.values()], shop, connections_failing: failing };
}
