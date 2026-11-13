/**
 * Bizcity Central Brain - migration 052: cell gửi thay chủ (PHASE-0.120).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4/B9 — bảng nháp gửi thay (cũng là sổ trace cho admin) + danh bạ đồng bộ

/**
 * outreach_drafts: MỘT dòng = một lần chủ nhờ gửi (nháp → duyệt → kết quả). Cũng là SỔ để admin client trace "gửi có đúng không"
 *   (D120-18): ai nhờ (owner_thread_id = UID chủ), gửi cho ai (recipients_json), nội dung đúng như đã duyệt (body), kết quả từng
 *   người nhận (result_json), lý do bị chặn (error_code). Không xoá khi đã gửi; nháp hết hạn chỉ đổi trạng thái.
 *   status: pending | waiting_first_contact | sending | sent | partial | failed | scheduled | rejected | expired
 *   attachment_json: {relPath, fileName} của file trong kho chat CHỦ (file cell vừa soạn hoặc chủ đã gửi) - SW2. send_at: ISO UTC hẹn giờ gửi (SW3), rỗng = gửi ngay khi duyệt.
 *   recipients_json: [{threadId, threadType, name, body?}] - body riêng từng người (cá nhân hoá), vắng ⇒ dùng body chung.
 * zalo_directory: danh bạ đồng bộ từ Zalo (D120-14/19) - CHỈ uid, tên, loại, số thành viên nhóm. Không số điện thoại, ảnh, ngày sinh.
 */

export const OUTREACH_TABLES = ["outreach_drafts", "zalo_directory"] as const;

export const SQLITE_OUTREACH = `
  CREATE TABLE IF NOT EXISTS outreach_drafts (
    id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    account_id TEXT NOT NULL,
    owner_thread_id TEXT NOT NULL,
    code TEXT NOT NULL,
    recipients_json TEXT NOT NULL,
    body TEXT NOT NULL,
    signature TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_turn_id INTEGER NOT NULL DEFAULT 0,
    attachment_json TEXT NOT NULL DEFAULT '',
    send_at TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '[]',
    error_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    decided_at TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_outreach_drafts_acc ON outreach_drafts (account_id, owner_thread_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_outreach_drafts_tenant ON outreach_drafts (tenant_id, created_at);

  CREATE TABLE IF NOT EXISTS zalo_directory (
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    uid TEXT NOT NULL,
    tenant_id INTEGER NOT NULL DEFAULT 0,
    display_name TEXT NOT NULL DEFAULT '',
    member_count INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (account_id, kind, uid)
  );
  CREATE INDEX IF NOT EXISTS idx_zalo_directory_tenant ON zalo_directory (tenant_id, account_id);
`;

export const MYSQL_OUTREACH = [
  `CREATE TABLE IF NOT EXISTS outreach_drafts (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  account_id VARCHAR(64) NOT NULL,
  owner_thread_id VARCHAR(64) NOT NULL,
  code VARCHAR(12) NOT NULL,
  recipients_json TEXT NOT NULL,
  body MEDIUMTEXT NOT NULL,
  signature VARCHAR(191) NOT NULL DEFAULT '',
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  created_turn_id BIGINT NOT NULL DEFAULT 0,
  attachment_json TEXT NOT NULL,
  send_at VARCHAR(32) NOT NULL DEFAULT '',
  result_json TEXT NOT NULL,
  error_code VARCHAR(64) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  decided_at VARCHAR(32) NOT NULL DEFAULT '',
  KEY idx_outreach_drafts_acc (account_id, owner_thread_id, status, created_at),
  KEY idx_outreach_drafts_tenant (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS zalo_directory (
  account_id VARCHAR(64) NOT NULL,
  kind VARCHAR(12) NOT NULL,
  uid VARCHAR(64) NOT NULL,
  tenant_id BIGINT NOT NULL DEFAULT 0,
  display_name VARCHAR(255) NOT NULL DEFAULT '',
  member_count INT NOT NULL DEFAULT 0,
  synced_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (account_id, kind, uid),
  KEY idx_zalo_directory_tenant (tenant_id, account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];

// [2026-10-17 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 vòng 4 (doc 66) — migration 055: số điện thoại của bạn bè, LƯU ẨN trong danh bạ.
/**
 * zalo_directory.phone: chữ số đã chuẩn hoá (đầu 84, không +, không số 0 đầu) nếu Zalo trả về `phoneNumber` của bạn bè. Chủ chốt vòng 4:
 * "vẫn nên lưu sdt vào nếu có, nhưng để hidden, không show ra" - đổi ý so với D120-19. Cột này CHỈ dùng để so khớp lúc tìm người nhận;
 * không route / tool / giao diện / log nào trả ra (xem `directory-store.ts`: không cột nào ngoài `findDirectoryByPhone` đọc nó).
 */
export const SQLITE_OUTREACH_PHONE_COLUMNS: [string, string, string][] = [["zalo_directory", "phone", "TEXT NOT NULL DEFAULT ''"]];
export const SQLITE_OUTREACH_PHONE_INDEX = "CREATE INDEX IF NOT EXISTS idx_zalo_directory_phone ON zalo_directory (account_id, phone);";
export const MYSQL_OUTREACH_PHONE = [
  "ALTER TABLE zalo_directory ADD COLUMN phone VARCHAR(20) NOT NULL DEFAULT '', ADD KEY idx_zalo_directory_phone (account_id, phone);",
];
