/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8 — migration 061: nhật ký đọc tài liệu `cell_doc_reads` (doc 35 §3, D140-10) + S140-B31 sự kiện nhãn `cell_label_events` (doc 50 §3 DR-2)

/**
 * cell_doc_reads: MỘT dòng = một lần đọc một tệp (đọc lại trang lỗi = dòng mới, `attempt` + 1). Dữ liệu VẬN HÀNH của cell (như assistant_job_attempts),
 * không phải bản ghi của chủ (bản ghi của chủ vẫn là dòng journal TL-). KHÔNG lưu chữ đã đọc: chỉ số đếm, mã, điểm, nguồn gốc (DR-5) và cờ ca khó (DR-8).
 *   status: running | full | partial | failed | skipped        method: text_layer | ocr | mixed | stt | video | none
 *   book_state: none | offered | recorded | declined | expired  book_intent_json: thẻ book-intent@1 CHỈ khi đang `offered` (xoá khi trả lời / hết hạn)
 *   day: ngày theo giờ VN (Asia/Ho_Chi_Minh) để gom theo (tenant_id, day). Giữ 90 ngày.
 * cell_label_events: MỘT dòng = một lần người xác nhận / sửa / từ chối / để hết hạn một đề xuất của máy (label-event@1). `diff_json` theo trường,
 * chỉ trường có cấu trúc (chuỗi > 300 ký tự bị bỏ). Giữ 400 ngày.
 */

export const DOC_READS_TABLES = ["cell_doc_reads", "cell_label_events"] as const;

export const SQLITE_DOC_READS = `
  CREATE TABLE IF NOT EXISTS cell_doc_reads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    day TEXT NOT NULL,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL DEFAULT 'other',
    journal_ref TEXT,
    msg_id TEXT,
    subject_ref TEXT NOT NULL,
    media TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    pages_total INTEGER NOT NULL DEFAULT 0,
    pages_read INTEGER NOT NULL DEFAULT 0,
    pages_failed_json TEXT NOT NULL DEFAULT '[]',
    method TEXT NOT NULL DEFAULT 'none',
    status TEXT NOT NULL DEFAULT 'running',
    reason TEXT,
    doc_type TEXT,
    doc_type_conf REAL,
    is_sensitive INTEGER NOT NULL DEFAULT 0,
    book_state TEXT NOT NULL DEFAULT 'none',
    book_family TEXT,
    book_refs_json TEXT NOT NULL DEFAULT '[]',
    book_reason TEXT,
    book_intent_json TEXT,
    offered_at TEXT,
    units_json TEXT NOT NULL DEFAULT '{}',
    model TEXT NOT NULL DEFAULT '',
    prompt_version TEXT NOT NULL DEFAULT '',
    contract_version TEXT NOT NULL DEFAULT '',
    gates_json TEXT NOT NULL DEFAULT '{}',
    hard_case INTEGER NOT NULL DEFAULT 0,
    ms INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_cell_doc_reads_day ON cell_doc_reads (tenant_id, day, id);
  CREATE INDEX IF NOT EXISTS idx_cell_doc_reads_subject ON cell_doc_reads (tenant_id, subject_ref, id);
  CREATE INDEX IF NOT EXISTS idx_cell_doc_reads_offer ON cell_doc_reads (account_id, book_state, offered_at);
  CREATE INDEX IF NOT EXISTS idx_cell_doc_reads_day_only ON cell_doc_reads (day, id);
  CREATE INDEX IF NOT EXISTS idx_cell_doc_reads_created ON cell_doc_reads (created_at);
  CREATE TABLE IF NOT EXISTS cell_label_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL DEFAULT '',
    subject_ref TEXT NOT NULL,
    contract TEXT NOT NULL,
    outcome TEXT NOT NULL,
    diff_json TEXT NOT NULL DEFAULT '{}',
    actor_role TEXT NOT NULL DEFAULT 'owner',
    model TEXT NOT NULL DEFAULT '',
    prompt_version TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_cell_label_events_subject ON cell_label_events (tenant_id, subject_ref, id);
  CREATE INDEX IF NOT EXISTS idx_cell_label_events_created ON cell_label_events (created_at);
`;

// [2026-10-25 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-MARIADB — the column is `is_sensitive`: SENSITIVE is a RESERVED word in MySQL / MariaDB (the cell failed to boot: SQL syntax near 'sensitive TINYINT'). SQLite accepts it, so the unit tests never saw it.
export const MYSQL_DOC_READS = [
  `CREATE TABLE IF NOT EXISTS cell_doc_reads (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  day CHAR(10) NOT NULL,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  thread_id VARCHAR(64) NOT NULL DEFAULT '',
  channel VARCHAR(16) NOT NULL DEFAULT 'other',
  journal_ref VARCHAR(40) NULL,
  msg_id VARCHAR(64) NULL,
  subject_ref VARCHAR(96) NOT NULL,
  media VARCHAR(16) NOT NULL,
  mime VARCHAR(128) NOT NULL DEFAULT '',
  bytes BIGINT NOT NULL DEFAULT 0,
  pages_total INT NOT NULL DEFAULT 0,
  pages_read INT NOT NULL DEFAULT 0,
  pages_failed_json TEXT NOT NULL,
  method VARCHAR(16) NOT NULL DEFAULT 'none',
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  reason VARCHAR(300) NULL,
  doc_type VARCHAR(40) NULL,
  doc_type_conf DOUBLE NULL,
  is_sensitive TINYINT NOT NULL DEFAULT 0,
  book_state VARCHAR(16) NOT NULL DEFAULT 'none',
  book_family VARCHAR(40) NULL,
  book_refs_json TEXT NOT NULL,
  book_reason VARCHAR(300) NULL,
  book_intent_json TEXT NULL,
  offered_at VARCHAR(32) NULL,
  units_json TEXT NOT NULL,
  model VARCHAR(128) NOT NULL DEFAULT '',
  prompt_version VARCHAR(40) NOT NULL DEFAULT '',
  contract_version VARCHAR(40) NOT NULL DEFAULT '',
  gates_json TEXT NOT NULL,
  hard_case TINYINT NOT NULL DEFAULT 0,
  ms INT NOT NULL DEFAULT 0,
  attempt INT NOT NULL DEFAULT 1,
  KEY idx_cell_doc_reads_day (tenant_id, day, id),
  KEY idx_cell_doc_reads_subject (tenant_id, subject_ref, id),
  KEY idx_cell_doc_reads_offer (account_id, book_state, offered_at),
  KEY idx_cell_doc_reads_day_only (day, id),
  KEY idx_cell_doc_reads_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS cell_label_events (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at VARCHAR(32) NOT NULL,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  subject_ref VARCHAR(96) NOT NULL,
  contract VARCHAR(40) NOT NULL,
  outcome VARCHAR(16) NOT NULL,
  diff_json TEXT NOT NULL,
  actor_role VARCHAR(16) NOT NULL DEFAULT 'owner',
  model VARCHAR(128) NOT NULL DEFAULT '',
  prompt_version VARCHAR(40) NOT NULL DEFAULT '',
  KEY idx_cell_label_events_subject (tenant_id, subject_ref, id),
  KEY idx_cell_label_events_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
