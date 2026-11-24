// @axis twin-agent-axis@1 surface channel
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "../config/secret-cipher.js";
import { getDb, nowIso } from "../db/index.js";

/**
 * PHASE-0.109 S109-B9/B13 — the cell's own record of a customer-care channel Meta calls directly.
 *
 *   route  = one Meta APP.   'shared' = BizCity's app (secret from env); anything else = a client's own app, secret kept here encrypted.
 *   page   = one (platform, channel_ref) -> tenant, Guru, switches, tool list, page access token (encrypted).
 *
 * Secrets use `secret-cipher` (AES-256-GCM, the key that already protects the Zalo session cookie - owner decision Q109-R2-2).
 * Nothing in this file logs or returns a secret: `view*` helpers expose "has it" booleans only.
 * The tenant comes from the Hub-signed `PUT /wp/channel/config`, never from a webhook body (R-CID-3).
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9/B13

export const SHARED_ROUTE_ID = "shared";
export const MESSENGER = "messenger";

export type ChannelRoute = { routeId: string; tenantId: number; source: "hub" | "own"; appSecret: string; verifyToken: string; /** where the feed events (comments) of this app go back to; "" = none */ relayUrl: string };
export type ChannelConnection = {
  platform: string;
  channelRef: string;
  tenantId: number;
  routeId: string;
  enabled: boolean;
  guruId: number;
  toolsOff: string[];
  /** false = nobody set the tool list yet -> the preset "Chăm khách" applies (62 §2.2); true = the page owner chose, even an empty list */
  toolsConfigured: boolean;
  pageToken: string;
  /** // [2026-10-15 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B2: 'graph' = Meta webhook in, Graph out (0.109); 'composio' = the cell polls the page and answers through Composio (no page token here) */
  delivery: "graph" | "composio";
  /** ISO time of the last customer message Meta delivered for this page, "" = never */
  lastInAt: string;
};

/** `r_` + 24 url-safe chars: unguessable, carries no tenant id */
export function bizcityNewRouteId(): string {
  return `r_${randomBytes(18).toString("base64url")}`;
}

export const bizcityRouteIdOk = (v: string): boolean => /^(shared|r_[A-Za-z0-9_-]{20,64})$/.test(v);

const dec = (v: string | null | undefined): string => {
  if (!v) return "";
  try {
    return decryptSecret(v);
  } catch {
    return ""; // a payload the current key cannot open is "no secret", never a crash on the webhook path
  }
};

type RouteRow = { route_id: string; tenant_id: number; source: string; app_secret_enc: string; verify_token_enc: string; relay_url?: string | null };
type ConnRow = { platform: string; channel_ref: string; tenant_id: number; route_id: string; enabled: number; guru_id: number; tools_off: string; page_token_enc: string; last_in_at: string; delivery?: string | null };

const toRoute = (r: RouteRow): ChannelRoute => ({
  routeId: r.route_id,
  tenantId: Number(r.tenant_id),
  source: r.source === "hub" ? "hub" : "own",
  appSecret: dec(r.app_secret_enc),
  relayUrl: r.relay_url ?? "",
  verifyToken: dec(r.verify_token_enc),
});

function parseTools(raw: string): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[a-z0-9_]{1,64}$/.test(x)).slice(0, 200) : [];
  } catch {
    return [];
  }
}

const toConn = (r: ConnRow): ChannelConnection => ({
  platform: r.platform,
  channelRef: r.channel_ref,
  tenantId: Number(r.tenant_id),
  routeId: r.route_id,
  enabled: Number(r.enabled) === 1,
  guruId: Number(r.guru_id) || 0,
  toolsOff: parseTools(r.tools_off),
  toolsConfigured: r.tools_off !== "",
  pageToken: dec(r.page_token_enc),
  delivery: r.delivery === "composio" ? "composio" : "graph",
  lastInAt: r.last_in_at ?? "",
});

export async function bizcityGetRoute(routeId: string): Promise<ChannelRoute | null> {
  const row = await getDb().get<RouteRow>("SELECT * FROM channel_routes WHERE route_id = ?", [routeId]);
  return row ? toRoute(row) : null;
}

export async function bizcityGetConnection(platform: string, channelRef: string): Promise<ChannelConnection | null> {
  const row = await getDb().get<ConnRow>("SELECT * FROM channel_connections WHERE platform = ? AND channel_ref = ?", [platform, channelRef]);
  return row ? toConn(row) : null;
}

export async function bizcityListConnections(tenantId: number, platform = MESSENGER): Promise<ChannelConnection[]> {
  const rows = await getDb().all<ConnRow>("SELECT * FROM channel_connections WHERE tenant_id = ? AND platform = ? ORDER BY channel_ref", [tenantId, platform]);
  return rows.map(toConn);
}

/**
 * Upsert the route of ONE tenant. `appSecret` / `verifyToken` undefined = keep what is stored (the site never re-sends a secret it
 * does not keep). A route id owned by another tenant is refused (same fence as the page).
 */
export async function bizcityPutRoute(
  tenantId: number,
  routeId: string,
  input: { source: "hub" | "own"; appSecret?: string; verifyToken?: string; /** undefined = keep, "" = clear */ relayUrl?: string },
): Promise<"ok" | "taken"> {
  const db = getDb();
  const cur = await db.get<RouteRow>("SELECT * FROM channel_routes WHERE route_id = ?", [routeId]);
  if (cur && Number(cur.tenant_id) !== tenantId) return "taken";
  const secret = input.appSecret !== undefined ? encryptSecret(input.appSecret) : (cur?.app_secret_enc ?? "");
  const verify = input.verifyToken !== undefined ? encryptSecret(input.verifyToken) : (cur?.verify_token_enc ?? "");
  const relay = input.relayUrl !== undefined ? input.relayUrl : (cur?.relay_url ?? "");
  const now = nowIso();
  if (cur) {
    await db.run("UPDATE channel_routes SET source = ?, app_secret_enc = ?, verify_token_enc = ?, relay_url = ?, updated_at = ? WHERE route_id = ? AND tenant_id = ?", [input.source, secret, verify, relay, now, routeId, tenantId]);
  } else {
    await db.run("INSERT INTO channel_routes (route_id, tenant_id, source, app_secret_enc, verify_token_enc, relay_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [routeId, tenantId, input.source, secret, verify, relay, now]);
  }
  return "ok";
}

/**
 * Upsert one page of a tenant. A page already bound to ANOTHER tenant is refused ("taken"), like the Hub registry.
 * `pageToken` undefined = keep the stored token; `null` = clear it.
 */
export async function bizcityPutConnection(
  tenantId: number,
  input: { platform: string; channelRef: string; routeId: string; enabled: boolean; guruId: number; toolsOff: string[] | null; pageToken?: string | null; /** undefined = keep the stored delivery ('graph' for a new row) */ delivery?: "graph" | "composio"; /** [2026-10-18 09:40 PM Johnny Chu - Chu Hoàng Anh] newest proven connection wins: release another tenant's row (caller audits) */ takeover?: boolean },
): Promise<"ok" | "taken"> {
  const db = getDb();
  let cur = await db.get<ConnRow>("SELECT * FROM channel_connections WHERE platform = ? AND channel_ref = ?", [input.platform, input.channelRef]);
  if (cur && Number(cur.tenant_id) !== tenantId) {
    if (!input.takeover) return "taken";
    await db.run("DELETE FROM channel_connections WHERE platform = ? AND channel_ref = ? AND tenant_id = ?", [input.platform, input.channelRef, Number(cur.tenant_id)]);
    cur = undefined; // the old tenant's token / tools / guru are NOT carried over
  }
  const token = input.pageToken === undefined ? (cur?.page_token_enc ?? "") : input.pageToken === null ? "" : encryptSecret(input.pageToken);
  // null = "not configured" (stored as "" -> the preset applies); an array, even empty, is the owner's choice (stored as JSON)
  const tools = input.toolsOff === null ? "" : JSON.stringify([...new Set(input.toolsOff)].filter((x) => /^[a-z0-9_]{1,64}$/.test(x)).slice(0, 200));
  const now = nowIso();
  const delivery = input.delivery ?? (cur?.delivery === "composio" ? "composio" : "graph");
  if (cur) {
    await db.run(
      "UPDATE channel_connections SET route_id = ?, enabled = ?, guru_id = ?, tools_off = ?, page_token_enc = ?, delivery = ?, updated_at = ? WHERE platform = ? AND channel_ref = ? AND tenant_id = ?",
      [input.routeId, input.enabled ? 1 : 0, input.guruId, tools, token, delivery, now, input.platform, input.channelRef, tenantId],
    );
  } else {
    await db.run(
      "INSERT INTO channel_connections (platform, channel_ref, tenant_id, route_id, enabled, guru_id, tools_off, page_token_enc, delivery, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [input.platform, input.channelRef, tenantId, input.routeId, input.enabled ? 1 : 0, input.guruId, tools, token, delivery, now],
    );
  }
  return "ok";
}

/** the server-side proof that Meta reached this cell for the page (throttled by the caller: one cheap UPDATE per accepted message) */
export async function bizcityTouchConnectionIn(platform: string, channelRef: string, at: string): Promise<void> {
  await getDb().run("UPDATE channel_connections SET last_in_at = ? WHERE platform = ? AND channel_ref = ?", [at, platform, channelRef]);
}

export type ChannelRouteView = { route_id: string; source: "hub" | "own"; has_app_secret: boolean; has_verify_token: boolean; callback_path: string };

export async function bizcityListRoutes(tenantId: number): Promise<ChannelRouteView[]> {
  const rows = await getDb().all<RouteRow>("SELECT * FROM channel_routes WHERE tenant_id = ? ORDER BY route_id", [tenantId]);
  return rows.map((r) => {
    const v = toRoute(r);
    return { route_id: v.routeId, source: v.source, has_app_secret: v.appSecret !== "", has_verify_token: v.verifyToken !== "", has_relay: v.relayUrl !== "", callback_path: `/fb-hook/${v.routeId}` };
  });
}

export async function bizcityDeleteConnection(tenantId: number, platform: string, channelRef: string): Promise<boolean> {
  const r = await getDb().run("DELETE FROM channel_connections WHERE platform = ? AND channel_ref = ? AND tenant_id = ?", [platform, channelRef, tenantId]);
  return r.changes > 0;
}

/** What the Hub / site may read back: booleans for secrets, never a value */
export function bizcityConnectionView(c: ChannelConnection): Record<string, unknown> {
  return {
    platform: c.platform,
    channel_ref: c.channelRef,
    route_id: c.routeId,
    enabled: c.enabled,
    guru_id: c.guruId,
    tools_off: c.toolsOff,
    tools_configured: c.toolsConfigured,
    has_page_token: c.pageToken !== "",
    last_in_at: c.lastInAt || null,
  };
}
