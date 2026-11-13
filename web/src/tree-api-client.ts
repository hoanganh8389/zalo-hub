import { request, type ScheduledJobItem } from "./dashboard-api-client";

/**
 * PHASE-0.91 R-CLIENT-TREE - client of `/api/sessions/*` and the tree part of `/api/schedule/*`
 * (server: session-routes.ts, schedule-routes.ts). Every list is Client › platform group › channel › items; filters are
 * passed as the same query string the page keeps in its URL (R-CT-6).
 */

export type PlatformGroupKey = "zalo" | "facebook" | "web" | "zalo_oa" | "tiktok_shop" | "shopee" | "other";
export type ClientRef = { tenantId: number; key: string; domain: string; label: string };

// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — one row of the Overview "Theo client" card (/api/overview/clients)
export type OverviewClientRow = {
  client: ClientRef;
  channels: { total: number; online: number };
  messagesToday: number;
  agentTurnsToday: number;
  tokensToday: { in: number; out: number };
  sessionsActive: number;
  lastActivityAt: string | null;
  errorsToday: number;
  /** [2026-10-13 03:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — hôm nay theo sổ cái; null = chưa có hàng sổ */
  ledgerToday?: { billedTokens: number; costUsd: number; revenueUsd: number } | null;
};

export type SessionsSummary = {
  active: number;
  clients: number;
  channels: number;
  turns: number;
  tokens: number;
  errorTurns: number;
  topTenTokenShare: number;
  attention: { failedTurns: number; paused: number; aiDisabledAccounts: number };
  byGroup: Partial<Record<PlatformGroupKey, number>>;
};
export type SessionTenantRow = { tenantId: number; channels: number; sessions: number; messages: number; tokens: number; lastAt: string | null; attention: number; client?: ClientRef; /** [2026-10-13 03:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 */ ledger?: { billedTokens: number; costUsd: number; revenueUsd: number } | null };
export type SessionChannelRow = {
  group: PlatformGroupKey;
  platforms: string[];
  channelRef: string;
  accountIds: string[];
  sessions: number;
  messages: number;
  lastAt: string | null;
  attention: number;
  label: string;
  bot: { mode: string; aiEnabled: boolean } | null;
};
export type ChannelGroup<T> = { group: PlatformGroupKey; label: string; channels: T[] };
export type SessionItem = {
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
  surface: string;
  redacted?: boolean;
};

export type ScheduleSummary = {
  active: number;
  dueIn60: number;
  attention: { error: number; blocked: number };
  done24h: number;
  okRate24h: number | null;
  load24h: number[];
  clients: number;
  channels: number;
  timezone: string;
};
export type ScheduleTenantRow = { tenantId: number; channels: number; enabled: number; nextAt: string | null; lastAt: string | null; worst: string; client?: ClientRef };
export type ScheduleChannelRow = { group: PlatformGroupKey; platform: string; channelRef: string; accountIds: string[]; enabled: number; nextAt: string | null; lastAt: string | null; worst: string; total: number; label: string };
export type TreeJob = ScheduledJobItem & { platform?: string; channelRef?: string; targetPlatform?: string | null; targetChannelRef?: string | null; redacted?: boolean };

const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export type TreeQuery = Record<string, string | number | undefined | null>;

export const treeApi = {
  overviewClients: () => request<{ items: OverviewClientRow[]; todayKey: string; timezone: string }>("/api/overview/clients"),
  sessions: {
    summary: (q: TreeQuery) => request<SessionsSummary>(`/api/sessions/summary${qs(q)}`),
    tenants: (q: TreeQuery) => request<{ items: SessionTenantRow[]; hasMore: boolean }>(`/api/sessions/tenants${qs(q)}`),
    channels: (q: TreeQuery) => request<{ client?: ClientRef; groups: ChannelGroup<SessionChannelRow>[] }>(`/api/sessions/channels${qs(q)}`),
    list: (q: TreeQuery) => request<{ items: SessionItem[]; hasMore: boolean }>(`/api/sessions${qs(q)}`),
  },
  schedule: {
    summary: () => request<ScheduleSummary>("/api/schedule/summary"),
    tenants: (q: TreeQuery) => request<{ items: ScheduleTenantRow[]; hasMore: boolean; timezone: string }>(`/api/schedule/tenants${qs(q)}`),
    channels: (q: TreeQuery) => request<{ client?: ClientRef; groups: ChannelGroup<ScheduleChannelRow>[]; timezone: string }>(`/api/schedule/channels${qs(q)}`),
    list: (q: TreeQuery) => request<{ items: TreeJob[]; hasMore: boolean; timezone: string }>(`/api/schedule${qs(q)}`),
    disableChannel: (accountId: string) =>
      request<{ ok: true; disabled: number }>(`/api/schedule/channels/${encodeURIComponent(accountId)}/disable`, { method: "POST" }),
  },
};
