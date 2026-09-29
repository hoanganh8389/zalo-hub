/**
 * Schema MySQL cho CSDL `zalohub` (15 §3.2, D-L29 = a):
 *   - `utf8mb4`, InnoDB; thời gian là VARCHAR(32) ISO-8601 UTC (so sánh chuỗi);
 *     JSON cột dùng JSON (mysql2 trả chuỗi nhờ `jsonStrings`).
 *   - MỌI bảng theo account có `tenant_id BIGINT NOT NULL` + `account_id`, và
 *     index bắt đầu bằng `(tenant_id, account_id, …)` để chuyển shard (b)
 *     sau này không phải đổi query.
 *   - Cột `key` là từ khoá của MySQL - luôn bọc backtick ở mọi câu SQL.
 *
 * Bản này đã gồm SẴN mọi cột của Libe gốc + PHASE-0.80 nên chỉ cần một bước
 * migration (DB mới); thay đổi sau này thêm bước mới ở `index.ts`.
 */
export const MYSQL_BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  role VARCHAR(16) NOT NULL,
  sender_name VARCHAR(255) NULL,
  sender_id VARCHAR(64) NULL,
  content LONGTEXT NOT NULL,
  images JSON NULL,
  sent_msg_ids JSON NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_messages_tenant (tenant_id, account_id, thread_id, id),
  KEY idx_messages_account_thread (account_id, thread_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS threads (
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  thread_type INT NOT NULL,
  display_name VARCHAR(255) NOT NULL DEFAULT '',
  bot_enabled TINYINT NOT NULL DEFAULT 1,
  message_count INT NOT NULL DEFAULT 0,
  last_message_at VARCHAR(32) NULL,
  last_sender_name VARCHAR(255) NULL,
  summary LONGTEXT NOT NULL,
  summary_covers_to_message_id BIGINT NOT NULL DEFAULT 0,
  context_epoch INT NOT NULL DEFAULT 0,
  agent_id VARCHAR(191) NULL,
  paused_until VARCHAR(32) NULL,
  PRIMARY KEY (account_id, thread_id),
  KEY idx_threads_tenant (tenant_id, account_id, thread_id),
  KEY idx_threads_last (last_message_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contacts (
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  display_name VARCHAR(255) NOT NULL DEFAULT '',
  first_seen VARCHAR(32) NOT NULL,
  last_seen VARCHAR(32) NOT NULL,
  message_count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, user_id),
  KEY idx_contacts_tenant (tenant_id, account_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS runtime_settings (
  \`key\` VARCHAR(128) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agents (
  id VARCHAR(191) PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  agent_ref VARCHAR(191) NOT NULL DEFAULT '',
  icon VARCHAR(16) NOT NULL DEFAULT '🤖',
  name VARCHAR(255) NOT NULL,
  persona LONGTEXT NOT NULL,
  faq JSON NULL,
  model_provider VARCHAR(32) NULL,
  model_name VARCHAR(191) NULL,
  model_base_url VARCHAR(512) NULL,
  model_api_key TEXT NULL,
  max_steps INT NULL,
  reasoning_effort VARCHAR(16) NULL,
  disabled_tools JSON NULL,
  context_window INT NULL,
  apify_token TEXT NULL,
  apify_actor_facebook VARCHAR(191) NOT NULL DEFAULT '',
  apify_actor_tiktok VARCHAR(191) NOT NULL DEFAULT '',
  apify_actor_youtube VARCHAR(191) NOT NULL DEFAULT '',
  apify_actor_shopee VARCHAR(191) NOT NULL DEFAULT '',
  tts_provider VARCHAR(32) NOT NULL DEFAULT 'openai-compatible',
  tts_base_url VARCHAR(512) NOT NULL DEFAULT '',
  tts_model VARCHAR(191) NOT NULL DEFAULT '',
  tts_voice VARCHAR(191) NOT NULL DEFAULT '',
  tts_format VARCHAR(32) NOT NULL DEFAULT 'mp3',
  tts_api_key TEXT NULL,
  tts_vbee_app_id VARCHAR(191) NOT NULL DEFAULT '',
  music_provider VARCHAR(32) NOT NULL DEFAULT 'openrouter',
  music_model VARCHAR(191) NOT NULL DEFAULT 'google/lyria-3-pro-preview',
  music_voice VARCHAR(191) NOT NULL DEFAULT '',
  music_format VARCHAR(32) NOT NULL DEFAULT 'wav',
  music_api_key TEXT NULL,
  video_model VARCHAR(191) NOT NULL DEFAULT 'bytedance/seedance-2.0-mini',
  video_api_key TEXT NULL,
  stt_base_url VARCHAR(512) NOT NULL DEFAULT '',
  stt_model VARCHAR(191) NOT NULL DEFAULT '',
  stt_api_key TEXT NULL,
  stt_enabled TINYINT NOT NULL DEFAULT 1,
  is_default TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_agents_tenant (tenant_id, id),
  KEY idx_agents_default (is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounts (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  label VARCHAR(255) NOT NULL,
  enabled TINYINT NOT NULL DEFAULT 1,
  agent_id VARCHAR(191) NOT NULL,
  allowlist_mode VARCHAR(8) NOT NULL DEFAULT 'all',
  allowlist_user_ids JSON NULL,
  group_require_mention TINYINT NOT NULL DEFAULT 1,
  respond_to_groups TINYINT NOT NULL DEFAULT 1,
  group_passive_listen TINYINT NOT NULL DEFAULT 1,
  auto_react_enabled TINYINT NOT NULL DEFAULT 1,
  auto_react_icon VARCHAR(32) NOT NULL DEFAULT 'heart',
  typing_indicator_enabled TINYINT NOT NULL DEFAULT 1,
  disabled_tools JSON NULL,
  owner_user_id VARCHAR(64) NOT NULL DEFAULT '',
  auto_kick_flood_enabled TINYINT NOT NULL DEFAULT 0,
  mode VARCHAR(16) NOT NULL DEFAULT 'auto',
  office_hours TEXT NULL,
  pause_on_manual_reply TINYINT NOT NULL DEFAULT 1,
  ai_enabled TINYINT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'logged_out',
  zalo_uid VARCHAR(64) NOT NULL DEFAULT '',
  draining TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_accounts_tenant (tenant_id, id),
  KEY idx_accounts_zalo_uid (zalo_uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS memories (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  subject_id VARCHAR(64) NOT NULL,
  content TEXT NOT NULL,
  learned_in_thread_id VARCHAR(64) NOT NULL,
  learned_in_group TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_memories_tenant (tenant_id, account_id, subject_id, id),
  KEY idx_memories_account_subject (account_id, subject_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dashboard_sessions (
  id VARCHAR(64) PRIMARY KEY,
  secret_hash VARCHAR(128) NOT NULL,
  password_fingerprint VARCHAR(128) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS image_descriptions (
  rel_path VARCHAR(512) PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  model VARCHAR(191) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  KEY idx_image_descriptions_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_turns (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  steps INT NOT NULL DEFAULT 0,
  source VARCHAR(16) NOT NULL DEFAULT 'message',
  model VARCHAR(191) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  KEY idx_agent_turns_tenant (tenant_id, account_id, created_at),
  KEY idx_agent_turns_thread (account_id, thread_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_steps (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  turn_id BIGINT NOT NULL,
  step_number INT NOT NULL,
  attempt INT NOT NULL DEFAULT 1,
  text LONGTEXT NOT NULL,
  reasoning LONGTEXT NOT NULL,
  tool_calls LONGTEXT NOT NULL,
  tool_results LONGTEXT NOT NULL,
  tool_errors LONGTEXT NOT NULL,
  finish_reason VARCHAR(64) NOT NULL DEFAULT '',
  warnings LONGTEXT NOT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_agent_steps_turn (turn_id, step_number),
  KEY idx_agent_steps_tenant (tenant_id, account_id, turn_id),
  KEY idx_agent_steps_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id VARCHAR(32) PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  thread_type INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  payload LONGTEXT NOT NULL,
  schedule_kind VARCHAR(8) NOT NULL,
  run_at VARCHAR(32) NULL,
  every_minutes INT NULL,
  cron_expr VARCHAR(128) NULL,
  timezone VARCHAR(64) NOT NULL DEFAULT '',
  enabled TINYINT NOT NULL DEFAULT 1,
  next_run_at VARCHAR(32) NULL,
  last_run_at VARCHAR(32) NULL,
  last_status VARCHAR(32) NULL,
  last_error TEXT NULL,
  run_count INT NOT NULL DEFAULT 0,
  max_runs INT NULL,
  delivery_attempts INT NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_scheduled_jobs_due (enabled, next_run_at),
  KEY idx_scheduled_jobs_tenant (tenant_id, account_id, thread_id),
  KEY idx_scheduled_jobs_thread (account_id, thread_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scheduled_job_runs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  job_id VARCHAR(32) NOT NULL,
  turn_id BIGINT NULL,
  status VARCHAR(16) NOT NULL,
  detail TEXT NOT NULL,
  delivered_chars INT NOT NULL DEFAULT 0,
  started_at VARCHAR(32) NOT NULL,
  finished_at VARCHAR(32) NULL,
  KEY idx_scheduled_job_runs_job (job_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS proactive_send_counters (
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  day_key VARCHAR(10) NOT NULL,
  count INT NOT NULL DEFAULT 0,
  notice_sent TINYINT NOT NULL DEFAULT 0,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (account_id, thread_id, day_key),
  KEY idx_proactive_tenant (tenant_id, account_id, thread_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS flood_kick_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  target_user_id VARCHAR(64) NOT NULL,
  target_name VARCHAR(255) NOT NULL DEFAULT '',
  message_count INT NOT NULL,
  window_seconds INT NOT NULL,
  vetoed TINYINT NOT NULL DEFAULT 0,
  veto_by_user_id VARCHAR(64) NULL,
  executed TINYINT NOT NULL DEFAULT 0,
  error TEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  executed_at VARCHAR(32) NULL,
  KEY idx_flood_kick_log_thread (account_id, thread_id, id),
  KEY idx_flood_kick_log_tenant (tenant_id, account_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tenants (
  key_id BIGINT PRIMARY KEY,
  client_instance_id VARCHAR(191) NOT NULL DEFAULT '',
  callback_url VARCHAR(1024) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  config_version BIGINT NOT NULL DEFAULT 0,
  config_applied_at VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS outbox (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  event VARCHAR(32) NOT NULL,
  payload LONGTEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at VARCHAR(32) NOT NULL,
  last_error TEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  sent_at VARCHAR(32) NULL,
  KEY idx_outbox_due (status, next_attempt_at, id),
  KEY idx_outbox_tenant (tenant_id, account_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS outbound_idempotency (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(191) NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'processing',
  response LONGTEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_outbound_idempotency (tenant_id, account_id, idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS account_settings (
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  \`key\` VARCHAR(128) NOT NULL,
  value TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (account_id, \`key\`),
  KEY idx_account_settings_tenant (tenant_id, account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS batch_journal (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  thread_type INT NOT NULL DEFAULT 0,
  message_json LONGTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_batch_journal_thread (account_id, thread_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  actor VARCHAR(64) NOT NULL DEFAULT '',
  action VARCHAR(64) NOT NULL,
  detail TEXT NOT NULL,
  request_id VARCHAR(128) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  KEY idx_audit_log_tenant (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * Read model cho Network-admin của WP Hub (2c-1, D-L30): các VIEW theo tenant,
 * KHÔNG chứa prompt/persona/cookie. User `zalohub_ro` chỉ được SELECT trên
 * các view này (xem `scripts/mysql/create-db.sql`).
 */
export const MYSQL_READ_MODEL_VIEWS = `
CREATE OR REPLACE VIEW ro_accounts AS
  SELECT tenant_id, id AS account_id, label, enabled, status, mode, ai_enabled, draining, created_at
  FROM accounts;

CREATE OR REPLACE VIEW ro_usage_7d AS
  SELECT tenant_id, account_id, SUBSTRING(created_at, 1, 10) AS day,
         COUNT(*) AS turns, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens
  FROM agent_turns
  WHERE created_at >= DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL 7 DAY, '%Y-%m-%dT%H:%i:%s.000Z')
  GROUP BY tenant_id, account_id, SUBSTRING(created_at, 1, 10);

CREATE OR REPLACE VIEW ro_sessions AS
  SELECT tenant_id, account_id, thread_id, thread_type, display_name, bot_enabled, paused_until,
         message_count, last_message_at
  FROM threads;

CREATE OR REPLACE VIEW ro_schedule AS
  SELECT tenant_id, account_id, thread_id, id AS job_id, name, kind, schedule_kind, enabled,
         next_run_at, last_run_at, last_status, run_count, max_runs
  FROM scheduled_jobs;

CREATE OR REPLACE VIEW ro_traces AS
  SELECT s.tenant_id, s.account_id, s.turn_id, s.step_number, s.attempt, s.finish_reason,
         s.input_tokens, s.output_tokens, s.created_at,
         JSON_LENGTH(s.tool_calls) AS tool_call_count
  FROM agent_steps s;

CREATE OR REPLACE VIEW ro_outbox AS
  SELECT tenant_id, account_id, status, COUNT(*) AS n, MIN(created_at) AS oldest
  FROM outbox GROUP BY tenant_id, account_id, status;
`;
