// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-13 02:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B3 (Q106-3, default 30 days) — drop Cell Chat SESSION threads nobody has used for a while.

import { getDb } from "../../db/index.js";
import { xoaNguCanhThread } from "../../conversation/wipe-thread-context.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("cell-chat-session-sweep");

/**
 * A TwinChat session that is not the main one owns a cell thread `cc:<account>:<person>:<h8>` (platform `wp`, see cell-chat-role.ts). It holds only the
 * short memory of that conversation - the site's event stream keeps the readable record forever - so an idle one is deleted: its messages, steps and
 * summary go (same wipe the dashboard uses), then the `threads` row. Facts the person told the bot are NOT touched (long memory is per person).
 *
 * Never matches a real Zalo thread (platform `zalo`) nor the main threads (the owner's Zalo 1-1, or `cellchat:…` of an unlinked staff member): both the
 * `cc:` prefix AND platform `wp` are required.
 */
export const SESSION_THREAD_TTL_DAYS = 30;

export async function sweepIdleCellChatSessions(opts: { now?: number; ttlDays?: number; limit?: number } = {}): Promise<{ threads: number }> {
  const ttl = Math.max(1, opts.ttlDays ?? SESSION_THREAD_TTL_DAYS);
  const cutoff = new Date((opts.now ?? Date.now()) - ttl * 86_400_000).toISOString();
  const db = getDb();
  const rows = await db.all<{ account_id: string; thread_id: string }>(
    "SELECT account_id, thread_id FROM threads WHERE platform = 'wp' AND thread_id LIKE 'cc:%' AND last_message_at IS NOT NULL AND last_message_at < ? ORDER BY last_message_at LIMIT ?",
    [cutoff, Math.max(1, Math.min(200, opts.limit ?? 50))],
  );
  let threads = 0;
  for (const r of rows) {
    try {
      await xoaNguCanhThread(r.account_id, r.thread_id);
      await db.run("DELETE FROM threads WHERE account_id = ? AND thread_id = ?", [r.account_id, r.thread_id]);
      threads++;
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không dọn được một thread phiên Cell Chat");
    }
  }
  if (threads > 0) log.info({ threads, ttl }, "Đã dọn thread phiên Cell Chat không dùng");
  return { threads };
}

let lastSweep = 0;
/** Opportunistic: at most once an hour per process, after a session turn (no scheduler of its own). Never throws, never awaited by the turn. */
export function maybeSweepIdleSessions(now = Date.now()): void {
  if (now - lastSweep < 3_600_000) return;
  lastSweep = now;
  void sweepIdleCellChatSessions({ now }).catch(() => undefined);
}

/** tests */
export function resetSessionSweepClock(): void {
  lastSweep = 0;
}
