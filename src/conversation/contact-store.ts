import { getDb, nowIso } from "../db/index.js";
import { intParam, likeParam, upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * PHASE-0.90 (R-CONTACT-ID, contact-identity@1): one row = one person on ONE channel. The key is
 * (tenant_id, platform, channel_ref, platform_uid); tenant always comes from the account, never from a caller.
 */
export const CONTACT_PLATFORMS = ["zalo", "zalo_oa", "zalo_bot", "wp", "web_guest", "fb", "fb_group", "messenger", "ig", "tiktok_shop", "shopee", "telegram"] as const;
export type ContactPlatform = (typeof CONTACT_PLATFORMS)[number];
export type ContactKey = { platform: ContactPlatform; channelRef: string; platformUid: string };

/** Zalo Cá nhân: the channel that received the message is the number (account), the person is the sender UID */
export const zaloContactKey = (accountId: string, uid: string): ContactKey => ({ platform: "zalo", channelRef: accountId, platformUid: uid });

export type ContactRow = {
  accountId: string;
  userId: string;
  displayName: string;
  firstSeen: string;
  lastSeen: string;
  messageCount: number;
  platform: string;
  channelRef: string;
  platformUid: string;
  personId: string | null;
};

type Row = {
  account_id: string;
  user_id: string;
  display_name: string;
  first_seen: string;
  last_seen: string;
  message_count: number;
  platform?: string;
  channel_ref?: string;
  platform_uid?: string;
  person_id?: string | null;
};

const toRow = (r: Row): ContactRow => ({
  accountId: r.account_id,
  userId: r.user_id,
  displayName: r.display_name,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
  messageCount: Number(r.message_count),
  platform: r.platform ?? "zalo",
  channelRef: r.channel_ref || r.account_id,
  platformUid: r.platform_uid || r.user_id,
  personId: r.person_id ?? null,
});

/**
 * Ghi nhận 1 tin đến từ người này ("auto-collected" như GoClaw - ghi cả người
 * bị allowlist chặn để thấy ai đã từng nhắn tới bot).
 */
export async function recordContactActivity(accountId: string, userId: string, displayName: string, key?: ContactKey): Promise<void> {
  if (!userId) return; // payload thiếu uidFrom - không có gì để ghi
  const db = getDb();
  const now = nowIso();
  await db.run(
    upsertSql(
      {
        table: "contacts",
        insert: ["tenant_id", "account_id", "user_id", "platform", "channel_ref", "platform_uid", "display_name", "message_count", "first_seen", "last_seen"],
        conflict: ["account_id", "user_id"],
        update: {
          message_count: "message_count + 1",
          last_seen: "EXCLUDED.last_seen",
          display_name: "CASE WHEN EXCLUDED.display_name != '' THEN EXCLUDED.display_name ELSE display_name END",
        },
      },
      db.dialect,
    ),
    // Zalo (default): the number received it, the sender UID is the person. Other channels pass their own key (web: the site)
    [tenantIdOf(accountId), accountId, userId, key?.platform ?? "zalo", key?.channelRef ?? accountId, key?.platformUid ?? userId, displayName, 1, now, now],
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
    `SELECT account_id, user_id, display_name, first_seen, last_seen, message_count, platform, channel_ref, platform_uid, person_id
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
      INSERT INTO contacts (tenant_id, account_id, user_id, platform, channel_ref, platform_uid, display_name, first_seen, last_seen, message_count)
      SELECT MAX(m.tenant_id), m.account_id, m.thread_id, 'zalo', m.account_id, m.thread_id,
             COALESCE(MAX(m.sender_name), ''),
             MIN(m.created_at), MAX(m.created_at), COUNT(*)
      FROM messages m
      WHERE m.role = 'user'
      GROUP BY m.account_id, m.thread_id
      HAVING COUNT(DISTINCT m.sender_name) = 1
    `);
  return r.changes;
}

const COLS = "account_id, user_id, display_name, first_seen, last_seen, message_count, platform, channel_ref, platform_uid, person_id";

/** R-CID-1: one row by the full key, scoped to the tenant (never a bare platform uid) */
export async function getContactByKey(tenantId: number, key: ContactKey): Promise<ContactRow | null> {
  const r = await getDb().get<Row>(
    `SELECT ${COLS} FROM contacts WHERE tenant_id = ? AND platform = ? AND channel_ref = ? AND platform_uid = ?`,
    [tenantId, key.platform, key.channelRef, key.platformUid],
  );
  return r ? toRow(r) : null;
}

/** Every channel row of one person in one tenant (R-CID-5: never across tenants) */
export async function listContactsOfPerson(tenantId: number, personId: string): Promise<ContactRow[]> {
  if (!personId) return [];
  const rows = await getDb().all<Row>(`SELECT ${COLS} FROM contacts WHERE tenant_id = ? AND person_id = ? ORDER BY last_seen DESC`, [tenantId, personId]);
  return rows.map(toRow);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * R-CID-6: the ONLY writer of `person_id`. Callers must hold a proof (a = verified owner/staff binding from the bundle,
 * b = site CRM link, c = platform confirmation) - this function does not guess. Zalo rows are created when missing so a
 * verified owner who has not written yet is still linked. Returns false on a malformed person id (nothing written).
 */
export async function linkContactToPerson(accountId: string, key: ContactKey, personId: string, displayName = ""): Promise<boolean> {
  if (!UUID_RE.test(personId) || !key.platformUid || !key.channelRef) return false;
  const db = getDb();
  const now = nowIso();
  const tenantId = tenantIdOf(accountId);
  // Zalo keeps the legacy PK (account_id, user_id); other platforms use their own key under the same account row
  // web uses the SAME legacy id as the web turn's synthetic sender (`wp:<uid>`), so a link and a later turn hit one row
  const userId = key.platform === "zalo" ? key.platformUid : key.platform === "wp" ? `wp:${key.platformUid}` : `${key.platform}:${key.channelRef}:${key.platformUid}`;
  await db.run(
    upsertSql(
      {
        table: "contacts",
        insert: ["tenant_id", "account_id", "user_id", "platform", "channel_ref", "platform_uid", "person_id", "display_name", "message_count", "first_seen", "last_seen"],
        conflict: ["account_id", "user_id"],
        // the legacy id (account_id, user_id) can collide across channels (two sites, same wp user id under one account): never
        // re-point a row that belongs to another channel key - the new UNIQUE key is the truth
        update: { person_id: "CASE WHEN channel_ref = EXCLUDED.channel_ref AND platform_uid = EXCLUDED.platform_uid THEN EXCLUDED.person_id ELSE person_id END" },
      },
      db.dialect,
    ),
    [tenantId, accountId, userId, key.platform, key.channelRef, key.platformUid, personId.toLowerCase(), displayName, 0, now, now],
  );
  const after = await getContactByKey(tenantId, key);
  return after?.personId === personId.toLowerCase();
}
