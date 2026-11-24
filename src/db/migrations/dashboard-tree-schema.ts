/**
 * PHASE-0.91 R-CLIENT-TREE - migrations 017 (threads) and 018 (scheduled_jobs): the channel of every row, so the
 * dashboard can group by Client › platform › account/page/site without parsing ids (R-CT-7).
 *
 * threads (doc 81 §1.1):
 *   platform          - R-CID-5b vocabulary; `wp` for web threads (`web:<surface>:<session>`), else `zalo`
 *   channel_ref       - the channel that received the thread: Zalo = the number (account_id), web = the site's
 *                       client_instance_id (same value web-turn.ts uses for the `wp` contact)
 *   role              - role of the latest finished turn (owner | staff | customer), written by markThreadTurn
 *   last_turn_status  - ok | error | blocked | skipped of the latest turn; last_turn_at its time
 * scheduled_jobs (doc 61 §1):
 *   platform / channel_ref         - the channel the job belongs to (its account)
 *   target_platform / target_channel_ref - set only when the job acts on another channel (a fanpage post series);
 *                                     the dashboard groups by target when present
 *
 * Additive only: keys and readers keyed by (account_id, thread_id) are untouched; backfills copy values, no row is
 * added or removed.
 */

export const SQLITE_THREADS_CHANNEL_COLUMNS: [string, string][] = [
  ["platform", "TEXT NOT NULL DEFAULT 'zalo'"],
  ["channel_ref", "TEXT NOT NULL DEFAULT ''"],
  ["role", "TEXT NOT NULL DEFAULT 'customer'"],
  ["last_turn_status", "TEXT NULL"],
  ["last_turn_at", "TEXT NULL"],
];

const WEB_CHANNEL_SQLITE =
  "COALESCE((SELECT NULLIF(client_instance_id, '') FROM tenants WHERE key_id = threads.tenant_id), account_id)";

export const SQLITE_THREADS_CHANNEL_BACKFILL = [
  "UPDATE threads SET platform = 'wp' WHERE thread_id LIKE 'web:%' AND platform <> 'wp'",
  "UPDATE threads SET channel_ref = account_id WHERE channel_ref = '' AND platform = 'zalo'",
  `UPDATE threads SET channel_ref = ${WEB_CHANNEL_SQLITE} WHERE channel_ref = '' AND platform = 'wp'`,
];

export const SQLITE_THREADS_CHANNEL_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_threads_tenant_platform ON threads (tenant_id, platform, last_message_at);
  CREATE INDEX IF NOT EXISTS idx_threads_tenant_channel ON threads (tenant_id, channel_ref, last_message_at);
`;

export const MYSQL_THREADS_CHANNEL = [
  `ALTER TABLE threads
     ADD COLUMN platform VARCHAR(24) NOT NULL DEFAULT 'zalo',
     ADD COLUMN channel_ref VARCHAR(190) NOT NULL DEFAULT '',
     ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'customer',
     ADD COLUMN last_turn_status VARCHAR(16) NULL,
     ADD COLUMN last_turn_at VARCHAR(32) NULL;`,
  "UPDATE threads SET platform = 'wp' WHERE thread_id LIKE 'web:%' AND platform <> 'wp';",
  "UPDATE threads SET channel_ref = account_id WHERE channel_ref = '' AND platform = 'zalo';",
  // MariaDB/MySQL: join form (a correlated subquery on the updated table is not portable)
  `UPDATE threads t LEFT JOIN tenants k ON k.key_id = t.tenant_id
     SET t.channel_ref = COALESCE(NULLIF(k.client_instance_id, ''), t.account_id)
     WHERE t.channel_ref = '' AND t.platform = 'wp';`,
  "CREATE INDEX idx_threads_tenant_platform ON threads (tenant_id, platform, last_message_at);",
  "CREATE INDEX idx_threads_tenant_channel ON threads (tenant_id, channel_ref, last_message_at);",
];

export const SQLITE_SCHEDULED_JOBS_TREE_COLUMNS: [string, string][] = [
  ["platform", "TEXT NOT NULL DEFAULT 'zalo'"],
  ["channel_ref", "TEXT NOT NULL DEFAULT ''"],
  ["target_platform", "TEXT NULL"],
  ["target_channel_ref", "TEXT NULL"],
];

export const SQLITE_SCHEDULED_JOBS_TREE_BACKFILL = [
  "UPDATE scheduled_jobs SET platform = 'wp' WHERE account_id LIKE 'web-%' AND platform <> 'wp'",
  "UPDATE scheduled_jobs SET channel_ref = account_id WHERE channel_ref = '' AND platform = 'zalo'",
  "UPDATE scheduled_jobs SET channel_ref = COALESCE((SELECT NULLIF(client_instance_id, '') FROM tenants WHERE key_id = scheduled_jobs.tenant_id), account_id) WHERE channel_ref = '' AND platform = 'wp'",
];

export const SQLITE_SCHEDULED_JOBS_TREE_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_tenant_due ON scheduled_jobs (tenant_id, enabled, next_run_at);
  CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_tenant_channel ON scheduled_jobs (tenant_id, channel_ref, enabled);
`;

export const MYSQL_SCHEDULED_JOBS_TREE = [
  `ALTER TABLE scheduled_jobs
     ADD COLUMN platform VARCHAR(24) NOT NULL DEFAULT 'zalo',
     ADD COLUMN channel_ref VARCHAR(190) NOT NULL DEFAULT '',
     ADD COLUMN target_platform VARCHAR(24) NULL,
     ADD COLUMN target_channel_ref VARCHAR(190) NULL;`,
  "UPDATE scheduled_jobs SET platform = 'wp' WHERE account_id LIKE 'web-%' AND platform <> 'wp';",
  "UPDATE scheduled_jobs SET channel_ref = account_id WHERE channel_ref = '' AND platform = 'zalo';",
  `UPDATE scheduled_jobs j LEFT JOIN tenants k ON k.key_id = j.tenant_id
     SET j.channel_ref = COALESCE(NULLIF(k.client_instance_id, ''), j.account_id)
     WHERE j.channel_ref = '' AND j.platform = 'wp';`,
  "CREATE INDEX idx_scheduled_jobs_tenant_due ON scheduled_jobs (tenant_id, enabled, next_run_at);",
  "CREATE INDEX idx_scheduled_jobs_tenant_channel ON scheduled_jobs (tenant_id, channel_ref, enabled);",
];

/**
 * Migration 019 - indexes found missing by scripts/bench-dashboard-tree.ts (1000 clients, 200k threads, 50k jobs):
 *   agent_turns (created_at, tenant_id, total_tokens) - token/turn totals of a time range (Sessions summary, tenants)
 *   threads (last_turn_status, tenant_id)             - "Cần chú ý" (failed turns)
 *   scheduled_jobs (enabled, last_status, tenant_id)  - "Cần xử lý" (error / blocked jobs)
 */
export const SQLITE_DASHBOARD_TREE_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_agent_turns_created ON agent_turns (created_at, tenant_id, total_tokens);
  CREATE INDEX IF NOT EXISTS idx_threads_turn_status ON threads (last_turn_status, tenant_id);
  CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_status ON scheduled_jobs (enabled, last_status, tenant_id);
`;

export const MYSQL_DASHBOARD_TREE_INDEXES = [
  "CREATE INDEX idx_agent_turns_created ON agent_turns (created_at, tenant_id, total_tokens);",
  "CREATE INDEX idx_threads_turn_status ON threads (last_turn_status, tenant_id);",
  "CREATE INDEX idx_scheduled_jobs_status ON scheduled_jobs (enabled, last_status, tenant_id);",
];
