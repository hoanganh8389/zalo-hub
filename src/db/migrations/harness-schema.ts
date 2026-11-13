/**
 * Bizcity Central Brain - migration 027: harness_jobs + harness_events (PHASE-0.101 S101-B6, doc 70 §3 L2).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — sổ việc harness (nghiên cứu sâu) và từng lần gọi tool của nó. KHÔNG lưu args, câu lệnh
// hay nội dung tool trả về (L2/L6): `args_hash` 16 hex, `user_hash` như principal. `result_json` là kết quả cuối (harness-job@1 §3.2: summary/evidence/
// proposal/candidate_skill, ≤ 64 KB) để tab "Thử kịch bản tự do" và chat đọc lại — giữ 30 ngày cùng dòng việc (L4). Dữ liệu vận hành của chính cell (R-MEMORY-5-95 nhóm f).

export const SQLITE_HARNESS_JOBS = `
  CREATE TABLE IF NOT EXISTS harness_jobs (
    job_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'owner',
    kind TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'live',
    case_id TEXT NOT NULL DEFAULT '',
    ladder TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    caps_json TEXT NOT NULL DEFAULT '{}',
    steps INTEGER NOT NULL DEFAULT 0,
    tool_calls INTEGER NOT NULL DEFAULT 0,
    web_fetch INTEGER NOT NULL DEFAULT 0,
    duration_s INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    error_code TEXT NOT NULL DEFAULT '',
    cap_reason TEXT NOT NULL DEFAULT '',
    stop_requested INTEGER NOT NULL DEFAULT 0,
    deliver TEXT NOT NULL DEFAULT 'none',
    result_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_harness_jobs_account ON harness_jobs (tenant_id, account_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_harness_jobs_status ON harness_jobs (status, created_at);

  CREATE TABLE IF NOT EXISTS harness_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    tool TEXT NOT NULL DEFAULT '',
    owner TEXT NOT NULL DEFAULT '',
    args_hash TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ok',
    error_code TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_harness_events_job ON harness_events (job_id, seq);
`;

export const MYSQL_HARNESS_JOBS = `
CREATE TABLE IF NOT EXISTS harness_jobs (
  job_id VARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  user_hash VARCHAR(128) NOT NULL DEFAULT '',
  role VARCHAR(12) NOT NULL DEFAULT 'owner',
  kind VARCHAR(32) NOT NULL DEFAULT '',
  mode VARCHAR(8) NOT NULL DEFAULT 'live',
  case_id VARCHAR(40) NOT NULL DEFAULT '',
  ladder VARCHAR(8) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  caps_json TEXT NOT NULL,
  steps INT NOT NULL DEFAULT 0,
  tool_calls INT NOT NULL DEFAULT 0,
  web_fetch INT NOT NULL DEFAULT 0,
  duration_s INT NOT NULL DEFAULT 0,
  cost_usd DOUBLE NOT NULL DEFAULT 0,
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  cap_reason VARCHAR(40) NOT NULL DEFAULT '',
  stop_requested TINYINT NOT NULL DEFAULT 0,
  deliver VARCHAR(8) NOT NULL DEFAULT 'none',
  result_json MEDIUMTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  started_at VARCHAR(32) NULL,
  finished_at VARCHAR(32) NULL,
  KEY idx_harness_jobs_account (tenant_id, account_id, created_at),
  KEY idx_harness_jobs_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

export const MYSQL_HARNESS_EVENTS = `
CREATE TABLE IF NOT EXISTS harness_events (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_id VARCHAR(64) NOT NULL,
  seq INT NOT NULL,
  kind VARCHAR(16) NOT NULL,
  tool VARCHAR(80) NOT NULL DEFAULT '',
  owner VARCHAR(40) NOT NULL DEFAULT '',
  args_hash CHAR(16) NOT NULL DEFAULT '',
  duration_ms INT NOT NULL DEFAULT 0,
  status VARCHAR(12) NOT NULL DEFAULT 'ok',
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  at VARCHAR(32) NOT NULL,
  KEY idx_harness_events_job (job_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

// [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23/B24/B28 — migration 030: nguồn gốc việc (`origin` chat|anomaly|wp_test|dashboard_try,
// `origin_ref` = trace id lượt chat / id lịch / mã ca thử), token theo việc cho MỌI tenant (kể cả tenant 0 — "ghi như tenant khác", Q-H2), token + chi phí
// theo từng bước LLM trong `harness_events`. Không nội dung, không args (L2/L6).
export const SQLITE_HARNESS_030_COLUMNS: readonly (readonly [string, string, string])[] = [
  ["harness_jobs", "origin", "TEXT NOT NULL DEFAULT ''"],
  ["harness_jobs", "origin_ref", "TEXT NOT NULL DEFAULT ''"],
  ["harness_jobs", "input_tokens", "INTEGER NOT NULL DEFAULT 0"],
  ["harness_jobs", "output_tokens", "INTEGER NOT NULL DEFAULT 0"],
  ["harness_events", "tokens_in", "INTEGER NOT NULL DEFAULT 0"],
  ["harness_events", "tokens_out", "INTEGER NOT NULL DEFAULT 0"],
  ["harness_events", "cost_usd", "REAL NOT NULL DEFAULT 0"],
];

export const MYSQL_HARNESS_030_JOBS = `ALTER TABLE harness_jobs ADD COLUMN origin VARCHAR(16) NOT NULL DEFAULT '', ADD COLUMN origin_ref VARCHAR(128) NOT NULL DEFAULT '', ADD COLUMN input_tokens INT NOT NULL DEFAULT 0, ADD COLUMN output_tokens INT NOT NULL DEFAULT 0`;
export const MYSQL_HARNESS_030_EVENTS = `ALTER TABLE harness_events ADD COLUMN tokens_in INT NOT NULL DEFAULT 0, ADD COLUMN tokens_out INT NOT NULL DEFAULT 0, ADD COLUMN cost_usd DECIMAL(12,6) NOT NULL DEFAULT 0`;
