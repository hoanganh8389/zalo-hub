/**
 * Bizcity Central Brain - migration 056: phiên họp (PHASE-0.121 S121-M3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3, Q121-27) — một cuộc họp đang mở trong chat 1-1 của chủ/nhân sự

/**
 * meeting_sessions: MỘT dòng = một cuộc họp chủ mở bằng "bắt đầu họp …" (tối đa 3 giờ). Trong lúc mở, mọi tệp / ảnh / thoại / chữ
 * người đó gửi trong chat ấy được ghi vào `items_json` và các tệp gửi lên site mang tag `tag` (journal gom được). Kết thúc ⇒ `ended`
 * + `draft_anchor` (tin đã soạn nháp biên bản); chủ đồng ý ở tin SAU ⇒ `saved` + `cover_entry_id` (dòng sổ task.minutes).
 *   status: open | ended | saved | cancelled | expired
 *   items_json: [{t:'text'|'audio'|'image'|'file', msgId, idx?, localPath?, text?, name?, at}] (≤ 200)
 * Không lưu số điện thoại, không lưu URL ảnh Zalo (chỉ đường dẫn bản đã lưu của cell).
 */

export const MEETING_TABLES = ["meeting_sessions"] as const;

export const SQLITE_MEETING = `
  CREATE TABLE IF NOT EXISTS meeting_sessions (
    id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    items_json TEXT NOT NULL DEFAULT '[]',
    draft_anchor TEXT NOT NULL DEFAULT '',
    cover_entry_id INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_meeting_sessions_thread ON meeting_sessions (account_id, thread_id, status, started_at);
  CREATE INDEX IF NOT EXISTS idx_meeting_sessions_tenant ON meeting_sessions (tenant_id, started_at);
`;

export const MYSQL_MEETING = [
  `CREATE TABLE IF NOT EXISTS meeting_sessions (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  thread_id VARCHAR(64) NOT NULL,
  user_hash VARCHAR(64) NOT NULL DEFAULT '',
  topic VARCHAR(191) NOT NULL DEFAULT '',
  tag VARCHAR(80) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  items_json MEDIUMTEXT NOT NULL,
  draft_anchor VARCHAR(191) NOT NULL DEFAULT '',
  cover_entry_id BIGINT NOT NULL DEFAULT 0,
  started_at VARCHAR(32) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_meeting_sessions_thread (account_id, thread_id, status, started_at),
  KEY idx_meeting_sessions_tenant (tenant_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
