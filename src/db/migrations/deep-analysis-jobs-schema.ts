/**
 * Bizcity Central Brain - migration 033: deep_analysis_jobs (PHASE-0.99 S99-P27, doc 70 §3.1d).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — sổ việc "MPR deep research" (`da_…`) trên cell: lúc xếp (mảng, 120 ký tự câu hỏi,
// phạm vi sổ, cửa mcp/outbox) và lúc site gửi kết quả (ok, ms, số trích dẫn, độ dài câu trả lời). KHÔNG lưu câu trả lời hay nguồn — chỉ số đếm.
// `cancelled` = chủ nói "dừng": site vẫn chạy, cell không gửi kết quả (Q99-10). Dữ liệu vận hành của cell (R-MEMORY-5-95 nhóm f), giữ 30 ngày.

export const SQLITE_DEEP_ANALYSIS_JOBS = `
  CREATE TABLE IF NOT EXISTS deep_analysis_jobs (
    job_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    vertical TEXT NOT NULL DEFAULT '',
    question TEXT NOT NULL DEFAULT '',
    notebook_ids TEXT NOT NULL DEFAULT '[]',
    route_rule TEXT NOT NULL DEFAULT '',
    via TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    trace_id TEXT NOT NULL DEFAULT '',
    citations INTEGER NOT NULL DEFAULT 0,
    answer_chars INTEGER NOT NULL DEFAULT 0,
    duration_s INTEGER NOT NULL DEFAULT 0,
    error_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_deep_jobs_account ON deep_analysis_jobs (tenant_id, account_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_deep_jobs_status ON deep_analysis_jobs (status, created_at);
`;

export const MYSQL_DEEP_ANALYSIS_JOBS = `
CREATE TABLE IF NOT EXISTS deep_analysis_jobs (
  job_id VARCHAR(80) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  user_hash VARCHAR(128) NOT NULL DEFAULT '',
  vertical VARCHAR(24) NOT NULL DEFAULT '',
  question VARCHAR(240) NOT NULL DEFAULT '',
  notebook_ids VARCHAR(200) NOT NULL DEFAULT '[]',
  route_rule VARCHAR(8) NOT NULL DEFAULT '',
  via VARCHAR(12) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  trace_id VARCHAR(128) NOT NULL DEFAULT '',
  citations INT NOT NULL DEFAULT 0,
  answer_chars INT NOT NULL DEFAULT 0,
  duration_s INT NOT NULL DEFAULT 0,
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  finished_at VARCHAR(32) NULL,
  KEY idx_deep_jobs_account (tenant_id, account_id, created_at),
  KEY idx_deep_jobs_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
