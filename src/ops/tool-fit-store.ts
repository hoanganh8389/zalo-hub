// [2026-10-26 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B17 (doc 55 §3) — late follow-up of tool-fit@1: the person's NEXT message (inside 30 minutes) re-scores the previous turn of the same number · thread.
// One UPDATE of `agent_turns.meta` (no new table). Never throws: a missing score must not break a reply.
import { getDb } from "../db/index.js";
import { RFT_FOLLOWUP_WINDOW_MS } from "./right-first-time.js";
import { withFollowup, type ToolFit } from "./tool-fit.js";

export async function fillFitFollowup(accountId: string, threadId: string, beforeTurnId: number, nextText: string, nowMs = Date.now()): Promise<boolean> {
  try {
    if (!nextText || !beforeTurnId) return false;
    const row = await getDb().get<{ id: number; meta: string | null; created_at: string }>(
      "SELECT id, meta, created_at FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id < ? ORDER BY id DESC LIMIT 1",
      [accountId, threadId, beforeTurnId],
    );
    if (!row?.meta) return false;
    const age = nowMs - Date.parse(row.created_at);
    if (!Number.isFinite(age) || age < 0 || age > RFT_FOLLOWUP_WINDOW_MS) return false;
    const meta = JSON.parse(row.meta) as { fit?: ToolFit };
    if (!meta.fit) return false;
    const next = withFollowup(meta.fit, nextText);
    if (!next) return false;
    meta.fit = next;
    await getDb().run("UPDATE agent_turns SET meta = ? WHERE id = ?", [JSON.stringify(meta), row.id]);
    return true;
  } catch {
    return false;
  }
}
