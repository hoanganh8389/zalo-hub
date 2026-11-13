/**
 * Bizcity Central Brain - migration 053: assistant jobs (PHASE-0.117 S117-J1, doc 50 §1).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1

/**
 * The cell ORCHESTRATES a Job and keeps references only (the client keeps the main copy, R-JOB-7):
 *   assistant_jobs          one row per Job: owner, pinned skill version, status, event seq, lease
 *   assistant_job_steps     (job_id, step_id): executor, status, attempts, side effect, sealed preview (deleted on decision / expiry)
 *   assistant_job_attempts  one row per executor call; idempotency_key = job:step:attempt_no UNIQUE (R-JOB-3)
 * Evidence lives as JSON references + hashes on the step (no content). `token_ledger` / `composio_actions` gain job_id later (S117-J1 part 2).
 */
export const ASSISTANT_JOB_TABLES = ["assistant_jobs", "assistant_job_steps", "assistant_job_attempts"] as const;

export const SQLITE_ASSISTANT_JOBS = `
  CREATE TABLE IF NOT EXISTS assistant_jobs (
    job_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    owner_user_ref TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    skill_version INTEGER NOT NULL DEFAULT 0,
    skill_hash TEXT NOT NULL DEFAULT '',
    contract_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    event_seq INTEGER NOT NULL DEFAULT 0,
    lease_owner TEXT NOT NULL DEFAULT '',
    lease_until TEXT,
    failure_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_assistant_jobs_idem ON assistant_jobs (tenant_id, idempotency_key);
  CREATE INDEX IF NOT EXISTS idx_assistant_jobs_owner ON assistant_jobs (tenant_id, owner_user_ref, created_at);
  CREATE INDEX IF NOT EXISTS idx_assistant_jobs_status ON assistant_jobs (status, lease_until);
  CREATE TABLE IF NOT EXISTS assistant_job_steps (
    job_id TEXT NOT NULL,
    step_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    executor_id TEXT NOT NULL,
    side_effect TEXT NOT NULL DEFAULT 'read',
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    evidence_json TEXT NOT NULL DEFAULT '[]',
    preview_sealed TEXT,
    preview_hash TEXT NOT NULL DEFAULT '',
    approved_by TEXT NOT NULL DEFAULT '',
    error_code TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (job_id, step_id)
  );
  CREATE TABLE IF NOT EXISTS assistant_job_attempts (
    idempotency_key TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    step_id TEXT NOT NULL,
    attempt_no INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'started',
    provider_request_ref TEXT NOT NULL DEFAULT '',
    receipt_ref TEXT NOT NULL DEFAULT '',
    result_ref TEXT NOT NULL DEFAULT '',
    error_code TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_assistant_attempts_step ON assistant_job_attempts (job_id, step_id, attempt_no);
`;

export const MYSQL_ASSISTANT_JOBS = [
  `CREATE TABLE IF NOT EXISTS assistant_jobs (
  job_id VARCHAR(48) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  owner_user_ref CHAR(64) NOT NULL,
  idempotency_key CHAR(64) NOT NULL,
  skill_id VARCHAR(80) NOT NULL,
  skill_version INT NOT NULL DEFAULT 0,
  skill_hash VARCHAR(80) NOT NULL DEFAULT '',
  contract_json MEDIUMTEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  event_seq INT NOT NULL DEFAULT 0,
  lease_owner VARCHAR(64) NOT NULL DEFAULT '',
  lease_until VARCHAR(32) NULL,
  failure_code VARCHAR(40) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  finished_at VARCHAR(32) NULL,
  UNIQUE KEY uq_assistant_jobs_idem (tenant_id, idempotency_key),
  KEY idx_assistant_jobs_owner (tenant_id, owner_user_ref, created_at),
  KEY idx_assistant_jobs_status (status, lease_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS assistant_job_steps (
  job_id VARCHAR(48) NOT NULL,
  step_id VARCHAR(40) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  executor_id VARCHAR(80) NOT NULL,
  side_effect VARCHAR(20) NOT NULL DEFAULT 'read',
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  evidence_json MEDIUMTEXT NOT NULL,
  preview_sealed MEDIUMTEXT NULL,
  preview_hash VARCHAR(80) NOT NULL DEFAULT '',
  approved_by VARCHAR(64) NOT NULL DEFAULT '',
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (job_id, step_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS assistant_job_attempts (
  idempotency_key VARCHAR(140) NOT NULL PRIMARY KEY,
  job_id VARCHAR(48) NOT NULL,
  step_id VARCHAR(40) NOT NULL,
  attempt_no INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'started',
  provider_request_ref VARCHAR(191) NOT NULL DEFAULT '',
  receipt_ref VARCHAR(191) NOT NULL DEFAULT '',
  result_ref VARCHAR(191) NOT NULL DEFAULT '',
  error_code VARCHAR(40) NOT NULL DEFAULT '',
  started_at VARCHAR(32) NOT NULL,
  finished_at VARCHAR(32) NULL,
  KEY idx_assistant_attempts_step (job_id, step_id, attempt_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
