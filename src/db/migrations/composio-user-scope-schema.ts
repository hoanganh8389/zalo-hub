/**
 * Bizcity Central Brain - migration 049: Composio connections belong to a PERSON (PHASE-0.116 Lane B).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-16 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — owner_user_ref · scope · composio_user_id · default_slot on composio_connections; owner / actor refs on composio_actions

/**
 * composio_connections.owner_user_ref    `user_ref` (the site's user_hash) of the person who owns the login; '' = not assigned (a `user` row with no owner is usable by NOBODY — fail-closed)
 * composio_connections.scope             `user` = one person's Gmail / Drive / Sheets… (default for new rows) · `shop` = the shop's Facebook Page login (poller, replies, the 20h report)
 * composio_connections.composio_user_id  the Composio user the login was created under — STORED, never re-derived: logins made before this migration live under `bzc_t<tenant>`
 * composio_connections.default_slot      = toolkit when this row is the person's default for it, else NULL; the unique index lets a person have exactly ONE default per toolkit
 * composio_actions.owner_user_ref        owner of the connection a draft runs on, at draft time ('' for a shop-scope / Facebook page draft)
 * composio_actions.actor_user_ref        who asked for the draft
 * composio_actions.decided_by_ref        who approved / rejected it
 * Old rows: Facebook ⇒ scope `shop`; everything else ⇒ `user` with no owner (nobody until an admin assigns it); composio_user_id = bzc_t<tenant>. Idempotent.
 * Rollback: only columns were added; the previous image ignores them. COMPOSIO_USER_SCOPE=off restores the pre-049 behaviour.
 */
export const SQLITE_COMPOSIO_USER_SCOPE_COLUMNS = [
  { table: "composio_connections", col: "owner_user_ref", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_connections", col: "scope", def: "TEXT NOT NULL DEFAULT 'user'" },
  { table: "composio_connections", col: "composio_user_id", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_connections", col: "default_slot", def: "TEXT NULL" },
  { table: "composio_actions", col: "owner_user_ref", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_actions", col: "actor_user_ref", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_actions", col: "decided_by_ref", def: "TEXT NOT NULL DEFAULT ''" },
] as const;

export const SQLITE_COMPOSIO_USER_SCOPE_AFTER = `
  CREATE INDEX IF NOT EXISTS idx_cc_owner ON composio_connections (tenant_id, owner_user_ref, toolkit, status);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_cc_default ON composio_connections (tenant_id, owner_user_ref, default_slot);
  CREATE INDEX IF NOT EXISTS idx_ca_owner ON composio_actions (tenant_id, owner_user_ref, status, created_at);
  UPDATE composio_connections SET scope = CASE WHEN toolkit = 'facebook' THEN 'shop' ELSE 'user' END, composio_user_id = 'bzc_t' || tenant_id WHERE composio_user_id = '';
`;

export const MYSQL_COMPOSIO_USER_SCOPE = [
  "ALTER TABLE composio_connections ADD COLUMN owner_user_ref CHAR(64) NOT NULL DEFAULT '', ADD COLUMN scope VARCHAR(8) NOT NULL DEFAULT 'user', ADD COLUMN composio_user_id VARCHAR(80) NOT NULL DEFAULT '', ADD COLUMN default_slot VARCHAR(40) NULL",
  "ALTER TABLE composio_actions ADD COLUMN owner_user_ref CHAR(64) NOT NULL DEFAULT '', ADD COLUMN actor_user_ref CHAR(64) NOT NULL DEFAULT '', ADD COLUMN decided_by_ref CHAR(64) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_connections ADD KEY idx_cc_owner (tenant_id, owner_user_ref, toolkit, status), ADD UNIQUE KEY uq_cc_default (tenant_id, owner_user_ref, default_slot)",
  "ALTER TABLE composio_actions ADD KEY idx_ca_owner (tenant_id, owner_user_ref, status, created_at)",
  "UPDATE composio_connections SET scope = CASE WHEN toolkit = 'facebook' THEN 'shop' ELSE 'user' END, composio_user_id = CONCAT('bzc_t', tenant_id) WHERE composio_user_id = ''",
];
