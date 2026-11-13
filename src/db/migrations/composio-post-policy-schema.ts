/**
 * Bizcity Central Brain - migration 051: per-tenant "do Fanpage posts need approval?" switch (PHASE-0.116 S116-L6).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 16:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — owner 2026-10-17: the default is "post at once"; a person who prefers to approve switches it ON

/**
 * composio_post_policy  ONE row per tenant, only after the owner changed it (no row = the cell default COMPOSIO_FB_POST_APPROVAL, which is "no approval").
 *   approval            1 = a Fanpage post stays a draft until "duyệt <mã>", 0 = it is published at once
 */
export const SQLITE_COMPOSIO_POST_POLICY = `
  CREATE TABLE IF NOT EXISTS composio_post_policy (
    tenant_id INTEGER NOT NULL PRIMARY KEY,
    approval INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
`;

export const MYSQL_COMPOSIO_POST_POLICY = [
  `CREATE TABLE IF NOT EXISTS composio_post_policy (
  tenant_id BIGINT NOT NULL PRIMARY KEY,
  approval TINYINT NOT NULL DEFAULT 0,
  updated_by VARCHAR(64) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
