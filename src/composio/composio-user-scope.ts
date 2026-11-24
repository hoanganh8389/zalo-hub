// @axis twin-agent-axis@1 surface channel
import { env } from "../config/env.js";
import { pickConnection, type WorkspaceConnection } from "../brain-core/identity/user-workspace.js";
import { bizcityNewestActiveConnection, bizcityListComposioConnections, type ComposioAction, type ComposioConnection } from "./composio-store.js";

/**
 * PHASE-0.116 S116-LB2 — WHO may see and use which Composio connection (Lane B §2–§4). One module, so the rule is written once:
 *
 *   scope `shop`   the shop's Facebook Page login: used by the poller, replies and the 20h report; any caller of the tenant may use it for ITS pages.
 *   scope `user`   one person's Gmail / Drive / Sheets… : usable ONLY by that person (`owner_user_ref` = their `user_ref`). An unassigned row is usable by nobody.
 *
 * COMPOSIO_USER_SCOPE (off | compat | enforce):
 *   off      the pre-049 behaviour (the whole tenant shares the newest ACTIVE login) — the way back
 *   compat   a caller WITH a user_ref is fully separated; a caller WITHOUT one (a site that has not been updated) sees and uses only `shop` rows
 *   enforce  the routes refuse a caller without a user_ref (400 user_ref_required)
 *
 * No existence leak: another person's connection or draft answers exactly like one that does not exist (404), never 403.
 */
// [2026-10-16 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2

export type Who = {
  tenantId: number;
  /** the person's `user_ref` (the site's user_hash), or "" when the caller did not send one */
  userRef: string;
  /** the site checked manage_options (Hub header x-bizcity-admin) — may list masked metadata and revoke, never USE another person's login */
  admin: boolean;
  /** a human is in this turn and can answer a question (chat 1-1, the screen); false = background work (a schedule, a report) */
  interactive: boolean;
  /** what the person said about WHICH login ("gmail shop", a ref) */
  hint?: string;
};

export type ScopeMode = "off" | "compat" | "enforce";
export const scopeMode = (): ScopeMode => env.COMPOSIO_USER_SCOPE;

/** no person known: the poller, the report, tests of the legacy path */
export const nobody = (tenantId: number): Who => ({ tenantId, userRef: "", admin: false, interactive: false });

/** `chu.nam@gmail.com` → `c••@gmail.com`; anything else → first char + `••`. Shown to everyone but the owner. */
export function maskLabel(label: string): string {
  const s = String(label ?? "").trim();
  if (s === "") return "";
  const at = s.indexOf("@");
  return at > 0 ? `${s[0]}••${s.slice(at)}` : `${s[0]}••`;
}

export type ConnView = { id: string; toolkit: string; status: string; label: string; mine: boolean; default: boolean; scope: "user" | "shop"; owner: string; updated_at: string };

/** what the CALLER may see of one row: the owner sees the real label; everyone else a masked one; the owner's ref only as 8 hex and only to an admin */
export function connView(who: Who, c: ComposioConnection): ConnView {
  const mine = who.userRef !== "" && c.ownerUserRef === who.userRef;
  return {
    id: c.connectedAccountId,
    toolkit: c.toolkit,
    status: c.status,
    label: mine || c.scope === "shop" ? c.label : maskLabel(c.label),
    mine,
    default: c.defaultSlot !== null,
    scope: c.scope,
    owner: who.admin && c.ownerUserRef !== "" ? c.ownerUserRef.slice(0, 8) : "",
    updated_at: c.updatedAt,
  };
}

/** may `who` USE this connection (read, draft, approve)? */
export function mayUse(who: Who, c: ComposioConnection): boolean {
  if (scopeMode() === "off") return true;
  if (c.scope === "shop") return true;
  return who.userRef !== "" && c.ownerUserRef === who.userRef;
}

/**
 * The rows the caller may LIST. `all` (an admin asked for the whole site) returns every row — as MASKED views, never a usable id for someone else's login
 * (using still goes through mayUse).
 */
export async function visibleConnections(who: Who, all = false): Promise<ComposioConnection[]> {
  const rows = await bizcityListComposioConnections(who.tenantId);
  if (scopeMode() === "off") return rows;
  if (all && who.admin) return rows;
  return rows.filter((c) => mayUse(who, c));
}

/** a draft is visible to the owner of its connection, and (a shop / Facebook page draft: owner '') to every caller of the tenant */
export function mayUseAction(who: Who, a: Pick<ComposioAction, "ownerUserRef">): boolean {
  if (scopeMode() === "off") return true;
  return a.ownerUserRef === "" || (who.userRef !== "" && a.ownerUserRef === who.userRef);
}

export type Resolution =
  | { kind: "use"; row: ComposioConnection; noted: boolean }
  | { kind: "ask"; question: string; options: ConnView[] }
  | { kind: "none"; unassigned: boolean };

const TOOLKIT_NAME: Record<string, string> = { gmail: "Gmail", googledrive: "Google Drive", googlesheets: "Google Sheets", googlecalendar: "Google Calendar", googlemeet: "Google Meet", canva: "Canva", facebook: "Facebook" };

/**
 * Which of the person's logins runs this toolkit (Q116-21): one login ⇒ it; several ⇒ propose the DEFAULT and wait (interactive), or use the default
 * and say so (background). `pickConnection` of user-workspace@1 decides — the rule is not written twice. Off ⇒ the pre-049 tenant-wide newest.
 */
export async function resolveConnection(who: Who, toolkit: string): Promise<Resolution> {
  if (scopeMode() === "off") {
    const row = await bizcityNewestActiveConnection(who.tenantId, toolkit, null);
    return row ? { kind: "use", row, noted: false } : { kind: "none", unassigned: false };
  }
  if (who.userRef === "") return { kind: "none", unassigned: false }; // compat without a person: user-scope logins are not for an unknown caller
  const all = (await bizcityListComposioConnections(who.tenantId)).filter((c) => c.toolkit === toolkit && c.scope === "user" && c.status === "ACTIVE");
  const mine = all.filter((c) => c.ownerUserRef === who.userRef);
  if (mine.length === 0) return { kind: "none", unassigned: all.some((c) => c.ownerUserRef === "") };
  const byRef = new Map(mine.map((c) => [`composio:${c.connectedAccountId}`, c]));
  // the answer to the question: "1" = the default (listed first), "2"… = the next one, "ok / ừ / được / mặc định" = the default — the order is the one the question printed
  const hint = (who.hint ?? "").trim().toLowerCase();
  if (hint !== "") {
    const def = mine.find((c) => c.defaultSlot !== null) ?? mine[0];
    const ordered = [def, ...mine.filter((c) => c !== def)];
    if (/^(ok|oke|okay|ừ|ừm|uh|vâng|dạ|được|đồng ý|mặc định|default)$/.test(hint)) return { kind: "use", row: def, noted: false };
    if (/^[1-9]$/.test(hint) && ordered[Number(hint) - 1]) return { kind: "use", row: ordered[Number(hint) - 1], noted: false };
  }
  const list: WorkspaceConnection[] = mine.map((c) => ({ connector: toolkit, ref: `composio:${c.connectedAccountId}`, own: true, level: "R3", default: c.defaultSlot !== null, label: c.label.slice(0, 60), status: "active" }));
  const pick = pickConnection({ connections: list }, toolkit, { interactive: who.interactive, ...(who.hint ? { hint: who.hint } : {}) });
  if (pick.kind === "none") return { kind: "none", unassigned: false };
  if (pick.kind === "use") return { kind: "use", row: byRef.get(pick.connection.ref) as ComposioConnection, noted: pick.noted };
  const rowOf = (c: WorkspaceConnection) => byRef.get(c.ref) as ComposioConnection;
  const options = pick.options.map((o) => connView(who, rowOf(o)));
  const name = TOOLKIT_NAME[toolkit] ?? toolkit;
  const numbered = options.map((o, i) => `${i + 1}) ${o.label || o.id}${o.default ? " (mặc định)" : ""}`).join(" · ");
  const question = `Bạn có ${options.length} tài khoản ${name}. Mình sẽ dùng ${pick.default.label || name} (mặc định) nhé? Hoặc chọn: ${numbered} — nhắn số hoặc tên.`;
  return { kind: "ask", question, options };
}
