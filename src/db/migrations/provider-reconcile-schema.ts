/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — đối soát nhà cung cấp (OpenRouter) với sổ cái token của cell
//
//   provider_key_snapshots  mỗi lần chụp `GET /api/v1/key`: usage (credit, USD) tích luỹ + ngày/tuần/tháng + BYOK. KHÔNG lưu key, KHÔNG lưu băm key -
//                           chỉ `label` (nhãn nhà cung cấp tự đặt, kiểu "sk-or-v1-abc...xyz"). Chỉ ghi thêm.
//   provider_reconcile      mỗi cặp hai mốc liền nhau (cùng key_label, raw_ok): Δusage của nhà cung cấp so với Σ token_ledger.cost_usd
//                           trong (mốc trước, mốc sau]. Chỉ ghi thêm; một cửa sổ một hàng (snapshot_id duy nhất).
// Tiền là USD dạng số thực (nhà cung cấp trả số thực); sổ cái là số nguyên e8 - quy đổi ở provider-reconcile-core.ts.

export const SQLITE_PROVIDER_RECONCILE = `
  CREATE TABLE IF NOT EXISTS provider_key_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    taken_at TEXT NOT NULL,
    key_label TEXT NOT NULL DEFAULT '',
    usage_total_usd REAL,
    usage_daily_usd REAL,
    usage_weekly_usd REAL,
    usage_monthly_usd REAL,
    byok_usage_total_usd REAL,
    raw_ok INTEGER NOT NULL DEFAULT 0,
    error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pks_time ON provider_key_snapshots (taken_at);

  CREATE TABLE IF NOT EXISTS provider_reconcile (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL UNIQUE,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    provider_delta_usd REAL,
    ledger_cost_usd REAL NOT NULL DEFAULT 0,
    diff_usd REAL,
    coverage_pct REAL,
    unrecorded_estimate_usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pr_end ON provider_reconcile (window_end);
`;

export const MYSQL_PROVIDER_RECONCILE: string[] = [
  `CREATE TABLE IF NOT EXISTS provider_key_snapshots (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  taken_at VARCHAR(32) NOT NULL,
  key_label VARCHAR(255) NOT NULL DEFAULT '',
  usage_total_usd DOUBLE NULL,
  usage_daily_usd DOUBLE NULL,
  usage_weekly_usd DOUBLE NULL,
  usage_monthly_usd DOUBLE NULL,
  byok_usage_total_usd DOUBLE NULL,
  raw_ok TINYINT NOT NULL DEFAULT 0,
  error VARCHAR(500) NULL,
  KEY idx_pks_time (taken_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS provider_reconcile (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  snapshot_id BIGINT NOT NULL,
  window_start VARCHAR(32) NOT NULL,
  window_end VARCHAR(32) NOT NULL,
  provider_delta_usd DOUBLE NULL,
  ledger_cost_usd DOUBLE NOT NULL DEFAULT 0,
  diff_usd DOUBLE NULL,
  coverage_pct DOUBLE NULL,
  unrecorded_estimate_usd DOUBLE NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL,
  note VARCHAR(500) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_pr_snapshot (snapshot_id),
  KEY idx_pr_end (window_end)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export const PROVIDER_RECONCILE_TABLES = ["provider_key_snapshots", "provider_reconcile"] as const;
