/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — migration 025: vết tư vấn (doc 25 §3, doc 70 §4.1) + đề xuất đã gửi (S95-G8b).
// R-MEMORY-5-95: bộ nhớ LÀM VIỆC của cell, giữ CONSULT_TRACE_RETENTION_DAYS (30). Không UID / tên / SĐT / giá trị nhu cầu:
// `person_ref` = 16 hex băm (ContactOut), `need_keys` / `missing_ask` = tên khoá, `candidates` = [{ref, score, basis, excluded}] ≤ 5.

/** DDL đúng doc 25 §3 (thêm IF NOT EXISTS để chạy lại an toàn) */
export const SQLITE_CONSULT_TRACES = `
  CREATE TABLE IF NOT EXISTS consult_traces (
    id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, account_id TEXT NOT NULL, person_ref TEXT NOT NULL,
    domain TEXT NOT NULL, group_ref TEXT, need_keys TEXT, questions_asked INTEGER, rounds INTEGER,
    candidates TEXT, suggested TEXT, chosen TEXT, outcome TEXT, missing_ask TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS consult_traces_acc_time ON consult_traces(account_id, created_at);
`;

export const MYSQL_CONSULT_TRACES = `
CREATE TABLE IF NOT EXISTS consult_traces (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  person_ref CHAR(16) NOT NULL,
  domain VARCHAR(20) NOT NULL,
  group_ref VARCHAR(120) NULL,
  need_keys TEXT NULL,
  questions_asked INT NULL,
  rounds INT NULL,
  candidates TEXT NULL,
  suggested TEXT NULL,
  chosen TEXT NULL,
  outcome VARCHAR(20) NULL,
  missing_ask TEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY consult_traces_acc_time (account_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * S95-G8b: đề xuất cell đã gửi site qua `registry.proposal.submit` - trần 5/tenant/ngày, nhớ đích 30 ngày, trang Tư vấn đọc.
 * Không nội dung khách: chỉ loại, đích (product:N / product_cat:N), nhãn nhóm/món, số lần, trạng thái site trả.
 */
export const SQLITE_CONSULT_PROPOSALS = `
  CREATE TABLE IF NOT EXISTS consult_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    target_ref TEXT NOT NULL,
    target_label TEXT NOT NULL DEFAULT '',
    evidence_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    site_id TEXT NOT NULL DEFAULT '',
    sent_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS consult_proposals_tenant_time ON consult_proposals(tenant_id, sent_at);
`;

export const MYSQL_CONSULT_PROPOSALS = `
CREATE TABLE IF NOT EXISTS consult_proposals (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  kind VARCHAR(40) NOT NULL,
  target_ref VARCHAR(120) NOT NULL,
  target_label VARCHAR(120) NOT NULL DEFAULT '',
  evidence_count INT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL,
  site_id VARCHAR(64) NOT NULL DEFAULT '',
  sent_at VARCHAR(32) NOT NULL,
  KEY consult_proposals_tenant_time (tenant_id, sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
