/**
 * Bizcity Central Brain - migration 023: scenario_match_log, nhật ký nhận diện kịch bản (PHASE-0.94 S94-B3, doc 10 D94-14).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — câu chỉ giữ 60 ký tự đầu đã che SĐT/email + 16 hex sha256; không UID; 7 ngày, ≤ 500 dòng/số
// (R-MEMORY-5-95: dữ liệu vận hành của chính cell, nhóm (f)). `top` = JSON [{slug,score,strength,status}] ≤ 3.

export const SQLITE_SCENARIO_MATCH_LOG = `
  CREATE TABLE IF NOT EXISTS scenario_match_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    at TEXT NOT NULL,
    role TEXT NOT NULL,
    text_preview TEXT NOT NULL DEFAULT '',
    text_hash TEXT NOT NULL DEFAULT '',
    top TEXT NOT NULL DEFAULT '[]',
    chosen_slug TEXT NOT NULL DEFAULT '',
    would TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_scenario_match_log_account ON scenario_match_log (tenant_id, account_id, at);
`;

export const MYSQL_SCENARIO_MATCH_LOG = `
CREATE TABLE IF NOT EXISTS scenario_match_log (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  at VARCHAR(32) NOT NULL,
  role VARCHAR(12) NOT NULL,
  text_preview VARCHAR(80) NOT NULL DEFAULT '',
  text_hash CHAR(16) NOT NULL DEFAULT '',
  top TEXT NOT NULL,
  chosen_slug VARCHAR(80) NOT NULL DEFAULT '',
  would VARCHAR(32) NOT NULL DEFAULT '',
  outcome VARCHAR(32) NOT NULL DEFAULT '',
  KEY idx_scenario_match_log_account (tenant_id, account_id, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
