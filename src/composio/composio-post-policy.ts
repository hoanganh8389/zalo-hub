/**
 * Bizcity Central Brain - per-tenant switch: do Fanpage posts wait for "duyệt <mã>"? (PHASE-0.116 S116-L6)
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 16:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — new file. No row = the cell default (COMPOSIO_FB_POST_APPROVAL, false = post at once).
import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";

export async function bizcityGetPostApproval(tenantId: number): Promise<{ approval: boolean; custom: boolean }> {
  const r = await getDb().get<{ approval: number }>("SELECT approval FROM composio_post_policy WHERE tenant_id = ?", [tenantId]);
  return r ? { approval: Number(r.approval) === 1, custom: true } : { approval: env.COMPOSIO_FB_POST_APPROVAL, custom: false };
}

/** `null` = back to the cell default (the row is removed) */
export async function bizcitySetPostApproval(tenantId: number, approval: boolean | null, actor: string): Promise<void> {
  const db = getDb();
  if (approval === null) {
    await db.run("DELETE FROM composio_post_policy WHERE tenant_id = ?", [tenantId]);
    return;
  }
  const r = await db.run("UPDATE composio_post_policy SET approval = ?, updated_by = ?, updated_at = ? WHERE tenant_id = ?", [approval ? 1 : 0, actor.slice(0, 64), nowIso(), tenantId]);
  if (r.changes === 0) await db.run("INSERT INTO composio_post_policy (tenant_id, approval, updated_by, updated_at) VALUES (?, ?, ?, ?)", [tenantId, approval ? 1 : 0, actor.slice(0, 64), nowIso()]);
}
