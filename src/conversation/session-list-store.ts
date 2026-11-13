import { ledgerTotalsByTenant, type LedgerTotals } from "../brain-core/ledger/ledger-read.js"; // [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — ledger columns
import { getDb } from "../db/index.js";
import type { SqlParam } from "../db/port.js";
import { platformGroup, platformsOfGroup, tenantIdFromQuery, type PlatformGroup } from "../server/client-ref.js";

/**
 * PHASE-0.91 doc 81 SS-B - read model of the Sessions page, tree Client › platform group › channel › session
 * (R-CLIENT-TREE). Read-only; every page is a FIXED number of queries (never one per row). Content redaction is the
 * route's job (tenant-redact.ts) - this store returns ids and numbers only, plus display_name for cell-local rows.
 */

export type SessionFilter = {
  /** ISO lower bound on last_message_at (range: today / 7d / 30d) */
  since: string;
  now: string;
  tenantId?: number | null;
  channelRef?: string;
  group?: string;
  /** owner_agent = owner + staff (R-AP-1), customer */
  role?: "owner_agent" | "customer" | "";
  type?: "direct" | "group" | "";
  bot?: "on" | "off" | "paused" | "error" | "";
  attention?: boolean;
  q?: string;
  /** set by resolveSearch(): clients matching `q` (key, domain, number label); null = fall back to id prefixes */
  searchTenantIds?: number[] | null;
};

/**
 * Resolve the search box ONCE on the two small tables (tenants, accounts) - bench 2026-10-04: an OR of sub-queries over
 * 200k threads cost 415 ms p95; a tenant_id IN (…) filter uses the index. `k-37` / domain / phone label ⇒ client ids.
 */
export async function resolveSearchTenants(q: string | undefined): Promise<number[] | null> {
  const s = (q ?? "").trim();
  if (!s) return null;
  const key = tenantIdFromQuery(s);
  if (key !== null) return [key];
  const compact = escLike(s.replace(/\s+/g, ""));
  const db = getDb();
  const a = await db.all<{ id: number }>(`SELECT key_id AS id FROM tenants WHERE callback_url LIKE ? ${LIKE_ESCAPE}`, [`%${escLike(s)}%`]);
  const b = await db.all<{ id: number }>(
    `SELECT DISTINCT tenant_id AS id FROM accounts WHERE REPLACE(label, ' ', '') LIKE ? ${LIKE_ESCAPE} OR id LIKE ? ${LIKE_ESCAPE}`,
    [`${compact}%`, `${compact}%`],
  );
  const ids = [...new Set([...a, ...b].map((r) => Number(r.id)))];
  return ids.length ? ids : null;
}

/** Filter with its search resolved (routes and the bench call this before any list query) */
export async function withSearch<T extends { q?: string }>(f: T): Promise<T & { searchTenantIds: number[] | null }> {
  return { ...f, searchTenantIds: await resolveSearchTenants(f.q) };
}

/** LIKE escape with `!` - a backslash literal is not portable (MySQL treats `'\'` as an escape inside the string) */
export const LIKE_ESCAPE = "ESCAPE '!'";
export const escLike = (s: string) => s.replace(/[!%_]/g, (c) => `!${c}`);

/** WHERE shared by every query (prefix searches only - indexes stay usable) */
export function sessionWhere(f: SessionFilter, alias = ""): { sql: string; params: SqlParam[] } {
  const a = alias ? `${alias}.` : "";
  const parts: string[] = [`${a}last_message_at >= ?`];
  const params: SqlParam[] = [f.since];
  if (f.tenantId !== undefined && f.tenantId !== null) {
    parts.push(`${a}tenant_id = ?`);
    params.push(f.tenantId);
  }
  if (f.channelRef) {
    parts.push(`${a}channel_ref = ?`);
    params.push(f.channelRef);
  }
  const platforms = platformsOfGroup(f.group);
  if (platforms) {
    if (platforms.length === 0) parts.push("1 = 0");
    else {
      parts.push(`${a}platform IN (${platforms.map(() => "?").join(",")})`);
      params.push(...platforms);
    }
  }
  if (f.role === "owner_agent") parts.push(`${a}role IN ('owner','staff')`);
  if (f.role === "customer") parts.push(`${a}role = 'customer'`);
  if (f.type === "group") parts.push(`${a}thread_type = 1`);
  if (f.type === "direct") parts.push(`${a}thread_type <> 1`);
  if (f.bot === "on") {
    parts.push(`${a}bot_enabled = 1 AND (${a}paused_until IS NULL OR ${a}paused_until <= ?)`);
    params.push(f.now);
  }
  if (f.bot === "off") parts.push(`${a}bot_enabled = 0`);
  if (f.bot === "paused") {
    parts.push(`${a}paused_until > ?`);
    params.push(f.now);
  }
  if (f.bot === "error" || f.attention) parts.push(`${a}last_turn_status IN ('error','blocked')`);
  const q = (f.q ?? "").trim();
  if (q) {
    if (f.searchTenantIds && f.searchTenantIds.length) {
      parts.push(`${a}tenant_id IN (${f.searchTenantIds.map(() => "?").join(",")})`);
      params.push(...f.searchTenantIds);
    } else {
      // no client matched: a thread id / page id prefix (rare - ops pasting an id from a report)
      const compact = escLike(q.replace(/\s+/g, ""));
      const or = [`${a}channel_ref LIKE ? ${LIKE_ESCAPE}`, `${a}thread_id LIKE ? ${LIKE_ESCAPE}`];
      params.push(`${compact}%`, `${compact}%`);
      if (f.tenantId) {
        or.push(`${a}display_name LIKE ? ${LIKE_ESCAPE}`);
        params.push(`%${escLike(q)}%`);
      }
      parts.push(`(${or.join(" OR ")})`);
    }
  }
  return { sql: parts.join(" AND "), params };
}

export type SessionsSummary = {
  active: number;
  clients: number;
  channels: number;
  turns: number;
  tokens: number;
  errorTurns: number;
  topTenTokenShare: number;
  attention: { failedTurns: number; paused: number; aiDisabledAccounts: number };
  byGroup: Record<string, number>;
};

export async function sessionsSummary(f: SessionFilter): Promise<SessionsSummary> {
  const db = getDb();
  const w = sessionWhere(f);
  // Each count walks an index in its own order, no sort of the range (bench 2026-10-04, 200k threads: one GROUP BY over
  // three text columns cost 749 ms p95, a COUNT(DISTINCT a || b) 351 ms):
  //   (tenant_id, platform, last_message_at)    ⇒ counts by platform + clients
  //   (tenant_id, channel_ref, last_message_at) ⇒ distinct channels
  //   (last_turn_status, tenant_id)             ⇒ failed turns (few rows)
  const byTenantPlatform = await db.all<{ tenant_id: number; platform: string; n: number }>(
    `SELECT tenant_id, platform, COUNT(*) AS n FROM threads WHERE ${w.sql} GROUP BY tenant_id, platform`,
    w.params,
  );
  const ch = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM (SELECT DISTINCT tenant_id, channel_ref FROM threads WHERE ${w.sql}) x`, w.params);
  const fl = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM threads WHERE last_turn_status IN ('error','blocked') AND ${w.sql}`, w.params);
  const pz = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM threads WHERE paused_until > ? AND ${w.sql}`, [f.now, ...w.params]);
  const byGroup: Record<string, number> = {};
  const clients = new Set<number>();
  let active = 0;
  for (const r of byTenantPlatform) {
    const g = platformGroup(r.platform);
    byGroup[g] = (byGroup[g] ?? 0) + Number(r.n);
    active += Number(r.n);
    clients.add(Number(r.tenant_id));
  }
  const channels = { size: Number(ch?.n ?? 0) };
  const failed = Number(fl?.n ?? 0);
  const paused = Number(pz?.n ?? 0);
  const perTenant = await db.all<{ tenant_id: number; turns: number; tokens: number }>(
    `SELECT tenant_id, COUNT(*) AS turns, COALESCE(SUM(total_tokens), 0) AS tokens FROM agent_turns WHERE created_at >= ?${f.tenantId ? " AND tenant_id = ?" : ""} GROUP BY tenant_id`,
    f.tenantId ? [f.since, f.tenantId] : [f.since],
  );
  const tokensSorted = perTenant.map((r) => Number(r.tokens)).sort((x, y) => y - x);
  const tokens = tokensSorted.reduce((s2, n) => s2 + n, 0);
  const top = tokensSorted.slice(0, 10).reduce((s2, n) => s2 + n, 0);
  const ai = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM accounts WHERE ai_enabled = 0${f.tenantId ? " AND tenant_id = ?" : ""}`,
    f.tenantId ? [f.tenantId] : [],
  );
  return {
    active,
    clients: clients.size,
    channels: channels.size,
    turns: perTenant.reduce((s2, r) => s2 + Number(r.turns), 0),
    tokens,
    errorTurns: failed,
    topTenTokenShare: tokens > 0 ? Math.round((top / tokens) * 1000) / 10 : 0,
    attention: { failedTurns: failed, paused, aiDisabledAccounts: Number(ai?.n ?? 0) },
    byGroup,
  };
}

export type TenantSessionRow = { tenantId: number; channels: number; sessions: number; messages: number; tokens: number; lastAt: string | null; attention: number; /** [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — sổ cái trong cửa sổ: tính phí, giá vốn, doanh thu */ ledger: { billedTokens: number; costUsd: number; revenueUsd: number } | null };

export async function sessionTenants(f: SessionFilter, page: number, pageSize = 25, sort: "last" | "messages" | "sessions" = "last"): Promise<{ items: TenantSessionRow[]; hasMore: boolean }> {
  const db = getDb();
  const w = sessionWhere(f);
  const order = sort === "messages" ? "messages DESC" : sort === "sessions" ? "sessions DESC" : "last_at DESC";
  const rows = await db.all<{ tenant_id: number; channels: number; sessions: number; messages: number; last_at: string | null; attention: number }>(
    `SELECT tenant_id,
            COUNT(DISTINCT channel_ref) AS channels, COUNT(*) AS sessions, COALESCE(SUM(message_count), 0) AS messages,
            MAX(last_message_at) AS last_at,
            SUM(CASE WHEN last_turn_status IN ('error','blocked') THEN 1 ELSE 0 END) AS attention
       FROM threads WHERE ${w.sql}
      GROUP BY tenant_id ORDER BY ${order}, tenant_id LIMIT ? OFFSET ?`,
    [...w.params, pageSize + 1, page * pageSize],
  );
  const pageRows = rows.slice(0, pageSize);
  const ids = pageRows.map((r) => Number(r.tenant_id));
  const tokens = new Map<number, number>();
  if (ids.length) {
    const t = await db.all<{ tenant_id: number; tokens: number }>(
      `SELECT tenant_id, COALESCE(SUM(total_tokens), 0) AS tokens FROM agent_turns WHERE created_at >= ? AND tenant_id IN (${ids.map(() => "?").join(",")}) GROUP BY tenant_id`,
      [f.since, ...ids],
    );
    for (const r of t) tokens.set(Number(r.tenant_id), Number(r.tokens));
  }
  // [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — cột tính phí / giá vốn / doanh thu theo client (một câu cho cả trang)
  const ledgerMap = await ledgerTotalsByTenant(f.since, ids);
  const ledgerOf = (l: LedgerTotals | undefined) => (l ? { billedTokens: l.billed_tokens, costUsd: l.cost_usd, revenueUsd: l.revenue_usd } : null);
  return {
    items: pageRows.map((r) => ({
      tenantId: Number(r.tenant_id),
      channels: Number(r.channels),
      sessions: Number(r.sessions),
      messages: Number(r.messages),
      tokens: tokens.get(Number(r.tenant_id)) ?? 0,
      lastAt: r.last_at,
      attention: Number(r.attention),
      ledger: ledgerOf(ledgerMap.get(Number(r.tenant_id))),
    })),
    hasMore: rows.length > pageSize,
  };
}

export type SessionChannelRow = {
  group: PlatformGroup;
  platforms: string[];
  channelRef: string;
  accountIds: string[];
  sessions: number;
  messages: number;
  lastAt: string | null;
  attention: number;
};

/** Channels of one tenant; Messenger + comments of the same page (same channel_ref) are ONE row (R-CT-4) */
export async function sessionChannels(f: SessionFilter & { tenantId: number }): Promise<SessionChannelRow[]> {
  const w = sessionWhere(f);
  const rows = await getDb().all<{ platform: string; channel_ref: string; account_id: string; sessions: number; messages: number; last_at: string | null; attention: number }>(
    `SELECT platform, channel_ref, account_id, COUNT(*) AS sessions, COALESCE(SUM(message_count), 0) AS messages, MAX(last_message_at) AS last_at,
            SUM(CASE WHEN last_turn_status IN ('error','blocked') THEN 1 ELSE 0 END) AS attention
       FROM threads WHERE ${w.sql} GROUP BY platform, channel_ref, account_id`,
    w.params,
  );
  const byKey = new Map<string, SessionChannelRow>();
  for (const r of rows) {
    const group = platformGroup(r.platform);
    const ref = r.channel_ref || r.account_id;
    const key = `${group}|${ref}`;
    const cur = byKey.get(key) ?? { group, platforms: [], channelRef: ref, accountIds: [], sessions: 0, messages: 0, lastAt: null, attention: 0 };
    if (!cur.platforms.includes(r.platform)) cur.platforms.push(r.platform);
    if (!cur.accountIds.includes(r.account_id)) cur.accountIds.push(r.account_id);
    cur.sessions += Number(r.sessions);
    cur.messages += Number(r.messages);
    cur.attention += Number(r.attention);
    if (r.last_at && (!cur.lastAt || r.last_at > cur.lastAt)) cur.lastAt = r.last_at;
    byKey.set(key, cur);
  }
  return [...byKey.values()].sort((x, y) => (y.lastAt ?? "").localeCompare(x.lastAt ?? ""));
}

export type SessionRow = {
  accountId: string;
  threadId: string;
  threadType: number;
  platform: string;
  role: string;
  displayName: string;
  messageCount: number;
  lastMessageAt: string | null;
  lastTurnStatus: string | null;
  botEnabled: boolean;
  pausedUntil: string | null;
  turns: number;
  tokens: number;
};

/** Sessions of one channel, newest first; usage of the whole page in ONE grouped query */
export async function sessionList(f: SessionFilter & { tenantId: number; channelRef: string }, page: number, pageSize = 50): Promise<{ items: SessionRow[]; hasMore: boolean }> {
  const db = getDb();
  const w = sessionWhere(f);
  const rows = await db.all<{
    account_id: string; thread_id: string; thread_type: number; platform: string; role: string; display_name: string;
    message_count: number; last_message_at: string | null; last_turn_status: string | null; bot_enabled: number; paused_until: string | null;
  }>(
    `SELECT account_id, thread_id, thread_type, platform, role, display_name, message_count, last_message_at, last_turn_status, bot_enabled, paused_until
       FROM threads WHERE ${w.sql} ORDER BY last_message_at DESC LIMIT ? OFFSET ?`,
    [...w.params, pageSize + 1, page * pageSize],
  );
  const pageRows = rows.slice(0, pageSize);
  const usage = new Map<string, { turns: number; tokens: number }>();
  if (pageRows.length) {
    const accs = [...new Set(pageRows.map((r) => r.account_id))];
    const ths = [...new Set(pageRows.map((r) => r.thread_id))];
    const u = await db.all<{ account_id: string; thread_id: string; turns: number; tokens: number }>(
      `SELECT account_id, thread_id, COUNT(*) AS turns, COALESCE(SUM(total_tokens), 0) AS tokens FROM agent_turns
        WHERE account_id IN (${accs.map(() => "?").join(",")}) AND thread_id IN (${ths.map(() => "?").join(",")})
        GROUP BY account_id, thread_id`,
      [...accs, ...ths],
    );
    for (const r of u) usage.set(`${r.account_id}:${r.thread_id}`, { turns: Number(r.turns), tokens: Number(r.tokens) });
  }
  return {
    items: pageRows.map((r) => ({
      accountId: r.account_id,
      threadId: r.thread_id,
      threadType: Number(r.thread_type),
      platform: r.platform,
      role: r.role,
      displayName: r.display_name,
      messageCount: Number(r.message_count),
      lastMessageAt: r.last_message_at,
      lastTurnStatus: r.last_turn_status,
      botEnabled: Number(r.bot_enabled) === 1,
      pausedUntil: r.paused_until,
      turns: usage.get(`${r.account_id}:${r.thread_id}`)?.turns ?? 0,
      tokens: usage.get(`${r.account_id}:${r.thread_id}`)?.tokens ?? 0,
    })),
    hasMore: rows.length > pageSize,
  };
}
