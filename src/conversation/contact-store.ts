import { getDb, nowIso } from "../db/index.js";
import { intParam, likeParam, upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type ContactRow = {
  accountId: string;
  userId: string;
  displayName: string;
  firstSeen: string;
  lastSeen: string;
  messageCount: number;
};

type Row = {
  account_id: string;
  user_id: string;
  display_name: string;
  first_seen: string;
  last_seen: string;
  message_count: number;
};

const toRow = (r: Row): ContactRow => ({
  accountId: r.account_id,
  userId: r.user_id,
  displayName: r.display_name,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
  messageCount: Number(r.message_count),
});

/**
 * Ghi nhận 1 tin đến từ người này ("auto-collected" như GoClaw - ghi cả người
 * bị allowlist chặn để thấy ai đã từng nhắn tới bot).
 */
export async function recordContactActivity(accountId: string, userId: string, displayName: string): Promise<void> {
  if (!userId) return; // payload thiếu uidFrom - không có gì để ghi
  const db = getDb();
  const now = nowIso();
  await db.run(
    upsertSql(
      {
        table: "contacts",
        insert: ["tenant_id", "account_id", "user_id", "display_name", "message_count", "first_seen", "last_seen"],
        conflict: ["account_id", "user_id"],
        update: {
          message_count: "message_count + 1",
          last_seen: "EXCLUDED.last_seen",
          display_name: "CASE WHEN EXCLUDED.display_name != '' THEN EXCLUDED.display_name ELSE display_name END",
        },
      },
      db.dialect,
    ),
    [tenantIdOf(accountId), accountId, userId, displayName, 1, now, now],
  );
}

/** accountId bỏ trống = mọi account */
export async function listContacts(params: {
  accountId?: string;
  query?: string;
  limit?: number;
  offset?: number;
}): Promise<ContactRow[]> {
  const acc = params.accountId ?? "";
  const like = likeParam(params.query);
  const rows = await getDb().all<Row>(
    `SELECT account_id, user_id, display_name, first_seen, last_seen, message_count
     FROM contacts
     WHERE (? = '' OR account_id = ?) AND (display_name LIKE ? OR user_id LIKE ?)
     ORDER BY last_seen DESC
     LIMIT ? OFFSET ?`,
    [acc, acc, like, like, intParam(params.limit, 50), intParam(params.offset, 0)],
  );
  return rows.map(toRow);
}

/**
 * Backfill contact từ messages cũ - chỉ dựng được cho chat riêng (thread_id
 * chính là user ID của đối phương). Chỉ chạy khi bảng còn trống.
 */
export async function backfillContactsFromDirectMessages(): Promise<number> {
  const db = getDb();
  const count = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM contacts"))?.n ?? 0);
  if (count > 0) return 0;

  const r = await db.run(`
      INSERT INTO contacts (tenant_id, account_id, user_id, display_name, first_seen, last_seen, message_count)
      SELECT MAX(m.tenant_id), m.account_id, m.thread_id,
             COALESCE(MAX(m.sender_name), ''),
             MIN(m.created_at), MAX(m.created_at), COUNT(*)
      FROM messages m
      WHERE m.role = 'user'
      GROUP BY m.account_id, m.thread_id
      HAVING COUNT(DISTINCT m.sender_name) = 1
    `);
  return r.changes;
}
