/**
 * Bizcity Central Brain - migration 031: skill_plans (PHASE-0.101 S102-B9, doc 102 §6.9, D102-8).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — kế hoạch máy đọc (`skill-plan@1`) cell dịch từ lời dặn của chủ (SKILL.md).
// BỘ ĐỆM DẪN XUẤT (R-M595): nguồn sự thật vẫn là file skill ở client; dòng này dựng lại được bất cứ lúc nào từ thân skill, khoá theo
// `body_hash`. KHÔNG lưu thân skill. Một dòng / (tenant, skill). `plan_json` ≤ 4 KB.

export const SQLITE_SKILL_PLANS = `
  CREATE TABLE IF NOT EXISTS skill_plans (
    tenant_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    body_hash TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'queued',
    plan_json TEXT NOT NULL DEFAULT '',
    error_code TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    compiled_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, name)
  );
`;

export const MYSQL_SKILL_PLANS = `
CREATE TABLE IF NOT EXISTS skill_plans (
  tenant_id BIGINT NOT NULL,
  name VARCHAR(64) NOT NULL,
  body_hash VARCHAR(32) NOT NULL DEFAULT '',
  version INT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  plan_json MEDIUMTEXT NOT NULL,
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  model VARCHAR(120) NOT NULL DEFAULT '',
  compiled_at VARCHAR(32) NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — migration 032: lịch chạy skill (D102-5) — tên skill ghim của dòng scheduled_jobs kind=agent; NULL = lịch thường
export const SQLITE_SCHEDULED_JOBS_SKILL_COLUMN = ["skill_name", "TEXT"] as const;
export const MYSQL_SCHEDULED_JOBS_SKILL = "ALTER TABLE scheduled_jobs ADD COLUMN skill_name VARCHAR(64) NULL";
