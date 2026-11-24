/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B5/B6/B8/B11/B12/B14 — migration 034: sổ cái token của cell (R-TOKEN-LEDGER-CELL)
//
// Năm bảng, mọi bảng chỉ GHI THÊM trừ hai bảng đầu sổ (head) và cột Hub ack của bảng chốt:
//   token_policies              mốc chính sách (token bonus + tỷ giá cell). Không có UPDATE/DELETE trong mã.
//   token_ledger                một hàng mỗi lời gọi LLM / tool (entry_kind llm · tool · adjust · reversal), chuỗi băm theo tenant.
//   token_ledger_heads          đầu sổ theo tenant: seq + băm cuối (khoá dòng khi ghi để seq và chuỗi không bị chen).
//   token_ledger_account_heads  đầu sổ theo (tenant, account): account_seq cuối + client_acked_seq (usage-ledger@1 sang site).
//   token_ledger_closes         chốt ngày theo tenant (BOT_TIMEZONE) + trạng thái Hub (ledger-close@1). Giữ mãi (mỏ neo chuỗi).
//
// Tiền lưu SỐ NGUYÊN để tổng chính xác ở cả hai dialect: `*_e8` = USD × 1e8, `markup_bp` = % × 100, `usd_vnd_rate_c` = tỷ giá × 100,
// `units_e4` = đơn vị × 1e4. `hub_event` (KHÔNG băm) = đúng event usage-batch cell đã xếp cho hàng này - route đọc lại
// `/wp/tenants/:key/ledger` trả nguyên nó (fixture s107/ledger-replay.json, sửa 12:58 PM). Chuỗi thập phân của hợp đồng (fixture token-ledger.rows.json) dựng lại từ các cột này khi băm / gửi.

export const SQLITE_TOKEN_LEDGER = `
  CREATE TABLE IF NOT EXISTS token_policies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL DEFAULT '',
    tenant_label TEXT NOT NULL DEFAULT '',
    follow_global INTEGER NOT NULL DEFAULT 0,
    markup_bp INTEGER NOT NULL,
    usd_vnd_rate_c INTEGER,
    effective_from TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    UNIQUE (scope, tenant_id, account_id, effective_from)
  );
  CREATE INDEX IF NOT EXISTS idx_tp_scope ON token_policies (scope, tenant_id, effective_from);

  CREATE TABLE IF NOT EXISTS token_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    account_seq INTEGER NOT NULL,
    entry_kind TEXT NOT NULL,
    ref_request_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    platform TEXT NOT NULL,
    channel_ref TEXT NOT NULL,
    thread_id TEXT,
    turn_id TEXT,
    step_no INTEGER NOT NULL DEFAULT 0,
    actor_role TEXT NOT NULL,
    actor_user_hash TEXT,
    contact_ref TEXT,
    surface TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    tool TEXT,
    tool_kind TEXT,
    units_e4 INTEGER NOT NULL DEFAULT 0,
    is_error INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    reasoning_tokens INTEGER NOT NULL DEFAULT 0,
    real_tokens INTEGER NOT NULL DEFAULT 0,
    policy_id INTEGER,
    markup_bp INTEGER NOT NULL DEFAULT 0,
    usd_vnd_rate_c INTEGER,
    billed_prompt_tokens INTEGER NOT NULL DEFAULT 0,
    billed_completion_tokens INTEGER NOT NULL DEFAULT 0,
    billed_tokens INTEGER NOT NULL DEFAULT 0,
    cost_e8 INTEGER,
    cost_source TEXT NOT NULL,
    revenue_e8 INTEGER,
    note TEXT NOT NULL DEFAULT '',
    hub_event TEXT,
    prev_hash TEXT NOT NULL,
    row_hash TEXT NOT NULL,
    UNIQUE (tenant_id, seq),
    UNIQUE (tenant_id, ref_request_id, entry_kind),
    UNIQUE (tenant_id, account_id, account_seq)
  );
  CREATE INDEX IF NOT EXISTS idx_tl_tenant_account_time ON token_ledger (tenant_id, account_id, occurred_at);
  CREATE INDEX IF NOT EXISTS idx_tl_time ON token_ledger (occurred_at, tenant_id);
  CREATE INDEX IF NOT EXISTS idx_tl_thread ON token_ledger (tenant_id, account_id, thread_id);

  CREATE TABLE IF NOT EXISTS token_ledger_heads (
    tenant_id INTEGER PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0,
    last_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS token_ledger_account_heads (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    last_account_seq INTEGER NOT NULL DEFAULT 0,
    last_at TEXT,
    client_acked_seq INTEGER NOT NULL DEFAULT 0,
    client_state TEXT NOT NULL DEFAULT 'pending',
    client_attempts INTEGER NOT NULL DEFAULT 0,
    client_next_at TEXT NOT NULL DEFAULT '',
    client_last_error TEXT,
    client_acked_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tlah_due ON token_ledger_account_heads (client_next_at);

  CREATE TABLE IF NOT EXISTS token_ledger_closes (
    tenant_id INTEGER NOT NULL,
    day TEXT NOT NULL,
    timezone TEXT NOT NULL,
    first_seq INTEGER NOT NULL,
    last_seq INTEGER NOT NULL,
    rows_count INTEGER NOT NULL DEFAULT 0,
    tool_calls INTEGER NOT NULL DEFAULT 0,
    sum_real_tokens INTEGER NOT NULL DEFAULT 0,
    sum_billed_tokens INTEGER NOT NULL DEFAULT 0,
    sum_cost_e8 INTEGER NOT NULL DEFAULT 0,
    sum_revenue_e8 INTEGER NOT NULL DEFAULT 0,
    last_hash TEXT NOT NULL,
    closed_at TEXT NOT NULL,
    hub_ack_at TEXT,
    hub_status TEXT,
    hub_detail TEXT,
    purged_at TEXT,
    PRIMARY KEY (tenant_id, day)
  );
  CREATE INDEX IF NOT EXISTS idx_tlc_day ON token_ledger_closes (day);
`;

export const MYSQL_TOKEN_LEDGER: string[] = [
  `CREATE TABLE IF NOT EXISTS token_policies (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(16) NOT NULL,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  tenant_label VARCHAR(255) NOT NULL DEFAULT '',
  follow_global TINYINT NOT NULL DEFAULT 0,
  markup_bp INT NOT NULL,
  usd_vnd_rate_c BIGINT NULL,
  effective_from VARCHAR(32) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  created_by VARCHAR(64) NOT NULL DEFAULT '',
  note VARCHAR(500) NOT NULL DEFAULT '',
  UNIQUE KEY uq_tp_epoch (scope, tenant_id, account_id, effective_from),
  KEY idx_tp_scope (scope, tenant_id, effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS token_ledger (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  seq BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  account_seq BIGINT NOT NULL,
  entry_kind VARCHAR(12) NOT NULL,
  ref_request_id VARCHAR(191) NOT NULL,
  occurred_at VARCHAR(32) NOT NULL,
  platform VARCHAR(32) NOT NULL,
  channel_ref VARCHAR(191) NOT NULL,
  thread_id VARCHAR(191) NULL,
  turn_id VARCHAR(128) NULL,
  step_no INT NOT NULL DEFAULT 0,
  actor_role VARCHAR(12) NOT NULL,
  actor_user_hash VARCHAR(128) NULL,
  contact_ref VARCHAR(128) NULL,
  surface VARCHAR(24) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  model VARCHAR(191) NOT NULL,
  tool VARCHAR(64) NULL,
  tool_kind VARCHAR(12) NULL,
  units_e4 BIGINT NOT NULL DEFAULT 0,
  is_error TINYINT NOT NULL DEFAULT 0,
  prompt_tokens BIGINT NOT NULL DEFAULT 0,
  completion_tokens BIGINT NOT NULL DEFAULT 0,
  cached_tokens BIGINT NOT NULL DEFAULT 0,
  reasoning_tokens BIGINT NOT NULL DEFAULT 0,
  real_tokens BIGINT NOT NULL DEFAULT 0,
  policy_id BIGINT NULL,
  markup_bp INT NOT NULL DEFAULT 0,
  usd_vnd_rate_c BIGINT NULL,
  billed_prompt_tokens BIGINT NOT NULL DEFAULT 0,
  billed_completion_tokens BIGINT NOT NULL DEFAULT 0,
  billed_tokens BIGINT NOT NULL DEFAULT 0,
  cost_e8 BIGINT NULL,
  cost_source VARCHAR(16) NOT NULL,
  revenue_e8 BIGINT NULL,
  note VARCHAR(500) NOT NULL DEFAULT '',
  hub_event TEXT NULL,
  prev_hash CHAR(64) NOT NULL,
  row_hash CHAR(64) NOT NULL,
  UNIQUE KEY uq_tl_seq (tenant_id, seq),
  UNIQUE KEY uq_tl_ref (tenant_id, ref_request_id, entry_kind),
  UNIQUE KEY uq_tl_account_seq (tenant_id, account_id, account_seq),
  KEY idx_tl_tenant_account_time (tenant_id, account_id, occurred_at),
  KEY idx_tl_time (occurred_at, tenant_id),
  KEY idx_tl_thread (tenant_id, account_id, thread_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS token_ledger_heads (
  tenant_id BIGINT NOT NULL PRIMARY KEY,
  last_seq BIGINT NOT NULL DEFAULT 0,
  last_hash CHAR(64) NOT NULL,
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS token_ledger_account_heads (
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  last_account_seq BIGINT NOT NULL DEFAULT 0,
  last_at VARCHAR(32) NULL,
  client_acked_seq BIGINT NOT NULL DEFAULT 0,
  client_state VARCHAR(24) NOT NULL DEFAULT 'pending',
  client_attempts INT NOT NULL DEFAULT 0,
  client_next_at VARCHAR(32) NOT NULL DEFAULT '',
  client_last_error VARCHAR(500) NULL,
  client_acked_at VARCHAR(32) NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, account_id),
  KEY idx_tlah_due (client_next_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS token_ledger_closes (
  tenant_id BIGINT NOT NULL,
  day VARCHAR(10) NOT NULL,
  timezone VARCHAR(64) NOT NULL,
  first_seq BIGINT NOT NULL,
  last_seq BIGINT NOT NULL,
  rows_count INT NOT NULL DEFAULT 0,
  tool_calls INT NOT NULL DEFAULT 0,
  sum_real_tokens BIGINT NOT NULL DEFAULT 0,
  sum_billed_tokens BIGINT NOT NULL DEFAULT 0,
  sum_cost_e8 BIGINT NOT NULL DEFAULT 0,
  sum_revenue_e8 BIGINT NOT NULL DEFAULT 0,
  last_hash CHAR(64) NOT NULL,
  closed_at VARCHAR(32) NOT NULL,
  hub_ack_at VARCHAR(32) NULL,
  hub_status VARCHAR(16) NULL,
  hub_detail VARCHAR(500) NULL,
  purged_at VARCHAR(32) NULL,
  PRIMARY KEY (tenant_id, day),
  KEY idx_tlc_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/** Tên bảng của bước 034 - cho DATA_TABLES (di trú / đếm) */
export const TOKEN_LEDGER_TABLES = ["token_policies", "token_ledger", "token_ledger_heads", "token_ledger_account_heads", "token_ledger_closes"] as const;
