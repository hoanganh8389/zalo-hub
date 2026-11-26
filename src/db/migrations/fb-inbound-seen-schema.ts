// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — migration 065: chống trùng tin Facebook vào (bridge nối lại có thể phát lại tin, S5).
// Một dòng cho một (tenant, nick, message id); giữ 7 ngày rồi dọn.

// + fb_threads (Z6): thread 1-1 nào là E2EE (và JID của nó) — tin ra chọn sendE2EEMessage hay sendMessage theo đây, không tin body.
export const SQLITE_FB_INBOUND_SEEN = `
  CREATE TABLE IF NOT EXISTS fb_threads (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    e2ee INTEGER NOT NULL DEFAULT 0,
    chat_jid TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id, thread_id)
  );
  CREATE TABLE IF NOT EXISTS fb_inbound_seen (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    external_message_id TEXT NOT NULL,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id, external_message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_fb_inbound_seen_at ON fb_inbound_seen (seen_at);
`;

export const MYSQL_FB_INBOUND_SEEN = [
  `CREATE TABLE IF NOT EXISTS fb_threads (
    tenant_id BIGINT NOT NULL,
    account_id VARCHAR(64) NOT NULL,
    thread_id VARCHAR(64) NOT NULL,
    e2ee TINYINT NOT NULL DEFAULT 0,
    chat_jid VARCHAR(191) NOT NULL DEFAULT '',
    updated_at VARCHAR(32) NOT NULL,
    PRIMARY KEY (tenant_id, account_id, thread_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS fb_inbound_seen (
    tenant_id BIGINT NOT NULL,
    account_id VARCHAR(64) NOT NULL,
    external_message_id VARCHAR(191) NOT NULL,
    seen_at VARCHAR(32) NOT NULL,
    PRIMARY KEY (tenant_id, account_id, external_message_id),
    KEY idx_fb_inbound_seen_at (seen_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export const FB_INBOUND_SEEN_TABLES = ["fb_inbound_seen", "fb_threads"] as const;
