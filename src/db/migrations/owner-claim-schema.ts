/**
 * Bizcity Central Brain - migration 021: owner_claims, mã BIZ ###### để site biết UID Zalo cá nhân của chủ/nhân sự một số (owner-uid-claim@1).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — chỉ giữ sha256 của mã, không giữ mã; mốc thời gian ISO giây (so chuỗi)

export const SQLITE_OWNER_CLAIMS = `
  CREATE TABLE IF NOT EXISTS owner_claims (
    claim_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    role TEXT NOT NULL,
    code_sha256 TEXT NOT NULL,
    site_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    uid TEXT NULL,
    expires_at TEXT NOT NULL,
    claimed_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_owner_claims_account ON owner_claims (account_id, status);
`;

/**
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — migration 028: owner-uid-claim@1.1.0 `greeting` (câu site soạn, cell nói lúc nhận mã).
 * SQLite dùng addColumnIfMissing trong index.ts; MySQL ALTER một lần (021 tạo bảng không có cột này nên không trùng).
 */
export const MYSQL_OWNER_CLAIMS_GREETING = `ALTER TABLE owner_claims ADD COLUMN greeting VARCHAR(400) NOT NULL DEFAULT '';`;

export const MYSQL_OWNER_CLAIMS = `
CREATE TABLE IF NOT EXISTS owner_claims (
  claim_id VARCHAR(32) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  role VARCHAR(8) NOT NULL,
  code_sha256 CHAR(64) NOT NULL,
  site_name VARCHAR(160) NOT NULL DEFAULT '',
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  uid VARCHAR(64) NULL,
  expires_at VARCHAR(32) NOT NULL,
  claimed_at VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_owner_claims_account (account_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
