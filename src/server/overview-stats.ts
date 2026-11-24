import { getEffectiveLlmSettings } from "../config/runtime-llm-settings.js";
import { isWebHomeAccountId } from "../conversation/web-home-store.js";
import { getDb } from "../db/index.js";
import { clientRefOf, type ClientRef } from "./client-ref.js";
import { ledgerTotalsByTenant } from "../brain-core/ledger/ledger-read.js"; // [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — ledger columns

/** Số liệu thật cho trang Overview - không có gì là mock */

export type AccountStats = {
  threads: number;
  contacts: number;
  memories: number;
  messagesTotal: number;
  messagesToday: number;
};

async function dem(table: string, accountId: string): Promise<number> {
  const row = await getDb().get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`, [accountId]);
  return Number(row?.n ?? 0);
}

/** `startOfTodayUtc`: mốc UTC ISO của đầu ngày hôm nay theo BOT_TIMEZONE - tính sẵn ở caller (route) rồi truyền xuống. */
export async function getAccountStats(accountId: string, startOfTodayUtc: string): Promise<AccountStats> {
  const today = await getDb().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM messages WHERE account_id = ? AND created_at >= ?",
    [accountId, startOfTodayUtc],
  );
  return {
    threads: await dem("threads", accountId),
    contacts: await dem("contacts", accountId),
    memories: await dem("memories", accountId),
    messagesTotal: await dem("messages", accountId),
    messagesToday: Number(today?.n ?? 0),
  };
}

export type SystemInfo = {
  uptimeSeconds: number;
  nodeVersion: string;
  llm: {
    provider: string;
    model: string;
    hasOverride: boolean;
    /** Đủ để GỌI ĐƯỢC model chưa (có key + model, và có base URL nếu cần). */
    daCauHinh: boolean;
  };
};

export function getSystemInfo(): SystemInfo {
  const llm = getEffectiveLlmSettings();
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    llm: {
      provider: llm.provider,
      model: llm.model,
      hasOverride: llm.hasOverride,
      daCauHinh: Boolean(
        llm.apiKey && llm.model && (llm.provider !== "openai-compatible" || llm.baseUrl),
      ),
    },
  };
}

// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — Overview "Theo client": one row per client, a fixed handful of grouped queries
export type OverviewClientRow = {
  client: ClientRef;
  channels: { total: number; online: number };
  messagesToday: number;
  agentTurnsToday: number;
  tokensToday: { in: number; out: number };
  sessionsActive: number;
  lastActivityAt: string | null;
  errorsToday: number;
  /** [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — hôm nay theo sổ cái: token tính phí, giá vốn, doanh thu (USD); null = chưa có hàng sổ nào hôm nay */
  ledgerToday: { billedTokens: number; costUsd: number; revenueUsd: number } | null;
};

/**
 * `startOfTodayUtc` = đầu ngày theo BOT_TIMEZONE (cùng mốc ô "hôm nay" của /api/overview); `activeSince` = mốc
 * "Session đang mở" (24 giờ, như range=today của trang Sessions); `lastSince` giới hạn cột "Hoạt động gần nhất".
 */
export async function bizcityOverviewClients(
  startOfTodayUtc: string,
  activeSince: string,
  lastSince: string,
  onlineAccountIds: ReadonlySet<string>,
): Promise<OverviewClientRow[]> {
  const db = getDb();
  const tenants = await db.all<{ key_id: number; callback_url: string; status: string }>("SELECT key_id, callback_url, status FROM tenants");
  const accounts = await db.all<{ id: string; tenant_id: number; enabled: number }>("SELECT id, tenant_id, enabled FROM accounts");
  const msgs = await db.all<{ tenant_id: number; n: number }>(
    "SELECT tenant_id, COUNT(*) AS n FROM messages WHERE created_at >= ? GROUP BY tenant_id",
    [startOfTodayUtc],
  );
  const turns = await db.all<{ tenant_id: number; n: number; tin: number; tout: number; last_at: string | null }>(
    `SELECT tenant_id, COUNT(*) AS n, COALESCE(SUM(input_tokens), 0) AS tin, COALESCE(SUM(output_tokens), 0) AS tout, MAX(created_at) AS last_at
       FROM agent_turns WHERE created_at >= ? GROUP BY tenant_id`,
    [startOfTodayUtc],
  );
  const threads = await db.all<{ tenant_id: number; active: number; last_at: string | null }>(
    `SELECT tenant_id, SUM(CASE WHEN last_message_at >= ? THEN 1 ELSE 0 END) AS active, MAX(last_message_at) AS last_at
       FROM threads WHERE last_message_at >= ? GROUP BY tenant_id`,
    [activeSince, lastSince],
  );
  const errors = await db.all<{ tenant_id: number; n: number }>(
    "SELECT tenant_id, COUNT(*) AS n FROM threads WHERE last_turn_status IN ('error','blocked') AND last_turn_at >= ? GROUP BY tenant_id",
    [startOfTodayUtc],
  );

  const rows = new Map<number, OverviewClientRow>();
  const urls = new Map(tenants.map((t) => [Number(t.key_id), t.callback_url]));
  const row = (id: number): OverviewClientRow => {
    let r = rows.get(id);
    if (!r) {
      r = {
        client: clientRefOf(id, urls.get(id)),
        channels: { total: 0, online: 0 },
        messagesToday: 0,
        agentTurnsToday: 0,
        tokensToday: { in: 0, out: 0 },
        sessionsActive: 0,
        lastActivityAt: null,
        errorsToday: 0,
        ledgerToday: null,
      };
      rows.set(id, r);
    }
    return r;
  };
  const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

  for (const t of tenants) if (t.status !== "deleted") row(Number(t.key_id));
  for (const a of accounts) {
    const r = row(Number(a.tenant_id));
    r.channels.total += 1;
    // web home (`web-<key>`) is the site's own channel: up whenever enabled; a Zalo number only while its listener runs
    if (onlineAccountIds.has(a.id) || (isWebHomeAccountId(a.id) && Number(a.enabled) === 1)) r.channels.online += 1;
  }
  for (const m of msgs) row(Number(m.tenant_id)).messagesToday = Number(m.n);
  for (const t of turns) {
    const r = row(Number(t.tenant_id));
    r.agentTurnsToday = Number(t.n);
    r.tokensToday = { in: Number(t.tin), out: Number(t.tout) };
    r.lastActivityAt = later(r.lastActivityAt, t.last_at);
  }
  for (const t of threads) {
    const r = row(Number(t.tenant_id));
    r.sessionsActive = Number(t.active);
    r.lastActivityAt = later(r.lastActivityAt, t.last_at);
  }
  for (const e of errors) row(Number(e.tenant_id)).errorsToday = Number(e.n);
  // [2026-10-13 02:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — một câu GROUP BY tenant trên sổ cái
  for (const [t, l] of await ledgerTotalsByTenant(startOfTodayUtc)) if (t > 0 || rows.has(t)) row(t).ledgerToday = { billedTokens: l.billed_tokens, costUsd: l.cost_usd, revenueUsd: l.revenue_usd };

  const tok = (r: OverviewClientRow) => r.tokensToday.in + r.tokensToday.out;
  return [...rows.values()].sort(
    (a, b) => tok(b) - tok(a) || b.messagesToday - a.messagesToday || a.client.tenantId - b.client.tenantId,
  );
}
