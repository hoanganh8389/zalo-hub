import { getDb, nowIso } from "../db/index.js";

/**
 * Idempotency cho `POST /wp/outbound` (parity `outboundIdempotencyRepo` của
 * zca-bridge, khoá theo TENANT + account + key). Dispatcher WP gửi lại cùng
 * key sau timeout ⇒ trả đúng response cũ, không gửi Zalo lần hai.
 */

export type OutboundClaim =
  | { status: "claimed"; id: number }
  | { status: "replayed"; response: Record<string, unknown> }
  | { status: "in_progress" }
  | { status: "conflict" };

export async function claimOutbound(
  tenantId: number,
  accountId: string,
  key: string,
  requestHash: string,
): Promise<OutboundClaim> {
  const db = getDb();
  const now = nowIso();
  const ins =
    db.dialect === "sqlite"
      ? "INSERT OR IGNORE INTO outbound_idempotency (tenant_id, account_id, idempotency_key, request_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'processing', ?, ?)"
      : "INSERT IGNORE INTO outbound_idempotency (tenant_id, account_id, idempotency_key, request_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'processing', ?, ?)";
  const inserted = await db.run(ins, [tenantId, accountId, key, requestHash, now, now]);
  if (inserted.changes > 0 && inserted.lastInsertId > 0) return { status: "claimed", id: inserted.lastInsertId };

  // Lần trước hỏng ⇒ cho thử lại cùng request
  const retried = await db.run(
    "UPDATE outbound_idempotency SET status = 'processing', response = NULL, updated_at = ? WHERE tenant_id = ? AND account_id = ? AND idempotency_key = ? AND request_hash = ? AND status = 'failed'",
    [now, tenantId, accountId, key, requestHash],
  );
  if (retried.changes > 0) {
    const row = await db.get<{ id: number }>(
      "SELECT id FROM outbound_idempotency WHERE tenant_id = ? AND account_id = ? AND idempotency_key = ?",
      [tenantId, accountId, key],
    );
    if (row) return { status: "claimed", id: Number(row.id) };
  }

  const existing = await db.get<{ request_hash: string; status: string; response: string | null }>(
    "SELECT request_hash, status, response FROM outbound_idempotency WHERE tenant_id = ? AND account_id = ? AND idempotency_key = ?",
    [tenantId, accountId, key],
  );
  if (!existing || existing.request_hash !== requestHash) return { status: "conflict" };
  if (existing.status === "completed" && existing.response) {
    try {
      return { status: "replayed", response: JSON.parse(existing.response) as Record<string, unknown> };
    } catch {
      return { status: "conflict" };
    }
  }
  return { status: "in_progress" };
}

export async function completeOutbound(id: number, response: Record<string, unknown>): Promise<void> {
  await getDb().run("UPDATE outbound_idempotency SET status = 'completed', response = ?, updated_at = ? WHERE id = ?", [
    JSON.stringify(response),
    nowIso(),
    id,
  ]);
}

export async function failOutbound(id: number): Promise<void> {
  await getDb().run(
    "UPDATE outbound_idempotency SET status = 'failed', response = NULL, updated_at = ? WHERE id = ? AND status = 'processing'",
    [nowIso(), id],
  );
}

/** Dọn khoá cũ hơn N ngày - dispatcher WP không gửi lại sau vài giờ */
export async function pruneOutboundIdempotency(retentionDays = 7): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return (await getDb().run("DELETE FROM outbound_idempotency WHERE created_at < ?", [cutoff])).changes;
}
