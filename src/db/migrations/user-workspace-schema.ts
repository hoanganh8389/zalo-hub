/**
 * Bizcity Central Brain - migration 050: per-person workspace snapshot (PHASE-0.116 S116-I5).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5

/**
 * user_workspaces   ONE row per (tenant, person): the latest `user-workspace@1` bundle the site built and the Hub carried.
 *   user_ref   the site's user_hash (64 hex) — never a raw WP id, phone or email
 *   rev        the site's revision; only a HIGHER rev replaces the row (an older bundle can never widen permissions)
 *   bundle     the validated bundle as JSON (executors are NOT in it: the cell computes them, D116-38)
 */
export const SQLITE_USER_WORKSPACES = `
  CREATE TABLE IF NOT EXISTS user_workspaces (
    tenant_id INTEGER NOT NULL,
    user_ref TEXT NOT NULL,
    rev INTEGER NOT NULL,
    bundle TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, user_ref)
  );
`;

export const MYSQL_USER_WORKSPACES = [
  `CREATE TABLE IF NOT EXISTS user_workspaces (
  tenant_id BIGINT NOT NULL,
  user_ref CHAR(64) NOT NULL,
  rev INT NOT NULL,
  bundle MEDIUMTEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, user_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
