// @axis twin-agent-axis@1 pack projection-pack@1
/**
 * PHASE-0.87 BC-2/BC-3 - migration 014.
 *  - `accounts.owner_agent_json`: bundle block `owner_agent` (owner-agent-block@1 §4), JSON, NULL = not sent.
 *  - `projection_packs`: ONE row per (tenant, account, kind) holding the whole pack (projection-pack@1 §7). One table
 *    instead of pack + item tables (R-LEAN-4: fewer tables); a pack is small (page <= 256 KB, capped per tenant) and is
 *    always replaced whole, so a single-row upsert IS the atomic replace. `user_hash` is the owner the pack belongs to
 *    (`owner_knowledge`/`notebook_meta` are per user, agent-mode-access@1 §5).
 */
export const SQLITE_PROJECTION_PACKS = `
  CREATE TABLE IF NOT EXISTS projection_packs (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '',
    as_of TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    item_count INTEGER NOT NULL DEFAULT 0,
    items TEXT NOT NULL,
    stale INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id, kind)
  );
`;

export const MYSQL_PROJECTION_PACKS = `
CREATE TABLE IF NOT EXISTS projection_packs (
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  kind VARCHAR(40) NOT NULL,
  user_hash VARCHAR(128) NOT NULL DEFAULT '',
  version VARCHAR(64) NOT NULL DEFAULT '',
  as_of VARCHAR(40) NOT NULL DEFAULT '',
  bytes BIGINT NOT NULL DEFAULT 0,
  item_count INT NOT NULL DEFAULT 0,
  items LONGTEXT NOT NULL,
  stale TINYINT NOT NULL DEFAULT 0,
  synced_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, account_id, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

export const MYSQL_OWNER_AGENT_COLUMN = "ALTER TABLE accounts ADD COLUMN owner_agent_json TEXT NULL;";

/**
 * PHASE-0.87 W2-9 - migration 015 (projection-pack@1.2.0, doc 50 §5.3): `projection_packs` key becomes
 * (tenant_id, account_id, kind, user_hash) so the owner and each staff member of a number keep their own per-person
 * packs. Old rows stay valid: owner rows already carry the owner's user_hash; site-wide kinds (sales/orders/customers/
 * stock) are moved to user_hash '' - the single per-account copy (store.ts SITE_PACK_HASH).
 * SQLite cannot change a PRIMARY KEY in place ⇒ rebuild + copy + rename (the table has no triggers: created after 004).
 */
const SITE_KINDS_SQL = "('sales', 'orders', 'customers', 'stock')";

export const SQLITE_PROJECTION_PACKS_PRINCIPAL = `
  CREATE TABLE projection_packs_015 (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '',
    as_of TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    item_count INTEGER NOT NULL DEFAULT 0,
    items TEXT NOT NULL,
    stale INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id, kind, user_hash)
  );
  INSERT INTO projection_packs_015 (tenant_id, account_id, kind, user_hash, version, as_of, bytes, item_count, items, stale, synced_at)
    SELECT tenant_id, account_id, kind, CASE WHEN kind IN ${SITE_KINDS_SQL} THEN '' ELSE user_hash END,
           version, as_of, bytes, item_count, items, stale, synced_at
    FROM projection_packs;
  DROP TABLE projection_packs;
  ALTER TABLE projection_packs_015 RENAME TO projection_packs;
`;

export const MYSQL_PROJECTION_PACKS_PRINCIPAL = [
  `UPDATE projection_packs SET user_hash = '' WHERE kind IN ${SITE_KINDS_SQL};`,
  "ALTER TABLE projection_packs DROP PRIMARY KEY, ADD PRIMARY KEY (tenant_id, account_id, kind, user_hash);",
];
