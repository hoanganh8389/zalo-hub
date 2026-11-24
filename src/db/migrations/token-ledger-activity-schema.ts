/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — migration 043: bốn cột ĐO HOẠT ĐỘNG trên chính `token_ledger` (D112-1: một sổ cái, không sổ riêng)
//
//   thread_kind    direct · group · comment · web · internal   (nơi lượt diễn ra — đếm nhóm, tách bình luận khỏi tin nhắn)
//   event_kind     message · comment · reaction · postback · system
//   activity_class task · none                                  (chỉ hàng `tool`: việc có kết quả cho người dùng — A9)
//   activity_code  reply_delivered · reply_failed · …           (chỉ hàng `activity`: tin ĐÃ tới / không tới kênh — R-ACTIVITY-3)
//
// Mọi cột NULL được: hàng cũ giữ nguyên, KHÔNG băm lại. `canonicalOf` chỉ đưa bốn khoá này vào chuỗi băm khi giá trị khác null ⇒ chuỗi băm của
// hàng cũ và fixture s107/token-ledger.rows.json không đổi một byte. Hàng `activity` có token = 0, mọi cột tiền null/0.
export const ACTIVITY_LEDGER_COLUMNS_SQLITE: ReadonlyArray<readonly [string, string]> = [
  ["thread_kind", "TEXT"],
  ["event_kind", "TEXT"],
  ["activity_class", "TEXT"],
  ["activity_code", "TEXT"],
];

export const SQLITE_TOKEN_LEDGER_ACTIVITY_INDEX = "CREATE INDEX IF NOT EXISTS idx_tl_activity ON token_ledger (tenant_id, account_id, entry_kind, occurred_at)";

export const MYSQL_TOKEN_LEDGER_ACTIVITY =
  "ALTER TABLE token_ledger ADD COLUMN thread_kind VARCHAR(12) NULL, ADD COLUMN event_kind VARCHAR(12) NULL, ADD COLUMN activity_class VARCHAR(8) NULL, ADD COLUMN activity_code VARCHAR(24) NULL, ADD KEY idx_tl_activity (tenant_id, account_id, entry_kind, occurred_at)";

// [2026-10-15 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — migration 044: trạng thái gửi `activity-day@1` (một dòng mỗi tenant × số × ngày giờ bot).
// KHÔNG phải sổ: chỉ nhớ băm của gói đã gửi để không gửi lại khi số không đổi, và lùi dần khi Hub/site chưa nhận. Mất bảng này chỉ làm gửi lại một lần.
export const SQLITE_ACTIVITY_DAY_SENT = `
  CREATE TABLE IF NOT EXISTS activity_day_sent (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    day TEXT NOT NULL,
    payload_hash TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at TEXT NOT NULL DEFAULT '',
    sent_at TEXT,
    last_error TEXT,
    PRIMARY KEY (tenant_id, account_id, day)
  );
`;

export const MYSQL_ACTIVITY_DAY_SENT = `CREATE TABLE IF NOT EXISTS activity_day_sent (
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  day VARCHAR(10) NOT NULL,
  payload_hash CHAR(64) NOT NULL DEFAULT '',
  state VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  next_at VARCHAR(32) NOT NULL DEFAULT '',
  sent_at VARCHAR(32) NULL,
  last_error VARCHAR(500) NULL,
  PRIMARY KEY (tenant_id, account_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// [2026-10-15 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9 — migration 046: `job_outcomes` — MỘT dòng mỗi VIỆC (lượt có kết quả): kết quả, điểm, token của đúng lượt đó.
// Bảng PHÁI SINH từ `token_ledger` (dựng lại được bất cứ lúc nào, ghi đè theo (tenant, account, turn)), KHÔNG phải sổ. `billed_tokens` CHỈ ở cell: không bao giờ vào gói gửi site (doc 20 §4).
export const SQLITE_JOB_OUTCOMES = `
  CREATE TABLE IF NOT EXISTS job_outcomes (
    tenant_id INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    day TEXT NOT NULL,
    status TEXT NOT NULL,
    outcomes TEXT NOT NULL DEFAULT '[]',
    points INTEGER NOT NULL DEFAULT 0,
    billed_tokens INTEGER NOT NULL DEFAULT 0,
    ledger_seq_max INTEGER NOT NULL DEFAULT 0,
    points_rev TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, account_id, turn_id)
  );
  CREATE INDEX IF NOT EXISTS idx_jo_day ON job_outcomes (tenant_id, account_id, day);
  CREATE INDEX IF NOT EXISTS idx_jo_day_all ON job_outcomes (day);
`;

export const MYSQL_JOB_OUTCOMES = [
  `CREATE TABLE IF NOT EXISTS job_outcomes (
  tenant_id BIGINT NOT NULL,
  account_id VARCHAR(64) NOT NULL,
  turn_id VARCHAR(128) NOT NULL,
  day VARCHAR(10) NOT NULL,
  status VARCHAR(8) NOT NULL,
  outcomes VARCHAR(500) NOT NULL DEFAULT '[]',
  points INT NOT NULL DEFAULT 0,
  billed_tokens BIGINT NOT NULL DEFAULT 0,
  ledger_seq_max BIGINT NOT NULL DEFAULT 0,
  points_rev VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, account_id, turn_id),
  KEY idx_jo_day (tenant_id, account_id, day),
  KEY idx_jo_day_all (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — migration 048: `token_ledger.owner_user_ref` = user_ref (user_hash của site) của CHỦ số lúc ghi hàng.
// Lưu lượng thuộc về chủ lúc chạy (số có thể đổi chủ sau). NULL được: hàng cũ giữ nguyên, KHÔNG băm lại; `canonicalOf` chỉ đưa khoá này vào băm khi khác null.
export const SQLITE_LEDGER_OWNER_USER_REF_INDEX = "CREATE INDEX IF NOT EXISTS idx_tl_owner ON token_ledger (tenant_id, owner_user_ref, occurred_at)";

export const MYSQL_LEDGER_OWNER_USER_REF =
  "ALTER TABLE token_ledger ADD COLUMN owner_user_ref VARCHAR(64) NULL, ADD KEY idx_tl_owner (tenant_id, owner_user_ref, occurred_at)";

// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — migration 060: `token_ledger.subject_ref` = tệp mà lời gọi phục vụ (`TL-<id>` hoặc `file:<msgId>`).
// Mọi lần gọi trong chuỗi đọc MỘT tệp (ocr · json · fast · summary, hàng tool ocr/stt/video_read) mang cùng tham chiếu ⇒ menu "Sử dụng" gom chi phí theo tệp.
// NULL được: hàng cũ giữ nguyên, KHÔNG băm lại; `canonicalOf` chỉ đưa khoá này vào băm khi khác null (y như 043/048).
export const SQLITE_LEDGER_SUBJECT_REF_INDEX = "CREATE INDEX IF NOT EXISTS idx_tl_subject ON token_ledger (tenant_id, subject_ref)";

export const MYSQL_LEDGER_SUBJECT_REF =
  "ALTER TABLE token_ledger ADD COLUMN subject_ref VARCHAR(64) NULL, ADD KEY idx_tl_subject (tenant_id, subject_ref)";
