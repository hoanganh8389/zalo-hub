// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z1 — migration 064: tài khoản biết mình là Zalo hay Facebook cá nhân,
// tenant khai nền tảng site đã nhận được (D017-5). Chỉ thêm cột, có mặc định ⇒ dòng cũ = Zalo, chạy lại vô hại.

/** [bảng, cột, định nghĩa SQLite] — chạy qua addColumnIfMissing */
export const SQLITE_FB_PERSONAL_COLUMNS: [string, string, string][] = [
  ["accounts", "platform", "TEXT NOT NULL DEFAULT 'zalo_personal'"],
  ["accounts", "fb_uid", "TEXT NOT NULL DEFAULT ''"],
  // Danh sách cách nhau dấu phẩy; rỗng = site chỉ nhận Zalo (site cũ không biết trường `platform`)
  ["tenants", "accepts_platforms", "TEXT NOT NULL DEFAULT ''"],
];

export const SQLITE_FB_PERSONAL_INDEX = "CREATE INDEX IF NOT EXISTS idx_accounts_fb_uid ON accounts (fb_uid)";

// MySQL: TEXT không có DEFAULT ở bản cũ ⇒ VARCHAR
export const MYSQL_FB_PERSONAL = [
  "ALTER TABLE accounts ADD COLUMN platform VARCHAR(32) NOT NULL DEFAULT 'zalo_personal', ADD COLUMN fb_uid VARCHAR(64) NOT NULL DEFAULT '', ADD KEY idx_accounts_fb_uid (fb_uid)",
  "ALTER TABLE tenants ADD COLUMN accepts_platforms VARCHAR(191) NOT NULL DEFAULT ''",
];
