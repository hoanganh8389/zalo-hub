/**
 * PHASE-0.85 tenant tool metering - bảng/cột mới của data plane. Mỗi lane một
 * bước migration (010 Z5 uptime; Z3/Z4/Z6 - bộ đếm, sổ tool_usage, cảnh báo -
 * thêm sau khi S85-D0 chốt, cùng nếp `brain-core-schema.ts` của 0.81). Mốc
 * thời gian lưu ISO-8601 dạng chuỗi như mọi bảng khác của cell.
 */

/**
 * 010 - lịch sử kết nối từng số (S85-A8/Z5, 20-LANES §Z5): mỗi lần
 * `setAccountStatus` đổi trạng thái, một khoảng cũ đóng lại (`until`) và một
 * khoảng mới mở ra (`until` NULL). `computeUptime` (uptime.ts) tính % từ các
 * khoảng này. `unknown` = cell tự tắt hẳn (không có sự kiện nào ghi được) -
 * đóng khoảng hở lúc khởi động lại (`closeGapOnBoot`).
 */
export const SQLITE_ACCOUNT_PRESENCE = `
  CREATE TABLE IF NOT EXISTS account_presence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    tenant_id INTEGER NOT NULL,
    state TEXT NOT NULL,
    since TEXT NOT NULL,
    until TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ap_account ON account_presence (account_id, since);
`;

export const MYSQL_ACCOUNT_PRESENCE = `
CREATE TABLE IF NOT EXISTS account_presence (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id VARCHAR(64) NOT NULL,
  tenant_id BIGINT NOT NULL,
  state VARCHAR(16) NOT NULL,
  since VARCHAR(32) NOT NULL,
  until VARCHAR(32) NULL,
  KEY idx_ap_account (account_id, since)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * 011 - bộ đếm bền + chi tiêu bền (S85-A4/Z3, thay RAM-only trước đây):
 * `tenant_usage_counters` cộng dồn `units`/`requests`/`errors` mỗi (tenant, ngày, tool) - đọc bởi
 * `checkQuota()` (per_day). `tenant_spend` giữ chi tiêu cục bộ GIỮA hai snapshot (A2.5) qua restart -
 * khoá theo `(tenant_id, snapshot_updated_at)` vì đổi snapshot là bắt đầu đếm lại từ 0 (xem
 * `resetSpend`), dòng của snapshot cũ trở thành rác vô hại (dọn ở Z7 cùng nhịp `USAGE_RETENTION_DAYS`).
 */
export const SQLITE_TENANT_USAGE_COUNTERS = `
  CREATE TABLE IF NOT EXISTS tenant_usage_counters (
    tenant_id INTEGER NOT NULL,
    day TEXT NOT NULL,
    tool TEXT NOT NULL,
    units REAL NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, day, tool)
  );
  CREATE TABLE IF NOT EXISTS tenant_spend (
    tenant_id INTEGER NOT NULL,
    snapshot_updated_at TEXT NOT NULL,
    spent_usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, snapshot_updated_at)
  );
`;

export const MYSQL_TENANT_USAGE_COUNTERS = `
CREATE TABLE IF NOT EXISTS tenant_usage_counters (
  tenant_id BIGINT NOT NULL,
  day VARCHAR(10) NOT NULL,
  tool VARCHAR(40) NOT NULL,
  units DECIMAL(14,4) NOT NULL DEFAULT 0,
  requests INT NOT NULL DEFAULT 0,
  errors INT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day, tool)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS tenant_spend (
  tenant_id BIGINT NOT NULL,
  snapshot_updated_at VARCHAR(32) NOT NULL,
  spent_usd DECIMAL(12,6) NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, snapshot_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * 012 - sổ vận hành theo lượt/tool (S85-A5/Z4, C85-2): MỘT dòng cho mỗi lời gọi nhà cung cấp cho
 * tenant (ảnh/TTS/STT/nhạc/video/search/Apify/sidecar ảnh), gắn `request_id` DUY NHẤT - cùng
 * `request_id` với event `tool_usage` gửi Hub, chống ghi trùng khi tool bị gọi lại (lỗi mạng giữa
 * chừng, retry ở caller). Giữ `account_id`/`thread_id` (định danh khách cuối) chỉ ở CELL - không bao
 * giờ gửi lên Hub (R-B2B2C, C85-2 §luật: "Không có thread_id, số điện thoại hay nội dung").
 * `tenant_id = 0` (chủ cell) CŨNG ghi (sổ vận hành cho chính chủ cell), chỉ không sinh event Hub.
 */
export const SQLITE_TOOL_USAGE = `
  CREATE TABLE IF NOT EXISTS tool_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL UNIQUE,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    thread_id TEXT,
    turn_id INTEGER,
    step TEXT,
    tool TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT,
    unit TEXT NOT NULL,
    units REAL NOT NULL,
    latency_ms INTEGER,
    ok INTEGER NOT NULL,
    error_code TEXT,
    provider_cost_usd REAL,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tu_tenant_day ON tool_usage (tenant_id, day);
  CREATE INDEX IF NOT EXISTS idx_tu_thread ON tool_usage (tenant_id, account_id, thread_id, tool, day);
`;

export const MYSQL_TOOL_USAGE = `
CREATE TABLE IF NOT EXISTS tool_usage (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id VARCHAR(96) NOT NULL UNIQUE,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(40) NOT NULL,
  thread_id VARCHAR(64) NULL,
  turn_id BIGINT NULL,
  step VARCHAR(64) NULL,
  tool VARCHAR(40) NOT NULL,
  provider VARCHAR(40) NOT NULL,
  model VARCHAR(120) NULL,
  unit VARCHAR(16) NOT NULL,
  units DECIMAL(14,4) NOT NULL,
  latency_ms INT NULL,
  ok TINYINT NOT NULL,
  error_code VARCHAR(64) NULL,
  provider_cost_usd DECIMAL(12,6) NULL,
  day VARCHAR(10) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_tu_tenant_day (tenant_id, day),
  KEY idx_tu_thread (tenant_id, account_id, thread_id, tool, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * 013 - cảnh báo vận hành phần cell (S85-A9/Z6, C85-6): `id` là khoá tự nhiên
 * `cell:<key_id>:<code>:<scope>:<day>` (dựng ở evaluator.ts) - UPSERT theo
 * đúng `id` này là cách "một điều kiện chỉ mở MỘT cảnh báo mỗi ngày" mà không
 * cần bảng đếm riêng. `resolved_at NULL` = còn mở; `evaluator.ts` tự đóng
 * (ghi `resolved_at`) khi điều kiện hết mà không xoá dòng - lịch sử 30 ngày
 * cho route `GET /brain/alerts`, dọn hẳn ở Z7 theo `USAGE_RETENTION_DAYS`.
 */
export const SQLITE_TENANT_ALERTS = `
  CREATE TABLE IF NOT EXISTS tenant_alerts (
    id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    severity TEXT NOT NULL,
    scope_json TEXT NOT NULL,
    since TEXT NOT NULL,
    resolved_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ta_tenant ON tenant_alerts (tenant_id, resolved_at);
`;

export const MYSQL_TENANT_ALERTS = `
CREATE TABLE IF NOT EXISTS tenant_alerts (
  id VARCHAR(160) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  code VARCHAR(48) NOT NULL,
  severity VARCHAR(12) NOT NULL,
  scope_json TEXT NOT NULL,
  since VARCHAR(32) NOT NULL,
  resolved_at VARCHAR(32) NULL,
  KEY idx_ta_tenant (tenant_id, resolved_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
