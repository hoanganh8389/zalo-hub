/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — migration 063: thông báo nhóm hàng loạt (doc 21 §2/§4).
//   1. scheduled_jobs.broadcast_ref (TEXT NULL) — dòng lịch của một chiến dịch BC-…; `kind` giữ 'agent' (KHÔNG đụng CHECK, tiền lệ 026/029/032).
//      Không dùng site_event_id: đó là không gian số của Lịch site (unique (tenant, site_event_id)); "từng ngày" = N dòng cùng broadcast_ref.
//   2. broadcast_runs — sổ LẦN CHẠY: run_ref, cờ điều khiển runner đọc trước mỗi lần gửi, đếm, gói đã dùng (để chạy tiếp sau restart / gửi lại lỗi).

/**
 * broadcast_runs: MỘT dòng = một lần chạy (`BR-…`). `pack_json` là gói camelCase đã duyệt (có uid thật của người nhận - chỉ server, KHÔNG
 * bao giờ ra route/log). `control` = run|pause|cancel do site/chủ đặt; `state` = queued|running|paused|completed|completed_partial|failed|
 * cancelled|skipped_late. `counts_json` = {total, ok, failed, skipped, pending} luôn cộng đủ total.
 */
export const BROADCAST_TABLES = ["broadcast_runs"] as const;

export const SQLITE_SCHEDULED_JOBS_BROADCAST_COLUMN: [string, string] = ["broadcast_ref", "TEXT NULL"];

export const SQLITE_BROADCAST = `
  CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_broadcast ON scheduled_jobs (tenant_id, broadcast_ref);
  CREATE TABLE IF NOT EXISTS broadcast_runs (
    run_ref TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL,
    broadcast_ref TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1,
    job_id TEXT NOT NULL DEFAULT '',
    owner_user_ref TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'now',
    control TEXT NOT NULL DEFAULT 'run',
    state TEXT NOT NULL DEFAULT 'queued',
    stop_code TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    scheduled_for TEXT NULL,
    report_thread_id TEXT NOT NULL DEFAULT '',
    counts_json TEXT NOT NULL DEFAULT '{}',
    pack_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    started_at TEXT NULL,
    ended_at TEXT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_broadcast_runs_ref ON broadcast_runs (tenant_id, broadcast_ref, created_at);
  CREATE INDEX IF NOT EXISTS idx_broadcast_runs_state ON broadcast_runs (state);
`;

export const MYSQL_BROADCAST = [
  "ALTER TABLE scheduled_jobs ADD COLUMN broadcast_ref VARCHAR(40) NULL;",
  "CREATE INDEX idx_scheduled_jobs_broadcast ON scheduled_jobs (tenant_id, broadcast_ref);",
  `CREATE TABLE IF NOT EXISTS broadcast_runs (
    run_ref VARCHAR(40) NOT NULL PRIMARY KEY,
    tenant_id BIGINT NOT NULL DEFAULT 0,
    account_id VARCHAR(64) NOT NULL,
    broadcast_ref VARCHAR(40) NOT NULL,
    rev INT NOT NULL DEFAULT 1,
    job_id VARCHAR(64) NOT NULL DEFAULT '',
    owner_user_ref CHAR(64) NOT NULL DEFAULT '',
    origin VARCHAR(16) NOT NULL DEFAULT 'now',
    control VARCHAR(16) NOT NULL DEFAULT 'run',
    state VARCHAR(24) NOT NULL DEFAULT 'queued',
    stop_code VARCHAR(40) NOT NULL DEFAULT '',
    title VARCHAR(180) NOT NULL DEFAULT '',
    scheduled_for VARCHAR(32) NULL,
    report_thread_id VARCHAR(64) NOT NULL DEFAULT '',
    counts_json TEXT NOT NULL,
    pack_json MEDIUMTEXT NOT NULL,
    created_at VARCHAR(32) NOT NULL,
    updated_at VARCHAR(32) NOT NULL,
    started_at VARCHAR(32) NULL,
    ended_at VARCHAR(32) NULL,
    KEY idx_broadcast_runs_ref (tenant_id, broadcast_ref, created_at),
    KEY idx_broadcast_runs_state (state)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
