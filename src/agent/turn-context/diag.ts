/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B7 (TC-11, Q132-2) — the redacted diagnostic of a turn lives in agent_turns.meta.turn_context (no table, D132-8);
// this drops it from turns older than DIAG_RETENTION_H. Done in code (read JSON → delete the key → write back) so MySQL and SQLite behave the same and a meta that is not
// valid JSON is never wiped (JSON_REMOVE on bad JSON answers NULL). Rows are touched in small batches; the rest of the meta (skill_probe, brain_api …) is kept.
import { getDb } from "../../db/index.js";
import type { TurnContextDiag } from "./types.js";

/** the turns cleaned per sweep (the daily media / trace sweep calls it) */
export const DIAG_SWEEP_BATCH = 500;
export const DIAG_SWEEP_ROUNDS = 20;

/** THUẦN: the meta without its turn_context (null ⇒ nothing to change / not JSON) */
export function withoutTurnContext(metaJson: string | null): string | null {
  if (!metaJson || !metaJson.includes('"turn_context"')) return null;
  try {
    const m = JSON.parse(metaJson) as Record<string, unknown>;
    if (!m || typeof m !== "object" || !("turn_context" in m)) return null;
    delete m.turn_context;
    return JSON.stringify(m);
  } catch {
    return null;
  }
}

// [2026-10-24 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3/S5 (doc 35, 55; D132-21…23 chủ "ok, code nhé") — D132-21: drop meta.turn_context.snapshot once snapshot_until has passed (the rest of the diagnostic stays until DIAG_RETENTION_H)
/** THUẦN: the meta without an expired snapshot (null ⇒ nothing to change) */
export function withoutExpiredSnapshot(metaJson: string | null, nowMs: number): string | null {
  if (!metaJson || !metaJson.includes('"snapshot_until"')) return null;
  try {
    const m = JSON.parse(metaJson) as { turn_context?: { snapshot?: string; snapshot_until?: string } };
    const tc = m?.turn_context;
    if (!tc?.snapshot_until || Date.parse(tc.snapshot_until) > nowMs) return null;
    delete tc.snapshot;
    delete tc.snapshot_until;
    return JSON.stringify(m);
  } catch {
    return null;
  }
}

/** Drop expired support snapshots (batch, never throws). Returns the rows changed. */
export async function pruneTurnContextSnapshots(now = Date.now()): Promise<number> {
  let changed = 0;
  try {
    for (let round = 0; round < DIAG_SWEEP_ROUNDS; round++) {
      const rows = await getDb().all<{ id: number; meta: string | null }>("SELECT id, meta FROM agent_turns WHERE meta LIKE ? ORDER BY id ASC LIMIT ?", ['%"snapshot_until"%', DIAG_SWEEP_BATCH]);
      let touched = 0;
      for (const r of rows) {
        const next = withoutExpiredSnapshot(r.meta, now);
        if (next === null) continue;
        await getDb().run("UPDATE agent_turns SET meta = ? WHERE id = ?", [next, r.id]);
        touched++;
      }
      changed += touched;
      if (rows.length < DIAG_SWEEP_BATCH || touched === 0) break;
    }
  } catch {
    /* sweep is best effort */
  }
  return changed;
}

/** Remove meta.turn_context from turns created before now − retentionH. retentionH 0 ⇒ every stored diagnostic goes. Returns the rows changed. Never throws. */
export async function pruneTurnContextDiag(retentionH: number, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - Math.max(0, retentionH) * 3_600_000).toISOString();
  let changed = 0;
  try {
    let afterId = 0;
    for (let round = 0; round < DIAG_SWEEP_ROUNDS; round++) {
      const rows = await getDb().all<{ id: number; meta: string | null }>(
        "SELECT id, meta FROM agent_turns WHERE id > ? AND created_at < ? AND meta LIKE ? ORDER BY id LIMIT ?",
        [afterId, cutoff, '%"turn_context"%', DIAG_SWEEP_BATCH],
      );
      if (!rows.length) break;
      for (const r of rows) {
        afterId = Math.max(afterId, Number(r.id));
        const next = withoutTurnContext(r.meta);
        if (next === null) continue;
        await getDb().run("UPDATE agent_turns SET meta = ? WHERE id = ?", [next, r.id]);
        changed++;
      }
      if (rows.length < DIAG_SWEEP_BATCH) break;
    }
  } catch {
    /* the sweep is housekeeping: a failure waits for the next one */
  }
  return changed;
}

/** the diagnostic as kept in meta: codes and counts only (a defensive copy — never the person's words, TC-11) */
export function diagForMeta(d: TurnContextDiag): TurnContextDiag {
  return {
    ...d,
    refs: d.refs.filter((r) => /^[A-Z]{2,3}-\d{1,12}(?:@v\d{1,6})?$/.test(r)).slice(0, 20),
    source_checks: d.source_checks.map((c) => ({ source: c.source, status: c.status, ms: c.ms, ...(c.detail ? { detail: c.detail.replace(/[^\w .:-]/g, "").slice(0, 40) } : {}) })),
    ...(d.errors ? { errors: d.errors.slice(0, 5).map((e) => e.slice(0, 60)) } : {}),
  };
}
