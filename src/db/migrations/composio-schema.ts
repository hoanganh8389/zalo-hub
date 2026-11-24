/**
 * Bizcity Central Brain - migration 042: Composio connection layer of the cell (PHASE-0.113).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-15 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2 — Composio holds the OAuth tokens; the cell holds only ids + who owns them

/**
 * composio_connections: one row per Composio connected account a tenant started from the cell.
 *   connected_account_id is Composio's id ("ca_…"); composio user_id is always `bzc_t<tenant_id>` (derived, never stored from input).
 *   No token column on purpose: Composio keeps and refreshes the provider tokens (R-SECRETS: nothing to leak here).
 * composio_pages: the Facebook Pages a tenant SELECTED from one Facebook connection (spec §3.1 step 6). A page id belongs to ONE tenant.
 *   automation_mode: manual (default, MVP) | assisted | auto — only `manual` is honoured in 0.113 (others refused at write time).
 * composio_actions: every WRITE the cell may perform through Composio (comment reply, Messenger send, page post) — the draft, the
 *   approval and the result in one row = logical `message_tasks` + `integration_audit_logs` of the spec. args_json is the exact
 *   argument set that will run on approve (hash pinned), so what the owner approved is what is sent.
 */

export const SQLITE_COMPOSIO = `
  CREATE TABLE IF NOT EXISTS composio_connections (
    connected_account_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    toolkit TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'INITIATED',
    label TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_composio_conn_tenant ON composio_connections (tenant_id, toolkit);

  CREATE TABLE IF NOT EXISTS composio_pages (
    page_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    connected_account_id TEXT NOT NULL,
    page_name TEXT NOT NULL DEFAULT '',
    automation_mode TEXT NOT NULL DEFAULT 'manual',
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_composio_pages_tenant ON composio_pages (tenant_id);

  CREATE TABLE IF NOT EXISTS composio_actions (
    id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    tool_slug TEXT NOT NULL,
    connected_account_id TEXT NOT NULL,
    page_id TEXT NOT NULL DEFAULT '',
    target_ref TEXT NOT NULL DEFAULT '',
    args_json TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    requested_by TEXT NOT NULL DEFAULT '',
    decided_by TEXT NOT NULL DEFAULT '',
    result_ref TEXT NOT NULL DEFAULT '',
    error_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    decided_at TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_composio_actions_tenant ON composio_actions (tenant_id, status, created_at);
`;

export const MYSQL_COMPOSIO = [
  `CREATE TABLE IF NOT EXISTS composio_connections (
  connected_account_id VARCHAR(80) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  toolkit VARCHAR(40) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'INITIATED',
  label VARCHAR(191) NOT NULL DEFAULT '',
  created_by VARCHAR(64) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_composio_conn_tenant (tenant_id, toolkit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS composio_pages (
  page_id VARCHAR(40) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  connected_account_id VARCHAR(80) NOT NULL,
  page_name VARCHAR(191) NOT NULL DEFAULT '',
  automation_mode VARCHAR(12) NOT NULL DEFAULT 'manual',
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_composio_pages_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS composio_actions (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  kind VARCHAR(32) NOT NULL,
  tool_slug VARCHAR(80) NOT NULL,
  connected_account_id VARCHAR(80) NOT NULL,
  page_id VARCHAR(40) NOT NULL DEFAULT '',
  target_ref VARCHAR(191) NOT NULL DEFAULT '',
  args_json MEDIUMTEXT NOT NULL,
  args_hash CHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  requested_by VARCHAR(64) NOT NULL DEFAULT '',
  decided_by VARCHAR(64) NOT NULL DEFAULT '',
  result_ref VARCHAR(191) NOT NULL DEFAULT '',
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  decided_at VARCHAR(32) NOT NULL DEFAULT '',
  KEY idx_composio_actions_tenant (tenant_id, status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];

export const COMPOSIO_TABLES = ["composio_connections", "composio_pages", "composio_actions"] as const;
