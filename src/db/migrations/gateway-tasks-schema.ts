/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56 — `gateway_tasks`: sổ nhỏ các tác vụ BẤT ĐỒNG BỘ (video · PiAPI) mà cổng LLM của cell đã tạo hộ một tenant.
// Nhà cung cấp sở hữu tác vụ; cell chỉ nhớ (a) tenant nào tạo ⇒ tenant khác hỏi trạng thái bị từ chối, (b) đã tính tiền chưa + hàng sổ nào ⇒ không tính hai lần,
// (c) khoá idempotency (băm) + băm yêu cầu + câu trả lời lúc tạo ⇒ replay sau khi cell khởi động lại. KHÔNG lưu prompt, URL ảnh, khoá, kết quả của nhà cung cấp.

export const SQLITE_GATEWAY_TASKS = `
  CREATE TABLE IF NOT EXISTS gateway_tasks (
    task_id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    area TEXT NOT NULL,
    op TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    tool TEXT NOT NULL,
    unit TEXT NOT NULL,
    units INTEGER NOT NULL DEFAULT 1,
    billed INTEGER NOT NULL DEFAULT 0,
    ledger_seq INTEGER,
    idem_hash TEXT,
    request_hash TEXT NOT NULL DEFAULT '',
    response_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    caller TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_gateway_tasks_idem ON gateway_tasks (tenant_id, op, idem_hash);
  CREATE INDEX IF NOT EXISTS idx_gateway_tasks_created ON gateway_tasks (created_at);
`;

export const MYSQL_GATEWAY_TASKS = `
CREATE TABLE IF NOT EXISTS gateway_tasks (
  task_id VARCHAR(128) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  area VARCHAR(12) NOT NULL,
  op VARCHAR(24) NOT NULL,
  provider VARCHAR(24) NOT NULL,
  model VARCHAR(96) NOT NULL DEFAULT '',
  tool VARCHAR(48) NOT NULL,
  unit VARCHAR(16) NOT NULL,
  units INT NOT NULL DEFAULT 1,
  billed TINYINT NOT NULL DEFAULT 0,
  ledger_seq BIGINT NULL,
  idem_hash CHAR(64) NULL,
  request_hash CHAR(64) NOT NULL DEFAULT '',
  response_json TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  caller VARCHAR(64) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_gateway_tasks_idem (tenant_id, op, idem_hash),
  KEY idx_gateway_tasks_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`;
