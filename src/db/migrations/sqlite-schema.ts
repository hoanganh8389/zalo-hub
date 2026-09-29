/**
 * Schema SQLite - GIỮ NGUYÊN hình dạng bản gốc (`conversation/database.ts` cũ)
 * để DB đang chạy trên VPS nâng cấp tại chỗ không mất gì. Bảng/cột mới của
 * PHASE-0.80 nằm ở bước migration riêng (`index.ts`), thêm bằng
 * `addColumnIfMissing` nên chạy lặp lại vô hại.
 *
 * Mọi cột thời gian giữ DEFAULT strftime cho tương thích ngược, nhưng store
 * MỚI luôn truyền `nowIso()` tường minh để cùng hình dạng với MySQL.
 */
export const SQLITE_BASE_SCHEMA = `
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      sender_name TEXT,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_messages_account_thread
      ON messages (account_id, thread_id, id);

    CREATE TABLE IF NOT EXISTS threads (
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      thread_type INTEGER NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      bot_enabled INTEGER NOT NULL DEFAULT 1,
      message_count INTEGER NOT NULL DEFAULT 0,
      last_message_at TEXT,
      last_sender_name TEXT,
      PRIMARY KEY (account_id, thread_id)
    );

    CREATE TABLE IF NOT EXISTS contacts (
      account_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      message_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS runtime_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      icon TEXT NOT NULL DEFAULT '🤖',
      name TEXT NOT NULL,
      persona TEXT NOT NULL DEFAULT '',
      model_provider TEXT,
      model_name TEXT,
      max_steps INTEGER,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      agent_id TEXT NOT NULL,
      allowlist_mode TEXT NOT NULL DEFAULT 'all' CHECK (allowlist_mode IN ('all', 'list')),
      allowlist_user_ids TEXT NOT NULL DEFAULT '[]',
      group_require_mention INTEGER NOT NULL DEFAULT 1,
      respond_to_groups INTEGER NOT NULL DEFAULT 1,
      group_passive_listen INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      content TEXT NOT NULL,
      learned_in_thread_id TEXT NOT NULL,
      learned_in_group INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_memories_account_subject
      ON memories (account_id, subject_id, id);

    CREATE TABLE IF NOT EXISTS dashboard_sessions (
      id TEXT PRIMARY KEY,
      secret_hash TEXT NOT NULL,
      password_fingerprint TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS image_descriptions (
      rel_path TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS agent_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      steps INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_agent_turns_account_created
      ON agent_turns (account_id, created_at);

    CREATE TABLE IF NOT EXISTS agent_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      turn_id INTEGER NOT NULL,
      step_number INTEGER NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL DEFAULT '',
      tool_calls TEXT NOT NULL DEFAULT '[]',
      tool_results TEXT NOT NULL DEFAULT '[]',
      finish_reason TEXT NOT NULL DEFAULT '',
      warnings TEXT NOT NULL DEFAULT '[]',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_agent_steps_turn ON agent_steps (turn_id, step_number);
    CREATE INDEX IF NOT EXISTS idx_agent_steps_created ON agent_steps (created_at);

    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      thread_type INTEGER NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('message', 'agent')),
      payload TEXT NOT NULL,
      schedule_kind TEXT NOT NULL CHECK (schedule_kind IN ('once', 'every', 'cron')),
      run_at TEXT,
      every_minutes INTEGER,
      cron_expr TEXT,
      timezone TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at TEXT,
      last_run_at TEXT,
      last_status TEXT,
      last_error TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      max_runs INTEGER,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_due ON scheduled_jobs (enabled, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_thread ON scheduled_jobs (account_id, thread_id);

    CREATE TABLE IF NOT EXISTS scheduled_job_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      turn_id INTEGER,
      status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'silent', 'skipped', 'error', 'interrupted')),
      detail TEXT NOT NULL DEFAULT '',
      delivered_chars INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_job ON scheduled_job_runs (job_id, id DESC);

    CREATE TABLE IF NOT EXISTS proactive_send_counters (
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      day_key TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      notice_sent INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      PRIMARY KEY (account_id, thread_id, day_key)
    );

    CREATE TABLE IF NOT EXISTS flood_kick_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      target_user_id TEXT NOT NULL,
      target_name TEXT NOT NULL DEFAULT '',
      message_count INTEGER NOT NULL,
      window_seconds INTEGER NOT NULL,
      vetoed INTEGER NOT NULL DEFAULT 0,
      veto_by_user_id TEXT,
      executed INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      executed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_flood_kick_log_account_thread
      ON flood_kick_log (account_id, thread_id, id DESC);
`;

/** Cột thêm dần qua các bản của Libe gốc - giữ nguyên thứ tự để nâng cấp tại chỗ */
export const SQLITE_BASE_COLUMNS: [table: string, column: string, definition: string][] = [
  ["agent_steps", "tool_errors", "TEXT NOT NULL DEFAULT '[]'"],
  ["agent_steps", "attempt", "INTEGER NOT NULL DEFAULT 1"],
  ["agents", "reasoning_effort", "TEXT"],
  ["messages", "sender_id", "TEXT"],
  ["messages", "images", "TEXT"],
  ["threads", "summary", "TEXT NOT NULL DEFAULT ''"],
  ["threads", "summary_covers_to_message_id", "INTEGER NOT NULL DEFAULT 0"],
  ["threads", "context_epoch", "INTEGER NOT NULL DEFAULT 0"],
  ["accounts", "auto_react_enabled", "INTEGER NOT NULL DEFAULT 1"],
  ["accounts", "auto_react_icon", "TEXT NOT NULL DEFAULT 'heart'"],
  ["accounts", "typing_indicator_enabled", "INTEGER NOT NULL DEFAULT 1"],
  ["accounts", "disabled_tools", "TEXT NOT NULL DEFAULT '[]'"],
  ["agents", "disabled_tools", "TEXT NOT NULL DEFAULT '[]'"],
  ["agents", "context_window", "INTEGER"],
  ["agents", "model_base_url", "TEXT"],
  ["agents", "model_api_key", "TEXT"],
  ["agents", "apify_token", "TEXT"],
  ["agents", "apify_actor_facebook", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "apify_actor_tiktok", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "apify_actor_youtube", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "apify_actor_shopee", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "tts_base_url", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "tts_model", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "tts_voice", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "tts_format", "TEXT NOT NULL DEFAULT 'mp3'"],
  ["agents", "tts_api_key", "TEXT"],
  ["agents", "tts_provider", "TEXT NOT NULL DEFAULT 'openai-compatible'"],
  ["agents", "tts_vbee_app_id", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "music_model", "TEXT NOT NULL DEFAULT 'google/lyria-3-pro-preview'"],
  ["agents", "music_voice", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "music_format", "TEXT NOT NULL DEFAULT 'wav'"],
  ["agents", "music_api_key", "TEXT"],
  ["agents", "music_provider", "TEXT NOT NULL DEFAULT 'openrouter'"],
  ["agents", "video_model", "TEXT NOT NULL DEFAULT 'bytedance/seedance-2.0-mini'"],
  ["agents", "video_api_key", "TEXT"],
  ["agents", "stt_base_url", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "stt_model", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "stt_api_key", "TEXT"],
  ["agents", "stt_enabled", "INTEGER NOT NULL DEFAULT 1"],
  ["agent_turns", "source", "TEXT NOT NULL DEFAULT 'message'"],
  ["scheduled_jobs", "delivery_attempts", "INTEGER NOT NULL DEFAULT 0"],
  ["threads", "agent_id", "TEXT"],
  ["accounts", "owner_user_id", "TEXT NOT NULL DEFAULT ''"],
  ["accounts", "auto_kick_flood_enabled", "INTEGER NOT NULL DEFAULT 0"],
  ["messages", "sent_msg_ids", "TEXT"],
];

/**
 * PHASE-0.80: tenant + bảng mới của Track A (10 §2) và cột `tenant_id` trên
 * mọi bảng theo account (15 §3.2, D-L29). DB cũ: mọi dòng có sẵn thuộc tenant
 * 0 = "cell-local" (không qua Hub) nên hành vi của bản cài đơn chủ không đổi.
 */
export const SQLITE_TENANT_SCHEMA = `
    CREATE TABLE IF NOT EXISTS tenants (
      key_id INTEGER PRIMARY KEY,
      client_instance_id TEXT NOT NULL DEFAULT '',
      callback_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      config_version INTEGER NOT NULL DEFAULT 0,
      config_applied_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT 0,
      account_id TEXT NOT NULL DEFAULT '',
      event TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox (status, next_attempt_at, id);
    CREATE INDEX IF NOT EXISTS idx_outbox_tenant ON outbox (tenant_id, account_id, id);

    CREATE TABLE IF NOT EXISTS outbound_idempotency (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT 0,
      account_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing',
      response TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (tenant_id, account_id, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS account_settings (
      tenant_id INTEGER NOT NULL DEFAULT 0,
      account_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, key)
    );

    CREATE TABLE IF NOT EXISTS batch_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT 0,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      thread_type INTEGER NOT NULL DEFAULT 0,
      message_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_batch_journal_thread ON batch_journal (account_id, thread_id, id);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT 0,
      account_id TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_log_tenant ON audit_log (tenant_id, id);
`;

export const SQLITE_TENANT_COLUMNS: [table: string, column: string, definition: string][] = [
  ["accounts", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["accounts", "mode", "TEXT NOT NULL DEFAULT 'auto'"],
  ["accounts", "office_hours", "TEXT NOT NULL DEFAULT ''"],
  ["accounts", "pause_on_manual_reply", "INTEGER NOT NULL DEFAULT 1"],
  ["accounts", "ai_enabled", "INTEGER NOT NULL DEFAULT 1"],
  ["accounts", "status", "TEXT NOT NULL DEFAULT 'logged_out'"],
  ["accounts", "zalo_uid", "TEXT NOT NULL DEFAULT ''"],
  ["accounts", "draining", "INTEGER NOT NULL DEFAULT 0"],
  ["agents", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["agents", "agent_ref", "TEXT NOT NULL DEFAULT ''"],
  ["agents", "faq", "TEXT NOT NULL DEFAULT '[]'"],
  ["threads", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["threads", "paused_until", "TEXT"],
  ["messages", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["contacts", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["memories", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["agent_turns", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["agent_turns", "model", "TEXT NOT NULL DEFAULT ''"],
  ["agent_steps", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["agent_steps", "account_id", "TEXT NOT NULL DEFAULT ''"],
  ["scheduled_jobs", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["scheduled_job_runs", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["scheduled_job_runs", "account_id", "TEXT NOT NULL DEFAULT ''"],
  ["proactive_send_counters", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["flood_kick_log", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["image_descriptions", "tenant_id", "INTEGER NOT NULL DEFAULT 0"],
  ["image_descriptions", "account_id", "TEXT NOT NULL DEFAULT ''"],
];

/** Index bắt đầu bằng `(tenant_id, account_id, …)` - thêm SAU khi cột đã có */
export const SQLITE_TENANT_INDEXES = `
    CREATE INDEX IF NOT EXISTS idx_messages_tenant ON messages (tenant_id, account_id, thread_id, id);
    CREATE INDEX IF NOT EXISTS idx_threads_tenant ON threads (tenant_id, account_id, thread_id);
    CREATE INDEX IF NOT EXISTS idx_contacts_tenant ON contacts (tenant_id, account_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_memories_tenant ON memories (tenant_id, account_id, subject_id, id);
    CREATE INDEX IF NOT EXISTS idx_agent_turns_tenant ON agent_turns (tenant_id, account_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_agent_steps_tenant ON agent_steps (tenant_id, account_id, turn_id);
    CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_tenant ON scheduled_jobs (tenant_id, account_id, thread_id);
    CREATE INDEX IF NOT EXISTS idx_accounts_tenant ON accounts (tenant_id, id);
    CREATE INDEX IF NOT EXISTS idx_agents_tenant ON agents (tenant_id, id);
`;
