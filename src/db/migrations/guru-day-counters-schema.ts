/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — migration 062: bộ đếm ngày theo Guru `guru_day_counters` (doc 30 BM-5, doc 35 C-BM2). CẦN ADR R-DATA-STORAGE (doc 30 §7).

/**
 * guru_day_counters: MỘT dòng = (tenant, ngày giờ bot, số / kênh, guru_id). Cộng dồn LÚC GHI ở tầng SQL (`x = x + EXCLUDED.x`, như tenant_usage_counters),
 * guru_id gắn lúc ghi từ Guru đang phục vụ lượt (`meta.guru.ref` = `guru:<id>`; 0 = lượt không gắn Guru). Chỉ số nguyên: không tên, không nội dung, không SĐT.
 *   replies     số câu Guru trả lời KHÁCH (vai customer, reply_kind agent)
 *   customers   số khách khác nhau được trả lời trong ngày (khách mới của (số, Guru) hôm nay ⇒ +1)
 *   praise      sự kiện guru.feedback kind praise · complaints = complaint + redo
 *   tool_ok / tool_err  lời gọi tool trong các lượt do Guru đó xử lý (mọi vai)
 * Nguồn của khối `gurus` trong ops-day@1 (C-BM2) và của KPI workday / tool_ok / first_10_replies trong sổ uy tín (C-BM3). Giữ theo ledger-retention (400 ngày).
 */
export const GURU_DAY_COUNTERS_TABLES = ["guru_day_counters"] as const;

export const SQLITE_GURU_DAY_COUNTERS = `
  CREATE TABLE IF NOT EXISTS guru_day_counters (
    tenant_id INTEGER NOT NULL DEFAULT 0,
    day TEXT NOT NULL,
    account_id TEXT NOT NULL DEFAULT '',
    guru_id INTEGER NOT NULL DEFAULT 0,
    replies INTEGER NOT NULL DEFAULT 0,
    customers INTEGER NOT NULL DEFAULT 0,
    praise INTEGER NOT NULL DEFAULT 0,
    complaints INTEGER NOT NULL DEFAULT 0,
    tool_ok INTEGER NOT NULL DEFAULT 0,
    tool_err INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, day, account_id, guru_id)
  );
  CREATE INDEX IF NOT EXISTS idx_guru_day_counters_day ON guru_day_counters (day, tenant_id);
`;

export const MYSQL_GURU_DAY_COUNTERS = `CREATE TABLE IF NOT EXISTS guru_day_counters (
  tenant_id BIGINT NOT NULL DEFAULT 0,
  day CHAR(10) NOT NULL,
  account_id VARCHAR(64) NOT NULL DEFAULT '',
  guru_id BIGINT NOT NULL DEFAULT 0,
  replies INT NOT NULL DEFAULT 0,
  customers INT NOT NULL DEFAULT 0,
  praise INT NOT NULL DEFAULT 0,
  complaints INT NOT NULL DEFAULT 0,
  tool_ok INT NOT NULL DEFAULT 0,
  tool_err INT NOT NULL DEFAULT 0,
  updated_at VARCHAR(32) NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, day, account_id, guru_id),
  KEY idx_guru_day_counters_day (day, tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;
