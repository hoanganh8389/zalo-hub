/**
 * Bizcity Central Brain - migration 024: memory_summaries, thang tóm tắt theo tầng client › kênh › nhóm › chat › người (PHASE-0.94 doc 20 D94-30)
 * + cột memories.pending_push (D94-35: fact dài hạn chờ đẩy về client qua MCP memory.save).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-1 — R-M595-2(b)/3: cell chỉ giữ TÓM TẮT theo phạm vi, có `as_of`, có `bytes` để đo 5 %.
// scope ∈ client (scope_key '') · channel (channel_ref = account id) · group (group id) · thread (chat id) · person (person_id hoặc platform:uid).

export const SQLITE_MEMORY_SUMMARIES = `
  CREATE TABLE IF NOT EXISTS memory_summaries (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    scope_key TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    as_of TEXT NOT NULL DEFAULT '',
    covers_to INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (account_id, scope, scope_key)
  );
  CREATE INDEX IF NOT EXISTS idx_memory_summaries_tenant ON memory_summaries (tenant_id, scope, updated_at);
`;
export const SQLITE_MEMORIES_PENDING_PUSH = "ALTER TABLE memories ADD COLUMN pending_push INTEGER NOT NULL DEFAULT 0";

export const MYSQL_MEMORY_SUMMARIES = `
CREATE TABLE IF NOT EXISTS memory_summaries (
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  scope VARCHAR(8) NOT NULL,
  scope_key VARCHAR(190) NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  as_of VARCHAR(32) NOT NULL DEFAULT '',
  covers_to BIGINT NOT NULL DEFAULT 0,
  bytes INT NOT NULL DEFAULT 0,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (account_id, scope, scope_key),
  KEY idx_memory_summaries_tenant (tenant_id, scope, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
export const MYSQL_MEMORIES_PENDING_PUSH = "ALTER TABLE memories ADD COLUMN pending_push TINYINT NOT NULL DEFAULT 0";
