/**
 * Bizcity Central Brain - migration 040: photo_video_jobs (PHASE-0.110 S110-B3, doc 30 §3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — sổ việc "video từ ảnh Zalo" (MoneyPrinter). Khuôn `harness_jobs`: dòng `queued` ghi TRƯỚC mọi lời gọi mạng.
// KHÔNG lưu nội dung ảnh, KHÔNG lưu UID/số điện thoại: `images_json` chỉ giữ đường dẫn tương đối trong DATA_DIR/media (ảnh vẫn do media-store dọn sau MEDIA_RETENTION_DAYS),
// `script` là kịch bản chủ vừa nhờ dựng (dữ liệu vận hành của cell, R-MEMORY-5-95 nhóm f; dọn cùng dòng việc sau PHOTO_VIDEO_KEEP_DAYS ngày).

export const SQLITE_PHOTO_VIDEO_JOBS = `
  CREATE TABLE IF NOT EXISTS photo_video_jobs (
    job_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    user_hash TEXT NOT NULL DEFAULT '',
    trace_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    images_json TEXT NOT NULL DEFAULT '[]',
    mp_files_json TEXT NOT NULL DEFAULT '[]',
    script TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    params_json TEXT NOT NULL DEFAULT '{}',
    mp_task_id TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    requeues INTEGER NOT NULL DEFAULT 0,
    failed_stage TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    warnings_json TEXT NOT NULL DEFAULT '[]',
    output_path TEXT NOT NULL DEFAULT '',
    output_bytes INTEGER NOT NULL DEFAULT 0,
    cell_media_id TEXT NOT NULL DEFAULT '',
    delivered_via TEXT NOT NULL DEFAULT '',
    next_run_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_photo_video_account ON photo_video_jobs (tenant_id, account_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_photo_video_status ON photo_video_jobs (status, next_run_at);
`;

export const MYSQL_PHOTO_VIDEO_JOBS = `
CREATE TABLE IF NOT EXISTS photo_video_jobs (
  job_id VARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  user_hash VARCHAR(128) NOT NULL DEFAULT '',
  trace_id VARCHAR(64) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  images_json MEDIUMTEXT NOT NULL,
  mp_files_json TEXT NOT NULL,
  script MEDIUMTEXT NOT NULL,
  subject VARCHAR(255) NOT NULL DEFAULT '',
  params_json TEXT NOT NULL,
  mp_task_id VARCHAR(64) NOT NULL DEFAULT '',
  attempts INT NOT NULL DEFAULT 0,
  requeues INT NOT NULL DEFAULT 0,
  failed_stage VARCHAR(24) NOT NULL DEFAULT '',
  last_error VARCHAR(255) NOT NULL DEFAULT '',
  warnings_json TEXT NOT NULL,
  output_path VARCHAR(255) NOT NULL DEFAULT '',
  output_bytes BIGINT NOT NULL DEFAULT 0,
  cell_media_id VARCHAR(40) NOT NULL DEFAULT '',
  delivered_via VARCHAR(8) NOT NULL DEFAULT '',
  next_run_at VARCHAR(32) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  started_at VARCHAR(32) NULL,
  finished_at VARCHAR(32) NULL,
  KEY idx_photo_video_account (tenant_id, account_id, created_at),
  KEY idx_photo_video_status (status, next_run_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
