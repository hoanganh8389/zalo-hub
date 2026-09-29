-- =============================================================================
-- zalo-hub · CSDL MySQL riêng `zalohub` trên cùng máy chủ MySQL của WP
-- (PHASE-0.80 · Track D · 2a-2 · doc 15 §3.2, D-L29 = a)
-- =============================================================================
--
-- Chạy MỘT LẦN bằng user quản trị MySQL (root / user cPanel có CREATE USER):
--   mysql -u root -p < scripts/mysql/create-db.sql
--
-- TRƯỚC KHI CHẠY: thay hai chỗ CHANGE_ME bằng mật khẩu thật (tạo bằng
--   openssl rand -base64 32), rồi ghi mật khẩu rw vào .env trên VPS
--   (MYSQL_PASSWORD) - KHÔNG commit file này sau khi điền mật khẩu.
--
-- Nguyên tắc:
--   - CSDL riêng, KHÔNG đụng bảng wp_*, không dùng drop-in db.php.
--   - `zalohub_rw`: user của cell, ALL trên zalohub.* và CHỈ zalohub.*;
--     max_user_connections 10 để MySQL của WP không bị cell chiếm kết nối
--     (pool của cell ≤ 10, MYSQL_POOL_SIZE mặc định 8 - doc 15 §7).
--   - `zalohub_ro`: user cho Network-admin của WP Hub đọc read model (2c-1,
--     D-L30) - CHỈ SELECT trên các VIEW ro_* (không thấy prompt/persona/cookie).
--     View do migration `003_read_model_views` của cell tạo (MYSQL_READ_MODEL_VIEWS
--     trong src/db/migrations/mysql-schema.ts) - GRANT trên view tạo được trước
--     khi view tồn tại (MySQL cho phép grant theo tên), nhưng chỉ dùng được sau
--     khi cell chạy lần đầu với STORE_DRIVER=mysql.
--   - Host 127.0.0.1: container chạy `network_mode: host` nên kết nối từ
--     loopback; nếu dùng socket thì thêm user @'localhost' tương tự.
--   - utf8mb4_unicode_ci cho tiếng Việt; InnoDB.

CREATE DATABASE IF NOT EXISTS `zalohub`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- User ghi của cell
-- ---------------------------------------------------------------------------
CREATE USER IF NOT EXISTS 'zalohub_rw'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME';
ALTER USER 'zalohub_rw'@'127.0.0.1'
  IDENTIFIED BY 'CHANGE_ME'
  WITH MAX_USER_CONNECTIONS 10;
GRANT ALL PRIVILEGES ON `zalohub`.* TO 'zalohub_rw'@'127.0.0.1';

-- ---------------------------------------------------------------------------
-- User chỉ đọc cho Network-admin (read model) - SELECT trên từng view ro_*
-- Danh sách view = MYSQL_READ_MODEL_VIEWS; thêm view mới thì thêm GRANT ở đây.
-- ---------------------------------------------------------------------------
CREATE USER IF NOT EXISTS 'zalohub_ro'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME';
ALTER USER 'zalohub_ro'@'127.0.0.1'
  IDENTIFIED BY 'CHANGE_ME'
  WITH MAX_USER_CONNECTIONS 5;
GRANT SELECT ON `zalohub`.`ro_accounts`  TO 'zalohub_ro'@'127.0.0.1';
GRANT SELECT ON `zalohub`.`ro_usage_7d`  TO 'zalohub_ro'@'127.0.0.1';
GRANT SELECT ON `zalohub`.`ro_sessions`  TO 'zalohub_ro'@'127.0.0.1';
GRANT SELECT ON `zalohub`.`ro_schedule`  TO 'zalohub_ro'@'127.0.0.1';
GRANT SELECT ON `zalohub`.`ro_traces`    TO 'zalohub_ro'@'127.0.0.1';
GRANT SELECT ON `zalohub`.`ro_outbox`    TO 'zalohub_ro'@'127.0.0.1';

FLUSH PRIVILEGES;

-- Kiểm nhanh (từ VPS, không in mật khẩu):
--   mysql -h 127.0.0.1 -u zalohub_rw -p zalohub -e 'SELECT 1'
--   mysql -h 127.0.0.1 -u zalohub_ro -p zalohub -e 'SHOW GRANTS'
--
-- Restore drill (2a-7) dùng CSDL tạm `zalohub_restore` - cấp thêm cho rw:
--   CREATE DATABASE IF NOT EXISTS `zalohub_restore` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
--   GRANT ALL PRIVILEGES ON `zalohub_restore`.* TO 'zalohub_rw'@'127.0.0.1';
