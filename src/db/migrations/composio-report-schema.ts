/**
 * Bizcity Central Brain - migration 047: per-tenant daily Fanpage report settings (PHASE-0.114 round 6).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1 — báo cáo Fanpage hằng ngày gửi chủ Zalo: giờ + bật/tắt do chủ đổi

/**
 * composio_report   ONE row per tenant, only after the owner changed something (no row = the product default: on, 20:00).
 *   enabled         1 = send the daily report, 0 = the owner cancelled it
 *   hour            0-23, wall-clock hour in the bot time zone (BOT_TIMEZONE)
 *   last_day        the bot-time day (YYYY-MM-DD) already reported, so a restart never sends twice in a day
 */
export const SQLITE_COMPOSIO_REPORT = `
  CREATE TABLE IF NOT EXISTS composio_report (
    tenant_id INTEGER NOT NULL PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    hour INTEGER NOT NULL DEFAULT 20,
    last_day TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
`;

export const MYSQL_COMPOSIO_REPORT = [
  `CREATE TABLE IF NOT EXISTS composio_report (
  tenant_id BIGINT NOT NULL PRIMARY KEY,
  enabled TINYINT NOT NULL DEFAULT 1,
  hour TINYINT NOT NULL DEFAULT 20,
  last_day VARCHAR(10) NOT NULL DEFAULT '',
  updated_by VARCHAR(64) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
