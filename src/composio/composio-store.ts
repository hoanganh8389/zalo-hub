// @axis twin-agent-axis@1 surface channel
import { createHash, randomBytes } from "node:crypto";
import { getDb, nowIso } from "../db/index.js";
import type { SqlParam } from "../db/port.js";

/**
 * PHASE-0.113 S113-B2 — the cell's own map of WHO owns WHAT in Composio (migration 042). Every read here is tenant-scoped:
 * a row is returned only when its tenant_id equals the caller's (the tenant always comes from the Hub-signed header or the turn axis).
 * No token, no message content: connections hold ids + status, actions hold the exact args that will run on approval.
 */
// [2026-10-15 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2

export type ComposioConnection = {
  connectedAccountId: string;
  tenantId: number;
  toolkit: string;
  status: string;
  label: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — `user_ref` of the person who owns the login ('' = not assigned: a `user` row without owner is usable by nobody) */
  ownerUserRef: string;
  /** `user` = one person's login · `shop` = the shop's Facebook Page login */
  scope: "user" | "shop";
  /** the Composio user the login was created under (stored, never re-derived: old logins live under bzc_t<tenant>) */
  composioUserId: string;
  /** = the toolkit when this row is the owner's default for it, else null */
  defaultSlot: string | null;
};
export type ComposioPage = {
  pageId: string;
  tenantId: number;
  connectedAccountId: string;
  pageName: string;
  automationMode: "manual" | "assisted" | "auto";
  updatedAt: string;
  /** // [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B3: ISO time of the newest conversation the poller read ("" = polling not started) */
  pollCursor: string;
  lastPollAt: string;
  lastInAt: string;
  pollNote: string;
  /** [2026-10-15 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B14: newest page comment taken ("" = comment polling not started) and the last look */
  commentCursor: string;
  lastCommentAt: string;
  /** [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19: minutes the cell stays out after a person replies in the Page inbox; 0 = the cell default */
  yieldMin: number;
};
export type ComposioActionStatus = "pending" | "sending" | "sent" | "failed" | "rejected" | "expired";
export type ComposioAction = {
  id: string;
  tenantId: number;
  kind: string;
  toolSlug: string;
  connectedAccountId: string;
  pageId: string;
  targetRef: string;
  /** // [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B3: the customer message a draft answers (≤ 500 chars) */
  context: string;
  args: Record<string, unknown>;
  argsHash: string;
  status: ComposioActionStatus;
  requestedBy: string;
  decidedBy: string;
  resultRef: string;
  errorCode: string;
  createdAt: string;
  decidedAt: string;
  /** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — owner of the connection the draft runs on at draft time ('' for a shop / Facebook page draft) · who asked · who decided */
  ownerUserRef: string;
  actorUserRef: string;
  decidedByRef: string;
};

type ConnRow = { connected_account_id: string; tenant_id: number; toolkit: string; status: string; label: string; created_by: string; created_at: string; updated_at: string; owner_user_ref?: string | null; scope?: string | null; composio_user_id?: string | null; default_slot?: string | null };
type PageRow = { page_id: string; tenant_id: number; connected_account_id: string; page_name: string; automation_mode: string; updated_at: string; poll_cursor?: string | null; last_poll_at?: string | null; last_in_at?: string | null; poll_note?: string | null; comment_cursor?: string | null; last_comment_at?: string | null; yield_min?: number | null };
type ActionRow = {
  id: string;
  tenant_id: number;
  kind: string;
  tool_slug: string;
  connected_account_id: string;
  page_id: string;
  target_ref: string;
  context?: string | null;
  args_json: string;
  args_hash: string;
  status: string;
  requested_by: string;
  decided_by: string;
  result_ref: string;
  error_code: string;
  created_at: string;
  decided_at: string;
  owner_user_ref?: string | null;
  actor_user_ref?: string | null;
  decided_by_ref?: string | null;
};

const toConn = (r: ConnRow): ComposioConnection => ({
  connectedAccountId: r.connected_account_id,
  tenantId: Number(r.tenant_id),
  toolkit: r.toolkit,
  status: r.status,
  label: r.label,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ownerUserRef: r.owner_user_ref ?? "",
  scope: r.scope === "shop" ? "shop" : "user",
  composioUserId: r.composio_user_id ?? "",
  defaultSlot: r.default_slot ?? null,
});
const toPage = (r: PageRow): ComposioPage => ({
  pageId: r.page_id,
  tenantId: Number(r.tenant_id),
  connectedAccountId: r.connected_account_id,
  pageName: r.page_name,
  automationMode: r.automation_mode === "assisted" || r.automation_mode === "auto" ? r.automation_mode : "manual",
  updatedAt: r.updated_at,
  pollCursor: r.poll_cursor ?? "",
  lastPollAt: r.last_poll_at ?? "",
  lastInAt: r.last_in_at ?? "",
  pollNote: r.poll_note ?? "",
  commentCursor: r.comment_cursor ?? "",
  lastCommentAt: r.last_comment_at ?? "",
  yieldMin: Number(r.yield_min ?? 0) || 0,
});
function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const toAction = (r: ActionRow): ComposioAction => ({
  id: r.id,
  tenantId: Number(r.tenant_id),
  kind: r.kind,
  toolSlug: r.tool_slug,
  connectedAccountId: r.connected_account_id,
  pageId: r.page_id,
  targetRef: r.target_ref,
  context: r.context ?? "",
  args: parseArgs(r.args_json),
  argsHash: r.args_hash,
  status: r.status as ComposioActionStatus,
  requestedBy: r.requested_by,
  decidedBy: r.decided_by,
  resultRef: r.result_ref,
  errorCode: r.error_code,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
  ownerUserRef: r.owner_user_ref ?? "",
  actorUserRef: r.actor_user_ref ?? "",
  decidedByRef: r.decided_by_ref ?? "",
});

/** sha256 of a canonical (key-sorted) JSON: what the owner approved is byte-for-byte what runs */
export function bizcityArgsHash(args: Record<string, unknown>): string {
  const canon = JSON.stringify(Object.keys(args).sort().reduce<Record<string, unknown>>((o, k) => ((o[k] = args[k]), o), {}));
  return createHash("sha256").update(canon).digest("hex");
}

/* ---------------- connections ---------------- */

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — a refresh (UPDATE) never changes owner / scope / composio_user_id: those are set once, at connect time (or by an admin assign) */
export async function bizcityPutComposioConnection(c: { connectedAccountId: string; tenantId: number; toolkit: string; status: string; label?: string; createdBy?: string; ownerUserRef?: string; scope?: "user" | "shop"; composioUserId?: string }): Promise<"ok" | "taken"> {
  const db = getDb();
  const prev = await db.get<{ tenant_id: number }>("SELECT tenant_id FROM composio_connections WHERE connected_account_id = ?", [c.connectedAccountId]);
  if (prev && Number(prev.tenant_id) !== c.tenantId) return "taken";
  const now = nowIso();
  if (prev) {
    await db.run("UPDATE composio_connections SET status = ?, label = CASE WHEN ? = '' THEN label ELSE ? END, updated_at = ? WHERE connected_account_id = ? AND tenant_id = ?", [
      c.status,
      c.label ?? "",
      c.label ?? "",
      now,
      c.connectedAccountId,
      c.tenantId,
    ]);
  } else {
    await db.run(
      "INSERT INTO composio_connections (connected_account_id, tenant_id, toolkit, status, label, created_by, created_at, updated_at, owner_user_ref, scope, composio_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [c.connectedAccountId, c.tenantId, c.toolkit, c.status, c.label ?? "", c.createdBy ?? "", now, now, c.ownerUserRef ?? "", c.scope ?? (c.toolkit === "facebook" ? "shop" : "user"), c.composioUserId ?? `bzc_t${c.tenantId}`],
    );
  }
  return "ok";
}

export async function bizcityGetComposioConnection(tenantId: number, connectedAccountId: string): Promise<ComposioConnection | null> {
  const r = await getDb().get<ConnRow>("SELECT * FROM composio_connections WHERE connected_account_id = ? AND tenant_id = ?", [connectedAccountId, tenantId]);
  return r ? toConn(r) : null;
}

export async function bizcityListComposioConnections(tenantId: number): Promise<ComposioConnection[]> {
  const rows = await getDb().all<ConnRow>("SELECT * FROM composio_connections WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100", [tenantId]);
  return rows.map(toConn);
}

/**
 * [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — the newest ACTIVE connection of a toolkit. `ownerUserRef` = a person: ONLY that person's own `user` rows. `null` = the pre-049 tenant-wide
 * pick, kept for COMPOSIO_USER_SCOPE=off ONLY (it is what let user B read user A's Gmail).
 */
export async function bizcityNewestActiveConnection(tenantId: number, toolkit: string, ownerUserRef: string | null): Promise<ComposioConnection | null> {
  const r =
    ownerUserRef === null
      ? await getDb().get<ConnRow>("SELECT * FROM composio_connections WHERE tenant_id = ? AND toolkit = ? AND status = 'ACTIVE' ORDER BY updated_at DESC LIMIT 1", [tenantId, toolkit])
      : await getDb().get<ConnRow>("SELECT * FROM composio_connections WHERE tenant_id = ? AND toolkit = ? AND status = 'ACTIVE' AND scope = 'user' AND owner_user_ref = ? ORDER BY updated_at DESC LIMIT 1", [tenantId, toolkit, ownerUserRef]);
  return r ? toConn(r) : null;
}

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — the connections one person owns (`user` scope), newest first */
export async function bizcityListUserConnections(tenantId: number, ownerUserRef: string, toolkit?: string): Promise<ComposioConnection[]> {
  if (ownerUserRef === "") return [];
  const rows = toolkit
    ? await getDb().all<ConnRow>("SELECT * FROM composio_connections WHERE tenant_id = ? AND scope = 'user' AND owner_user_ref = ? AND toolkit = ? ORDER BY created_at DESC LIMIT 100", [tenantId, ownerUserRef, toolkit])
    : await getDb().all<ConnRow>("SELECT * FROM composio_connections WHERE tenant_id = ? AND scope = 'user' AND owner_user_ref = ? ORDER BY created_at DESC LIMIT 100", [tenantId, ownerUserRef]);
  return rows.map(toConn);
}

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — the `composio_user_id` a login was created under ('' = unknown row). Execute / get-account use THIS, never a value derived from the tenant. */
export async function bizcityComposioUserIdOf(tenantId: number, connectedAccountId: string): Promise<string> {
  const r = await getDb().get<{ composio_user_id: string | null }>("SELECT composio_user_id FROM composio_connections WHERE connected_account_id = ? AND tenant_id = ?", [connectedAccountId, tenantId]);
  return r?.composio_user_id ?? "";
}

/**
 * [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — make ONE connection the owner's default for its toolkit: clear the slot of the others, then set this one, in one transaction
 * (the unique index (tenant, owner, default_slot) refuses a second default even under a race). false = not this owner's `user` row.
 */
export async function bizcitySetDefaultConnection(tenantId: number, ownerUserRef: string, connectedAccountId: string): Promise<boolean> {
  if (ownerUserRef === "") return false;
  return getDb().withTx(async (tx) => {
    const row = await tx.get<ConnRow>("SELECT * FROM composio_connections WHERE connected_account_id = ? AND tenant_id = ? AND scope = 'user' AND owner_user_ref = ?", [connectedAccountId, tenantId, ownerUserRef]);
    if (!row) return false;
    await tx.run("UPDATE composio_connections SET default_slot = NULL WHERE tenant_id = ? AND owner_user_ref = ? AND toolkit = ? AND default_slot IS NOT NULL", [tenantId, ownerUserRef, row.toolkit]);
    await tx.run("UPDATE composio_connections SET default_slot = ?, updated_at = ? WHERE connected_account_id = ? AND tenant_id = ?", [row.toolkit, nowIso(), connectedAccountId, tenantId]);
    return true;
  });
}

/** the owner has NO default for this toolkit yet ⇒ the newest ACTIVE one becomes it (called after connect / refresh / delete) */
export async function bizcityEnsureDefaultConnection(tenantId: number, ownerUserRef: string, toolkit: string): Promise<string | null> {
  if (ownerUserRef === "") return null;
  const has = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM composio_connections WHERE tenant_id = ? AND owner_user_ref = ? AND toolkit = ? AND status = 'ACTIVE' AND default_slot IS NOT NULL", [tenantId, ownerUserRef, toolkit]);
  if (Number(has?.n ?? 0) > 0) return null;
  const next = await bizcityNewestActiveConnection(tenantId, toolkit, ownerUserRef);
  if (!next) return null;
  return (await bizcitySetDefaultConnection(tenantId, ownerUserRef, next.connectedAccountId)) ? next.connectedAccountId : null;
}

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — an admin gives an UNASSIGNED `user` row (made before 049) to a person. Never reassigns a row that already has an owner. */
export async function bizcityAssignConnectionOwner(tenantId: number, connectedAccountId: string, ownerUserRef: string): Promise<boolean> {
  if (ownerUserRef === "") return false;
  const r = await getDb().run("UPDATE composio_connections SET owner_user_ref = ?, updated_at = ? WHERE connected_account_id = ? AND tenant_id = ? AND scope = 'user' AND owner_user_ref = ''", [ownerUserRef, nowIso(), connectedAccountId, tenantId]);
  return r.changes === 1;
}

/** returns the connection that became the owner's default because the deleted one was it (null = nothing moved) */
export async function bizcityDeleteComposioConnection(tenantId: number, connectedAccountId: string): Promise<{ defaultMovedTo: string | null }> {
  const db = getDb();
  const gone = await db.get<ConnRow>("SELECT * FROM composio_connections WHERE connected_account_id = ? AND tenant_id = ?", [connectedAccountId, tenantId]);
  await db.run("DELETE FROM composio_pages WHERE tenant_id = ? AND connected_account_id = ?", [tenantId, connectedAccountId]);
  await db.run("UPDATE composio_actions SET status = 'expired', decided_at = ? WHERE tenant_id = ? AND connected_account_id = ? AND status = 'pending'", [nowIso(), tenantId, connectedAccountId]);
  await db.run("DELETE FROM composio_connections WHERE tenant_id = ? AND connected_account_id = ?", [tenantId, connectedAccountId]);
  const moved = gone && gone.default_slot && gone.owner_user_ref ? await bizcityEnsureDefaultConnection(tenantId, gone.owner_user_ref, gone.toolkit) : null;
  return { defaultMovedTo: moved };
}

/* ---------------- pages ---------------- */

export async function bizcityGetComposioPage(tenantId: number, pageId: string): Promise<ComposioPage | null> {
  const r = await getDb().get<PageRow>("SELECT * FROM composio_pages WHERE page_id = ? AND tenant_id = ?", [pageId, tenantId]);
  return r ? toPage(r) : null;
}

export async function bizcityListComposioPages(tenantId: number): Promise<ComposioPage[]> {
  const rows = await getDb().all<PageRow>("SELECT * FROM composio_pages WHERE tenant_id = ? ORDER BY page_name LIMIT 200", [tenantId]);
  return rows.map(toPage);
}

/**
 * One page belongs to ONE tenant: a page already selected by another tenant is "taken" (409), never silently moved.
 * [2026-10-18 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 — `takeover`: the NEWEST successful connection wins (owner, same rule as Zalo R-ZP-DUP v2): the caller has just
 * proved with Facebook that THIS login manages the page ⇒ the other tenant's stale row is released (returned so the caller can audit it). Never used without that proof.
 */
export async function bizcityPutComposioPage(p: { pageId: string; tenantId: number; connectedAccountId: string; pageName: string; takeover?: boolean }): Promise<"ok" | "taken" | { tookOverFrom: number }> {
  const db = getDb();
  const prev = await db.get<{ tenant_id: number }>("SELECT tenant_id FROM composio_pages WHERE page_id = ?", [p.pageId]);
  let tookOverFrom = 0;
  if (prev && Number(prev.tenant_id) !== p.tenantId) {
    if (!p.takeover) return "taken";
    tookOverFrom = Number(prev.tenant_id);
    await db.run("DELETE FROM composio_pages WHERE page_id = ? AND tenant_id = ?", [p.pageId, tookOverFrom]);
  }
  const res = await putComposioPageRow(p, tookOverFrom > 0 ? null : prev);
  return tookOverFrom > 0 && res === "ok" ? { tookOverFrom } : res;
}

async function putComposioPageRow(p: { pageId: string; tenantId: number; connectedAccountId: string; pageName: string }, prev: { tenant_id: number } | null | undefined): Promise<"ok"> {
  const db = getDb();
  const now = nowIso();
  if (prev) {
    await db.run("UPDATE composio_pages SET connected_account_id = ?, page_name = ?, updated_at = ? WHERE page_id = ? AND tenant_id = ?", [p.connectedAccountId, p.pageName, now, p.pageId, p.tenantId]);
  } else {
    await db.run("INSERT INTO composio_pages (page_id, tenant_id, connected_account_id, page_name, automation_mode, updated_at) VALUES (?, ?, ?, ?, 'manual', ?)", [
      p.pageId,
      p.tenantId,
      p.connectedAccountId,
      p.pageName,
      now,
    ]);
  }
  return "ok";
}

export async function bizcityDeleteComposioPage(tenantId: number, pageId: string): Promise<void> {
  await getDb().run("DELETE FROM composio_pages WHERE tenant_id = ? AND page_id = ?", [tenantId, pageId]);
}

/* ---------------- actions (draft -> approve -> send, the audit trail of every write) ---------------- */

export const ACTION_PENDING_MAX = 200; // per tenant, a runaway agent cannot fill the queue
export const ACTION_PENDING_TTL_MS = 7 * 24 * 3600_000; // a draft nobody looked at in 7 days is stale (Meta's HUMAN_AGENT window)

export async function bizcityCountPendingActions(tenantId: number): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM composio_actions WHERE tenant_id = ? AND status = 'pending'", [tenantId]);
  return Number(r?.n ?? 0);
}

export async function bizcityCountSentSince(tenantId: number, sinceIso: string): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM composio_actions WHERE tenant_id = ? AND status IN ('sent','sending') AND decided_at >= ?", [tenantId, sinceIso]);
  return Number(r?.n ?? 0);
}

export async function bizcityInsertComposioAction(a: { tenantId: number; kind: string; toolSlug: string; connectedAccountId: string; pageId: string; targetRef: string; args: Record<string, unknown>; requestedBy: string; context?: string; ownerUserRef?: string; actorUserRef?: string }): Promise<ComposioAction> {
  const id = `act_${randomBytes(12).toString("base64url")}`;
  const now = nowIso();
  const argsJson = JSON.stringify(a.args);
  await getDb().run(
    "INSERT INTO composio_actions (id, tenant_id, kind, tool_slug, connected_account_id, page_id, target_ref, context, args_json, args_hash, status, requested_by, created_at, owner_user_ref, actor_user_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
    [id, a.tenantId, a.kind, a.toolSlug, a.connectedAccountId, a.pageId, a.targetRef.slice(0, 191), (a.context ?? "").slice(0, 500), argsJson, bizcityArgsHash(a.args), a.requestedBy.slice(0, 64), now, a.ownerUserRef ?? "", a.actorUserRef ?? ""],
  );
  return (await bizcityGetComposioAction(a.tenantId, id)) as ComposioAction;
}

export async function bizcityGetComposioAction(tenantId: number, id: string): Promise<ComposioAction | null> {
  const r = await getDb().get<ActionRow>("SELECT * FROM composio_actions WHERE id = ? AND tenant_id = ?", [id, tenantId]);
  return r ? toAction(r) : null;
}

export async function bizcityListComposioActions(tenantId: number, status: ComposioActionStatus | "", limit: number): Promise<ComposioAction[]> {
  const lim = Math.min(200, Math.max(1, Math.trunc(limit) || 50));
  const rows = status
    ? await getDb().all<ActionRow>("SELECT * FROM composio_actions WHERE tenant_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?", [tenantId, status, lim])
    : await getDb().all<ActionRow>("SELECT * FROM composio_actions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?", [tenantId, lim]);
  return rows.map(toAction);
}

/**
 * Atomic claim pending -> sending (the ONE place that decides a write runs). Optional edited args replace the draft (the owner
 * corrected the text); the hash is recomputed so the trail shows what really ran. Returns false when another click won the race,
 * the row was already decided, or it is stale — a sent action can therefore never be sent twice.
 */
export async function bizcityClaimComposioAction(tenantId: number, id: string, decidedBy: string, editedArgs: Record<string, unknown> | null, nowMs: number = Date.now(), decidedByRef = ""): Promise<boolean> {
  const db = getDb();
  const staleBefore = new Date(nowMs - ACTION_PENDING_TTL_MS).toISOString();
  await db.run("UPDATE composio_actions SET status = 'expired', decided_at = ? WHERE tenant_id = ? AND id = ? AND status = 'pending' AND created_at < ?", [nowIso(), tenantId, id, staleBefore]);
  const sets = editedArgs ? ", args_json = ?, args_hash = ?" : "";
  const params: SqlParam[] = [decidedBy.slice(0, 64), decidedByRef, nowIso()];
  if (editedArgs) params.push(JSON.stringify(editedArgs), bizcityArgsHash(editedArgs));
  params.push(tenantId, id);
  const r = await db.run(`UPDATE composio_actions SET status = 'sending', decided_by = ?, decided_by_ref = ?, decided_at = ?${sets} WHERE tenant_id = ? AND id = ? AND status = 'pending'`, params);
  return r.changes === 1;
}

export async function bizcityFinishComposioAction(tenantId: number, id: string, outcome: { status: "sent" | "failed"; resultRef?: string; errorCode?: string }): Promise<void> {
  await getDb().run("UPDATE composio_actions SET status = ?, result_ref = ?, error_code = ? WHERE tenant_id = ? AND id = ? AND status = 'sending'", [
    outcome.status,
    (outcome.resultRef ?? "").slice(0, 191),
    (outcome.errorCode ?? "").slice(0, 40),
    tenantId,
    id,
  ]);
}

export async function bizcityRejectComposioAction(tenantId: number, id: string, decidedBy: string): Promise<boolean> {
  const r = await getDb().run("UPDATE composio_actions SET status = 'rejected', decided_by = ?, decided_at = ? WHERE tenant_id = ? AND id = ? AND status = 'pending'", [decidedBy.slice(0, 64), nowIso(), tenantId, id]);
  return r.changes === 1;
}

/* ---------------- [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B3 auto-reply: page mode + poll state ---------------- */

/** switch the mode of ONE page of the tenant; `cursor` undefined = keep, "" = clear, ISO = set (a switch ON starts the cursor at NOW so old history is never answered) */
export async function bizcitySetComposioPageMode(tenantId: number, pageId: string, mode: "manual" | "assisted" | "auto", cursor?: string): Promise<boolean> {
  const params: SqlParam[] = [mode, nowIso()];
  let sets = "automation_mode = ?, updated_at = ?";
  if (cursor !== undefined) {
    sets += ", poll_cursor = ?, comment_cursor = ?"; // [2026-10-15 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B16: messages and comments start from the same moment
    params.push(cursor, cursor);
  }
  if (mode === "manual") sets += ", poll_note = ''";
  params.push(tenantId, pageId);
  const r = await getDb().run(`UPDATE composio_pages SET ${sets} WHERE tenant_id = ? AND page_id = ?`, params);
  return r.changes > 0;
}

/** every page the poller has to look at (assisted | auto), across tenants — the poller then checks the page's connection row */
export async function bizcityListPollablePages(): Promise<ComposioPage[]> {
  const rows = await getDb().all<PageRow>("SELECT * FROM composio_pages WHERE automation_mode IN ('assisted', 'auto') ORDER BY page_id LIMIT 500");
  return rows.map(toPage);
}

export async function bizcityRecordPoll(tenantId: number, pageId: string, s: { cursor?: string; note: string; sawCustomer?: boolean }): Promise<void> {
  const now = nowIso();
  const params: SqlParam[] = [now, s.note.slice(0, 60)];
  let sets = "last_poll_at = ?, poll_note = ?";
  if (s.cursor !== undefined) {
    sets += ", poll_cursor = ?";
    params.push(s.cursor);
  }
  if (s.sawCustomer) {
    sets += ", last_in_at = ?";
    params.push(now);
  }
  params.push(tenantId, pageId);
  await getDb().run(`UPDATE composio_pages SET ${sets} WHERE tenant_id = ? AND page_id = ?`, params);
}

/** true when this Messenger message id is one the CELL sent (an approved or auto reply) — so a human reply is told apart from ours */
export async function bizcityIsOurMessage(tenantId: number, mid: string): Promise<boolean> {
  if (!mid) return false;
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM composio_actions WHERE tenant_id = ? AND result_ref = ? AND status = 'sent'", [tenantId, mid]);
  return Number(r?.n ?? 0) > 0;
}

/** polls the tenant has already cost today (UTC): the daily cap of the poller */
export async function bizcityCountPollsSince(tenantId: number, sinceIso: string): Promise<number> {
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM tool_usage WHERE tenant_id = ? AND tool = 'connected_apps_poll' AND created_at >= ?", [tenantId, sinceIso]);
  return Number(r?.n ?? 0);
}

/** [2026-10-15 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B14: where the comment poller stands for ONE page (cursor undefined = keep) */
export async function bizcityRecordCommentPoll(tenantId: number, pageId: string, s: { cursor?: string }): Promise<void> {
  const params: SqlParam[] = [nowIso()];
  let sets = "last_comment_at = ?";
  if (s.cursor !== undefined) {
    sets += ", comment_cursor = ?";
    params.push(s.cursor);
  }
  params.push(tenantId, pageId);
  await getDb().run(`UPDATE composio_pages SET ${sets} WHERE tenant_id = ? AND page_id = ?`, params);
}

/** [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19: the owner's "nhường người" minutes for ONE page (0 = back to the cell default) */
export async function bizcitySetComposioPageYield(tenantId: number, pageId: string, minutes: number): Promise<boolean> {
  const r = await getDb().run("UPDATE composio_pages SET yield_min = ?, updated_at = ? WHERE tenant_id = ? AND page_id = ?", [Math.max(0, Math.trunc(minutes)), nowIso(), tenantId, pageId]);
  return r.changes > 0;
}
