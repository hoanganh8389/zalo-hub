import { getDb } from "../db/index.js";
import type { SqlParam } from "../db/port.js";
import { escLike, LIKE_ESCAPE } from "../conversation/session-list-store.js";
import { platformGroup, platformsOfGroup, type PlatformGroup } from "../server/client-ref.js";
import { mapRow, type ScheduledJob, type ScheduledJobRow } from "./scheduled-job-record.js";

/**
 * PHASE-0.91 doc 61 SP-B - read model of the Lịch hẹn page, tree Client › platform group › channel › job (R-CLIENT-TREE).
 * A job is grouped under its TARGET channel when it acts on another one (a fanpage post series), else under its own
 * account (`effective` columns). Read-only, a fixed number of queries per page.
 */

export type JobStatusFilter = "attention" | "soon" | "active" | "off" | "done" | "";

export type JobFilter = {
  now: string;
  status?: JobStatusFilter;
  tenantId?: number | null;
  channelRef?: string;
  group?: string;
  kind?: "message" | "agent" | "";
  /** [from, to) ISO window on next_run_at (a bar of the 24-hour chart) */
  window?: { from: string; to: string } | null;
  q?: string;
  /** set by withSearch() (session-list-store): clients matching `q`; null = fall back to job / channel id prefixes */
  searchTenantIds?: number[] | null;
};

const EFF_PLATFORM = "COALESCE(target_platform, platform)";
const EFF_CHANNEL = "COALESCE(target_channel_ref, channel_ref)";

export function jobWhere(f: JobFilter): { sql: string; params: SqlParam[] } {
  const parts: string[] = ["1 = 1"];
  const params: SqlParam[] = [];
  const soon = new Date(Date.parse(f.now) + 60 * 60_000).toISOString();
  switch (f.status) {
    case "attention":
      parts.push("enabled = 1 AND last_status IN ('error','blocked')");
      break;
    case "soon":
      parts.push("enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?");
      params.push(soon);
      break;
    case "active":
      parts.push("enabled = 1");
      break;
    case "off":
      parts.push("enabled = 0 AND next_run_at IS NOT NULL");
      break;
    case "done":
      parts.push("enabled = 0 AND next_run_at IS NULL AND run_count > 0");
      break;
  }
  if (f.tenantId !== undefined && f.tenantId !== null) {
    parts.push("tenant_id = ?");
    params.push(f.tenantId);
  }
  if (f.channelRef) {
    parts.push(`${EFF_CHANNEL} = ?`);
    params.push(f.channelRef);
  }
  const platforms = platformsOfGroup(f.group);
  if (platforms) {
    if (platforms.length === 0) parts.push("1 = 0");
    else {
      parts.push(`${EFF_PLATFORM} IN (${platforms.map(() => "?").join(",")})`);
      params.push(...platforms);
    }
  }
  if (f.kind) {
    parts.push("kind = ?");
    params.push(f.kind);
  }
  if (f.window) {
    parts.push("enabled = 1 AND next_run_at >= ? AND next_run_at < ?");
    params.push(f.window.from, f.window.to);
  }
  const q = (f.q ?? "").trim();
  if (q) {
    if (f.searchTenantIds && f.searchTenantIds.length) {
      // client resolved once on the small tables (resolveSearchTenants) - uses the tenant index
      parts.push(`tenant_id IN (${f.searchTenantIds.map(() => "?").join(",")})`);
      params.push(...f.searchTenantIds);
    } else {
      // no client matched: a job id (#a1b2, the 4 last characters shown in the UI) or a channel id prefix
      const compact = escLike(q.replace(/^#/, "").replace(/\s+/g, ""));
      parts.push(`(id LIKE ? ${LIKE_ESCAPE} OR id LIKE ? ${LIKE_ESCAPE} OR ${EFF_CHANNEL} LIKE ? ${LIKE_ESCAPE})`);
      params.push(`${compact}%`, `%${compact}`, `${compact}%`);
    }
  }
  return { sql: parts.join(" AND "), params };
}

/** Worst state of a group of jobs, from SUMs (blocked > error > skipped > ok) */
export function worstOf(r: { blocked: number; failed: number; skipped: number }): "blocked" | "error" | "skipped" | "ok" {
  if (Number(r.blocked) > 0) return "blocked";
  if (Number(r.failed) > 0) return "error";
  if (Number(r.skipped) > 0) return "skipped";
  return "ok";
}

const STATE_SUMS = `SUM(CASE WHEN enabled = 1 AND last_status = 'blocked' THEN 1 ELSE 0 END) AS blocked,
  SUM(CASE WHEN enabled = 1 AND last_status = 'error' THEN 1 ELSE 0 END) AS failed,
  SUM(CASE WHEN enabled = 1 AND last_status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
  SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled_n,
  MIN(CASE WHEN enabled = 1 THEN next_run_at END) AS next_at,
  MAX(last_run_at) AS last_at`;

type StateRow = { blocked: number; failed: number; skipped: number; enabled_n: number; next_at: string | null; last_at: string | null };

export type ScheduleSummary = {
  active: number;
  dueIn60: number;
  attention: { error: number; blocked: number };
  done24h: number;
  okRate24h: number | null;
  /** 24 buckets, index = hour of day in the bot time zone, for the next 24 hours */
  load24h: number[];
  clients: number;
  channels: number;
};

export async function scheduleSummary(now: string, timeZone: string): Promise<ScheduleSummary> {
  const db = getDb();
  const soon = new Date(Date.parse(now) + 60 * 60_000).toISOString();
  const day = new Date(Date.parse(now) + 24 * 3600_000).toISOString();
  const yesterday = new Date(Date.parse(now) - 24 * 3600_000).toISOString();
  // ONE grouped scan per (tenant, channel, UTC hour of next run) - bench 2026-10-04: COUNT(DISTINCT …) + reading 45k
  // next_run_at values into JS cost 305 ms p95. A few thousand grouped rows are folded here instead.
  const rows = await db.all<{ tenant_id: number; ch: string; hour: string | null; active: number; due: number; err: number; blk: number }>(
    `SELECT tenant_id, ${EFF_CHANNEL} AS ch,
            CASE WHEN enabled = 1 AND next_run_at >= ? AND next_run_at < ? THEN SUBSTR(next_run_at, 1, 13) END AS hour,
            SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? THEN 1 ELSE 0 END) AS due,
            SUM(CASE WHEN enabled = 1 AND last_status = 'error' THEN 1 ELSE 0 END) AS err,
            SUM(CASE WHEN enabled = 1 AND last_status = 'blocked' THEN 1 ELSE 0 END) AS blk
       FROM scheduled_jobs
      GROUP BY tenant_id, ${EFF_CHANNEL}, CASE WHEN enabled = 1 AND next_run_at >= ? AND next_run_at < ? THEN SUBSTR(next_run_at, 1, 13) END`,
    [now, day, soon, now, day],
  );
  const runs = await db.get<{ total: number; ok: number }>(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN status IN ('ok','silent') THEN 1 ELSE 0 END) AS ok FROM scheduled_job_runs WHERE finished_at >= ? AND status <> 'running'",
    [yesterday],
  );
  const load24h = new Array<number>(24).fill(0);
  const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false });
  const hourOf = new Map<string, number>();
  const clients = new Set<number>();
  const channels = new Set<string>();
  const s = { active: 0, due: 0, err: 0, blk: 0 };
  for (const r of rows) {
    clients.add(Number(r.tenant_id));
    channels.add(`${r.tenant_id}:${r.ch}`);
    s.active += Number(r.active);
    s.due += Number(r.due);
    s.err += Number(r.err);
    s.blk += Number(r.blk);
    if (r.hour) {
      // "2026-10-04T08" (UTC hour) ⇒ hour of day in the bot time zone; at most 25 distinct keys
      let h = hourOf.get(r.hour);
      if (h === undefined) {
        h = Number(hourFmt.format(new Date(`${r.hour}:00:00.000Z`))) % 24;
        hourOf.set(r.hour, h);
      }
      load24h[h] = (load24h[h] ?? 0) + Number(r.active);
    }
  }
  const total = Number(runs?.total ?? 0);
  return {
    active: s.active,
    dueIn60: s.due,
    attention: { error: s.err, blocked: s.blk },
    done24h: total,
    okRate24h: total > 0 ? Math.round((Number(runs?.ok ?? 0) / total) * 1000) / 10 : null,
    load24h,
    clients: clients.size,
    channels: channels.size,
  };
}

export type ScheduleTenantRow = { tenantId: number; channels: number; enabled: number; nextAt: string | null; lastAt: string | null; worst: string };

export async function scheduleTenants(f: JobFilter, page: number, pageSize = 25): Promise<{ items: ScheduleTenantRow[]; hasMore: boolean }> {
  const w = jobWhere(f);
  const rows = await getDb().all<StateRow & { tenant_id: number; channels: number }>(
    `SELECT tenant_id, COUNT(DISTINCT ${EFF_CHANNEL}) AS channels, ${STATE_SUMS}
       FROM scheduled_jobs WHERE ${w.sql}
      GROUP BY tenant_id
      ORDER BY SUM(CASE WHEN enabled = 1 AND last_status IN ('error','blocked') THEN 1 ELSE 0 END) DESC, MIN(CASE WHEN enabled = 1 THEN next_run_at END) ASC, tenant_id
      LIMIT ? OFFSET ?`,
    [...w.params, pageSize + 1, page * pageSize],
  );
  return {
    items: rows.slice(0, pageSize).map((r) => ({
      tenantId: Number(r.tenant_id),
      channels: Number(r.channels),
      enabled: Number(r.enabled_n),
      nextAt: r.next_at,
      lastAt: r.last_at,
      worst: worstOf(r),
    })),
    hasMore: rows.length > pageSize,
  };
}

export type ScheduleChannelRow = { group: PlatformGroup; platform: string; channelRef: string; accountIds: string[]; enabled: number; nextAt: string | null; lastAt: string | null; worst: string; total: number };

export async function scheduleChannels(f: JobFilter & { tenantId: number }): Promise<ScheduleChannelRow[]> {
  const w = jobWhere(f);
  const rows = await getDb().all<StateRow & { eff_platform: string; eff_channel: string; account_id: string; total: number }>(
    `SELECT ${EFF_PLATFORM} AS eff_platform, ${EFF_CHANNEL} AS eff_channel, account_id, COUNT(*) AS total, ${STATE_SUMS}
       FROM scheduled_jobs WHERE ${w.sql} GROUP BY ${EFF_PLATFORM}, ${EFF_CHANNEL}, account_id`,
    w.params,
  );
  const byKey = new Map<string, ScheduleChannelRow & { sums: { blocked: number; failed: number; skipped: number } }>();
  for (const r of rows) {
    const group = platformGroup(r.eff_platform);
    const key = `${group}|${r.eff_channel}`;
    const cur = byKey.get(key) ?? { group, platform: r.eff_platform, channelRef: r.eff_channel, accountIds: [], enabled: 0, nextAt: null, lastAt: null, worst: "ok", total: 0, sums: { blocked: 0, failed: 0, skipped: 0 } };
    if (!cur.accountIds.includes(r.account_id)) cur.accountIds.push(r.account_id);
    cur.enabled += Number(r.enabled_n);
    cur.total += Number(r.total);
    cur.sums.blocked += Number(r.blocked);
    cur.sums.failed += Number(r.failed);
    cur.sums.skipped += Number(r.skipped);
    if (r.next_at && (!cur.nextAt || r.next_at < cur.nextAt)) cur.nextAt = r.next_at;
    if (r.last_at && (!cur.lastAt || r.last_at > cur.lastAt)) cur.lastAt = r.last_at;
    byKey.set(key, cur);
  }
  return [...byKey.values()].map(({ sums, ...c }) => ({ ...c, worst: worstOf(sums) }));
}

export async function scheduleJobsOfChannel(f: JobFilter & { tenantId: number; channelRef: string }, page: number, pageSize = 50): Promise<{ items: ScheduledJob[]; hasMore: boolean }> {
  const w = jobWhere(f);
  const rows = await getDb().all<ScheduledJobRow>(
    `SELECT * FROM scheduled_jobs WHERE ${w.sql} ORDER BY enabled DESC, next_run_at ASC, created_at DESC LIMIT ? OFFSET ?`,
    [...w.params, pageSize + 1, page * pageSize],
  );
  return { items: rows.slice(0, pageSize).map(mapRow), hasMore: rows.length > pageSize };
}
