import { Hono } from "hono";
import { getDb, nowIso } from "../../db/index.js";
import {
  sessionChannels,
  sessionList,
  sessionsSummary,
  sessionTenants,
  withSearch,
  type SessionFilter,
} from "../../conversation/session-list-store.js";
import { treeCached } from "../tree-cache.js";
import { clientRefs, PLATFORM_GROUP_LABEL, surfaceOf, type PlatformGroup } from "../client-ref.js";
import { anCuaAccount, sessionLabel } from "../tenant-redact.js";

/**
 * PHASE-0.91 doc 81 SS-B - `/api/sessions`: the Sessions page as a tree Client › platform group › channel › session
 * (R-CLIENT-TREE). Filters travel in the query string (R-CT-6). Tenant content stays hidden (S81-X1a): a tenant session
 * shows its role + the 4 last characters of its id (Q91-21), never the customer's name. `GET /api/threads` is kept for
 * the older callers (schedule page, drawer).
 */

const RANGE_MS: Record<string, number> = { today: 24 * 3600_000, "7d": 7 * 24 * 3600_000, "30d": 30 * 24 * 3600_000 };
const pick = <T extends string>(v: string | undefined, allowed: readonly T[]): T | "" => (v && (allowed as readonly string[]).includes(v) ? (v as T) : "");

export function filterOf(q: (k: string) => string | undefined, now = new Date()): SessionFilter {
  const range = RANGE_MS[q("range") ?? ""] ?? RANGE_MS["7d"]!;
  const tenant = q("tenant");
  return {
    since: new Date(now.getTime() - range).toISOString(),
    now: now.toISOString(),
    tenantId: tenant !== undefined && /^\d{1,18}$/.test(tenant) ? Number(tenant) : null,
    channelRef: q("channel") || undefined,
    group: q("group") || undefined,
    role: pick(q("role"), ["owner_agent", "customer"] as const),
    type: pick(q("type"), ["direct", "group"] as const),
    bot: pick(q("bot"), ["on", "off", "paused", "error"] as const),
    attention: q("attention") === "1",
    q: (q("q") ?? "").slice(0, 100),
  };
}

const pageOf = (v: string | undefined) => Math.max(0, Math.min(10_000, Number(v ?? 0) || 0));

/** Labels + bot state of the accounts behind a set of channels (one query) */
async function accountsInfo(ids: string[]): Promise<Map<string, { label: string; mode: string; aiEnabled: boolean }>> {
  const out = new Map<string, { label: string; mode: string; aiEnabled: boolean }>();
  if (ids.length === 0) return out;
  const rows = await getDb().all<{ id: string; label: string; mode: string; ai_enabled: number }>(
    `SELECT id, label, mode, ai_enabled FROM accounts WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  for (const r of rows) out.set(r.id, { label: r.label, mode: r.mode, aiEnabled: Number(r.ai_enabled) === 1 });
  return out;
}

/** Cross-client totals are cached 30 s (tree-cache.ts, bench 2026-10-04); one client's channels/sessions never are */
const TREE_TTL_MS = 30_000;
const queryKey = (url: string) => url.split("?")[1] ?? "";

export const sessionRoutes = new Hono()
  .get("/summary", async (c) =>
    c.json(
      await treeCached("sessions", `summary?${queryKey(c.req.url)}`, TREE_TTL_MS, async () =>
        sessionsSummary(await withSearch(filterOf((k) => c.req.query(k)))),
      ),
    ),
  )

  .get("/tenants", async (c) =>
    c.json(
      await treeCached("sessions", `tenants?${queryKey(c.req.url)}`, TREE_TTL_MS, async () => {
        const f = await withSearch(filterOf((k) => c.req.query(k)));
        const sort = pick(c.req.query("sort"), ["last", "messages", "sessions"] as const) || "last";
        const r = await sessionTenants(f, pageOf(c.req.query("page")), 25, sort);
        const refs = await clientRefs(r.items.map((i) => i.tenantId));
        return { items: r.items.map((i) => ({ ...i, client: refs.get(i.tenantId) })), hasMore: r.hasMore };
      }),
    ),
  )

  .get("/channels", async (c) => {
    const f = await withSearch(filterOf((k) => c.req.query(k)));
    if (f.tenantId === null || f.tenantId === undefined) return c.json({ error: "Thiếu tenant" }, 400);
    const rows = await sessionChannels({ ...f, tenantId: f.tenantId });
    const accounts = await accountsInfo([...new Set(rows.flatMap((r) => r.accountIds))]);
    const client = (await clientRefs([f.tenantId])).get(f.tenantId);
    const groups = new Map<PlatformGroup, { group: PlatformGroup; label: string; channels: unknown[] }>();
    for (const r of rows) {
      const acc = accounts.get(r.accountIds[0] ?? "");
      const label = r.group === "zalo" ? acc?.label || r.channelRef : r.group === "web" ? client?.domain || r.channelRef : r.channelRef;
      const g = groups.get(r.group) ?? { group: r.group, label: PLATFORM_GROUP_LABEL[r.group], channels: [] };
      g.channels.push({
        ...r,
        label,
        bot: acc ? { mode: acc.mode, aiEnabled: acc.aiEnabled } : null,
      });
      groups.set(r.group, g);
    }
    return c.json({ client, groups: [...groups.values()] });
  })

  .get("/", async (c) => {
    const f = await withSearch(filterOf((k) => c.req.query(k)));
    if (f.tenantId === null || f.tenantId === undefined || !f.channelRef) return c.json({ error: "Thiếu tenant hoặc channel" }, 400);
    const r = await sessionList({ ...f, tenantId: f.tenantId, channelRef: f.channelRef }, pageOf(c.req.query("page")), 50);
    return c.json({
      items: r.items.map((s) => {
        const isGroup = s.threadType === 1;
        const hidden = anCuaAccount(s.accountId);
        return {
          ...s,
          displayName: hidden || !s.displayName ? sessionLabel(s.role, s.threadId, isGroup) : s.displayName,
          surface: surfaceOf(s.platform, s.threadId, s.threadType),
          ...(hidden ? { redacted: true } : {}),
        };
      }),
      hasMore: r.hasMore,
      at: nowIso(),
    });
  });
