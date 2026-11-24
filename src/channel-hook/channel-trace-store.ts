// @axis twin-agent-axis@1 surface channel
import { getDb } from "../db/index.js";

/**
 * PHASE-0.109 S109-B16 — one metadata row per customer-care turn: where the time went (gather · turn · send), the result, and a MASKED customer id. It is
 * what the setup screen shows as "Lượt gần đây" and what its health line (count, failures, p50/p95) is computed from. It never holds a message text, a PSID
 * or a token (R-CID-11); rows older than 7 days are pruned.
 */
// [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16

export type TraceRow = { id: number; at: string; customer: string; msgs: number; gather_ms: number; turn_ms: number; send_ms: number; total_ms: number; result: string };
export type TraceHealth = { count_24h: number; failed_24h: number; p50_ms: number | null; p95_ms: number | null; last_at: string | null };

export const TRACE_KEEP_MS = 7 * 24 * 3600_000;

/** "24681357" -> "24…57": enough to tell two customers apart on a screen, useless to look one up */
export function bizcityMaskCustomer(psid: string): string {
  const s = String(psid);
  return s.length <= 4 ? "…" : `${s.slice(0, 2)}…${s.slice(-2)}`;
}

/** replied = answered; anything else is a miss (handoff:<reason> = a person must follow up, failed = the cell broke) */
export const bizcityTraceFailed = (result: string): boolean => result !== "replied";

export async function bizcityRecordTrace(
  tenantId: number,
  t: { platform: string; channelRef: string; psid: string; msgs: number; gatherMs: number; turnMs: number; sendMs: number; totalMs: number; result: string },
  now = Date.now(),
): Promise<void> {
  const db = getDb();
  await db.run(
    "INSERT INTO channel_turn_trace (tenant_id, platform, channel_ref, customer, msgs, gather_ms, turn_ms, send_ms, total_ms, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [tenantId, t.platform, t.channelRef, bizcityMaskCustomer(t.psid), Math.max(1, t.msgs), Math.max(0, Math.round(t.gatherMs)), Math.max(0, Math.round(t.turnMs)), Math.max(0, Math.round(t.sendMs)), Math.max(0, Math.round(t.totalMs)), t.result.slice(0, 40), new Date(now).toISOString()],
  );
  // cheap retention: about one insert in fifty prunes, never on the answering path's critical section
  if (Math.random() < 0.02) await db.run("DELETE FROM channel_turn_trace WHERE created_at < ?", [new Date(now - TRACE_KEEP_MS).toISOString()]).catch(() => undefined);
}

export async function bizcityListTrace(tenantId: number, platform: string, channelRef: string, limit = 20): Promise<TraceRow[]> {
  const rows = await getDb().all<{ id: number; created_at: string; customer: string; msgs: number; gather_ms: number; turn_ms: number; send_ms: number; total_ms: number; result: string }>(
    "SELECT id, created_at, customer, msgs, gather_ms, turn_ms, send_ms, total_ms, result FROM channel_turn_trace WHERE tenant_id = ? AND platform = ? AND channel_ref = ? ORDER BY id DESC LIMIT ?",
    [tenantId, platform, channelRef, Math.min(100, Math.max(1, Math.floor(limit)))],
  );
  return rows.map((r) => ({ id: Number(r.id), at: r.created_at, customer: r.customer, msgs: Number(r.msgs), gather_ms: Number(r.gather_ms), turn_ms: Number(r.turn_ms), send_ms: Number(r.send_ms), total_ms: Number(r.total_ms), result: r.result }));
}

/** nearest-rank percentile of an ascending list; null when empty */
export function bizcityPercentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/** The last 24 hours of a page: how many turns, how many were not answered, and the time from the customer's first message to the answer (answered turns only) */
export async function bizcityTraceHealth(tenantId: number, platform: string, channelRef: string, now = Date.now()): Promise<TraceHealth> {
  const rows = await getDb().all<{ total_ms: number; result: string; created_at: string }>(
    "SELECT total_ms, result, created_at FROM channel_turn_trace WHERE tenant_id = ? AND platform = ? AND channel_ref = ? AND created_at >= ? ORDER BY id DESC LIMIT 2000",
    [tenantId, platform, channelRef, new Date(now - 24 * 3600_000).toISOString()],
  );
  const answered = rows.filter((r) => !bizcityTraceFailed(r.result)).map((r) => Number(r.total_ms)).sort((a, b) => a - b);
  return {
    count_24h: rows.length,
    failed_24h: rows.filter((r) => bizcityTraceFailed(r.result)).length,
    p50_ms: bizcityPercentile(answered, 50),
    p95_ms: bizcityPercentile(answered, 95),
    last_at: rows[0]?.created_at ?? null,
  };
}

