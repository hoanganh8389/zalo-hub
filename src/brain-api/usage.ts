/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:34 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 (doc 30 ②-d, A5) — 7 days of Brain API calls of ONE number, counted from the `brain_api`
// lines already kept in `agent_turns.meta` (S131-B4). No new table, no site call: the sheet on /tools reads what the turns wrote. Codes and counts only.
import type { BrainApiTraceEntry } from "./types.js";

export type BrainApiFnUsage = { calls: number; refused: number; from_pack: number; rows: number; avg_ms: number };
export type BrainApiUsage = {
  days: number;
  turns: number;
  by_fn: Record<string, BrainApiFnUsage>;
  last_error: { fn: string; code: string | null; door: string; at: string } | null;
  truncated: boolean;
};

const FNS = new Set(["find", "get", "record", "derive", "void", "file", "mirror", "purge", "summarize", "deliver"]);
export const USAGE_MAX_TURNS = 2000;

/** THUẦN: turn rows (created_at + meta JSON, newest first) ⇒ counts per fn and the newest refused call */
export function brainApiUsageOf(rows: readonly { created_at: string; meta: string | null }[], days = 7, truncated = false): BrainApiUsage {
  const by: Record<string, BrainApiFnUsage & { ms: number }> = {};
  let turns = 0;
  let last: BrainApiUsage["last_error"] = null;
  for (const r of rows) {
    let lines: unknown;
    try {
      lines = r.meta ? (JSON.parse(r.meta) as { brain_api?: unknown }).brain_api : undefined;
    } catch {
      continue;
    }
    if (!Array.isArray(lines) || lines.length === 0) continue;
    turns += 1;
    for (const raw of lines as Partial<BrainApiTraceEntry>[]) {
      if (!raw || typeof raw.fn !== "string" || !FNS.has(raw.fn)) continue;
      const u = (by[raw.fn] ??= { calls: 0, refused: 0, from_pack: 0, rows: 0, avg_ms: 0, ms: 0 });
      u.calls += 1;
      u.ms += typeof raw.ms === "number" && raw.ms >= 0 ? raw.ms : 0;
      if (typeof raw.rows === "number" && raw.rows >= 0) u.rows += raw.rows;
      if (raw.source === "pack") u.from_pack += 1;
      if (raw.gate === "refuse") {
        u.refused += 1;
        // rows come newest first ⇒ the first refused line met is the newest
        if (!last) last = { fn: raw.fn, code: typeof raw.code === "string" ? raw.code : null, door: typeof raw.door === "string" ? raw.door : "unread", at: r.created_at };
      }
    }
  }
  const by_fn: Record<string, BrainApiFnUsage> = {};
  for (const [fn, u] of Object.entries(by)) by_fn[fn] = { calls: u.calls, refused: u.refused, from_pack: u.from_pack, rows: u.rows, avg_ms: u.calls ? Math.round(u.ms / u.calls) : 0 };
  return { days, turns, by_fn, last_error: last, truncated };
}

/** The last `days` of one number's turns that carry brain_api lines (bounded scan, newest first) */
export async function brainApiUsage(accountId: string, now = new Date(), days = 7): Promise<BrainApiUsage> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  // the DB opens on import (env + migrations) — loaded here so the pure counter above stays importable without an environment
  const { getDb } = await import("../db/index.js");
  const rows = await getDb().all<{ created_at: string; meta: string | null }>(
    "SELECT created_at, meta FROM agent_turns WHERE account_id = ? AND created_at >= ? AND meta LIKE ? ORDER BY id DESC LIMIT ?",
    [accountId, since, "%\"brain_api\"%", USAGE_MAX_TURNS + 1],
  );
  return brainApiUsageOf(rows.slice(0, USAGE_MAX_TURNS), days, rows.length > USAGE_MAX_TURNS);
}
