/**
 * Bizcity Central Brain - migration 038: channel_routes + channel_connections, the cell-side home of a customer-care channel
 * that Meta calls DIRECTLY (PHASE-0.109 round 2: Messenger webhook -> cell, no PHP on the message path).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9/B13 — secrets are AES-256-GCM `secret-cipher` payloads (same key as the Zalo session cookie, Q109-R2-2), never logged

/**
 * channel_routes: one row per Meta APP the cell serves.
 *   route_id 'shared'  -> the BizCity shared app (secret + verify token come from env, the row holds none)
 *   route_id '<random>' -> a client's own app (option "App của bạn"): app secret + verify token live here, encrypted
 * channel_connections: one row per PAGE (platform, channel_ref) -> tenant, Guru, switches, tool list, page token (encrypted), last_in_at
 *   (ISO time Meta last delivered a customer message for the page - the server-side proof of the setup checklist "Facebook đã gọi tới").
 */

export const SQLITE_CHANNEL_HOOK = `
  CREATE TABLE IF NOT EXISTS channel_routes (
    route_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'own',
    app_secret_enc TEXT NOT NULL DEFAULT '',
    verify_token_enc TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_channel_routes_tenant ON channel_routes (tenant_id);

  CREATE TABLE IF NOT EXISTS channel_connections (
    platform TEXT NOT NULL,
    channel_ref TEXT NOT NULL,
    tenant_id INTEGER NOT NULL,
    route_id TEXT NOT NULL DEFAULT 'shared',
    enabled INTEGER NOT NULL DEFAULT 1,
    guru_id INTEGER NOT NULL DEFAULT 0,
    tools_off TEXT NOT NULL DEFAULT '',
    page_token_enc TEXT NOT NULL DEFAULT '',
    last_in_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (platform, channel_ref)
  );
  CREATE INDEX IF NOT EXISTS idx_channel_connections_tenant ON channel_connections (tenant_id, platform);
`;

export const MYSQL_CHANNEL_HOOK = [
  `CREATE TABLE IF NOT EXISTS channel_routes (
  route_id VARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  source VARCHAR(8) NOT NULL DEFAULT 'own',
  app_secret_enc TEXT NOT NULL,
  verify_token_enc TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_channel_routes_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS channel_connections (
  platform VARCHAR(24) NOT NULL,
  channel_ref VARCHAR(64) NOT NULL,
  tenant_id BIGINT NOT NULL,
  route_id VARCHAR(64) NOT NULL DEFAULT 'shared',
  enabled TINYINT NOT NULL DEFAULT 1,
  guru_id INT NOT NULL DEFAULT 0,
  tools_off TEXT NOT NULL,
  page_token_enc TEXT NOT NULL,
  last_in_at VARCHAR(32) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (platform, channel_ref),
  KEY idx_channel_connections_tenant (tenant_id, platform)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L27 — where the Page feed events (comments) of an app go back to (the site's ?fbhook=1); "" = none
export const MYSQL_CHANNEL_ROUTE_RELAY = "ALTER TABLE channel_routes ADD COLUMN relay_url VARCHAR(300) NOT NULL DEFAULT ''";
