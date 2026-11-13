/**
 * Bizcity Central Brain - migration 039: channel_turn_trace, one metadata row per customer-care turn (PHASE-0.109 S109-B16).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16 — milliseconds + result + masked customer only; NEVER a message text, a PSID, a token

export const SQLITE_CHANNEL_TRACE = `
  CREATE TABLE IF NOT EXISTS channel_turn_trace (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    channel_ref TEXT NOT NULL,
    customer TEXT NOT NULL DEFAULT '',
    msgs INTEGER NOT NULL DEFAULT 1,
    gather_ms INTEGER NOT NULL DEFAULT 0,
    turn_ms INTEGER NOT NULL DEFAULT 0,
    send_ms INTEGER NOT NULL DEFAULT 0,
    total_ms INTEGER NOT NULL DEFAULT 0,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_channel_turn_trace_page ON channel_turn_trace (tenant_id, platform, channel_ref, id);
`;

export const MYSQL_CHANNEL_TRACE = [
  `CREATE TABLE IF NOT EXISTS channel_turn_trace (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  platform VARCHAR(24) NOT NULL,
  channel_ref VARCHAR(64) NOT NULL,
  customer VARCHAR(24) NOT NULL DEFAULT '',
  msgs INT NOT NULL DEFAULT 1,
  gather_ms INT NOT NULL DEFAULT 0,
  turn_ms INT NOT NULL DEFAULT 0,
  send_ms INT NOT NULL DEFAULT 0,
  total_ms INT NOT NULL DEFAULT 0,
  result VARCHAR(40) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_channel_turn_trace_page (tenant_id, platform, channel_ref, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
