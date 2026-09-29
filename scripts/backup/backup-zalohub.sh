#!/usr/bin/env bash
# Backup CSDL MySQL `zalohub` (PHASE-0.80 · Track D · 2a-7).
#
# Gắn vào lịch mysqldump đang có của WP (cùng cron, cùng thư mục, cùng retention).
# InnoDB + --single-transaction ⇒ không khoá bảng, cell chạy tiếp trong lúc dump.
# Kèm file .counts (số dòng từng bảng lúc dump) để restore-drill.sh đối chiếu.
#
# Tham số qua env (không có mật khẩu trong lệnh/ps):
#   MYSQL_HOST          (mặc định 127.0.0.1)
#   MYSQL_PORT          (mặc định 3306)
#   MYSQL_USER          (mặc định zalohub_rw)
#   MYSQL_PASSWORD_FILE file chứa mật khẩu, quyền 0600 (ưu tiên)  |  MYSQL_PASSWORD
#   MYSQL_DATABASE      (mặc định zalohub)
#   BACKUP_DIR          (mặc định /backup/mysql)
#   KEEP_DAYS           (mặc định 14 - đường lùi cutover 2b)
#
# Dùng: backup-zalohub.sh            # tạo BACKUP_DIR/zalohub-YYYYMMDD-HHMMSS.sql.gz + .counts
set -euo pipefail

MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
MYSQL_PORT="${MYSQL_PORT:-3306}"
MYSQL_USER="${MYSQL_USER:-zalohub_rw}"
MYSQL_DATABASE="${MYSQL_DATABASE:-zalohub}"
BACKUP_DIR="${BACKUP_DIR:-/backup/mysql}"
KEEP_DAYS="${KEEP_DAYS:-14}"

if [[ -n "${MYSQL_PASSWORD_FILE:-}" ]]; then
  MYSQL_PWD="$(<"$MYSQL_PASSWORD_FILE")"
elif [[ -n "${MYSQL_PASSWORD:-}" ]]; then
  MYSQL_PWD="$MYSQL_PASSWORD"
else
  echo "Thiếu MYSQL_PASSWORD_FILE hoặc MYSQL_PASSWORD" >&2
  exit 2
fi
export MYSQL_PWD   # mysql/mysqldump đọc biến này, không lộ trên dòng lệnh

command -v mysqldump >/dev/null || { echo "Không có mysqldump" >&2; exit 2; }
mkdir -p "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR" 2>/dev/null || true

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/${MYSQL_DATABASE}-${STAMP}.sql.gz"
COUNTS="$BACKUP_DIR/${MYSQL_DATABASE}-${STAMP}.counts"
TMP="$OUT.part"

# Đếm từng bảng TRƯỚC dump (cùng lúc, sai số vài dòng khi cell đang ghi là bình thường)
mysql -h "$MYSQL_HOST" -P "$MYSQL_PORT" -u "$MYSQL_USER" --batch --skip-column-names "$MYSQL_DATABASE" \
  -e "SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY TABLE_NAME" \
  | while read -r t; do
      n="$(mysql -h "$MYSQL_HOST" -P "$MYSQL_PORT" -u "$MYSQL_USER" --batch --skip-column-names "$MYSQL_DATABASE" -e "SELECT COUNT(*) FROM \`$t\`")"
      printf '%s\t%s\n' "$t" "$n"
    done > "$COUNTS"

mysqldump -h "$MYSQL_HOST" -P "$MYSQL_PORT" -u "$MYSQL_USER" \
  --single-transaction --quick --skip-lock-tables \
  --routines=0 --triggers=0 --events=0 \
  --default-character-set=utf8mb4 \
  "$MYSQL_DATABASE" | gzip -6 > "$TMP"
mv "$TMP" "$OUT"
chmod 0600 "$OUT" "$COUNTS"

echo "Backup: $OUT ($(du -h "$OUT" | cut -f1)) · bảng: $(wc -l < "$COUNTS")"
echo "NHẮC: khoá CREDENTIALS_ENCRYPTION_KEY (và _PREVIOUS) phải được backup cùng chỗ - dump không có khoá là vô dụng."

# Dọn bản cũ
find "$BACKUP_DIR" -maxdepth 1 -name "${MYSQL_DATABASE}-*.sql.gz" -mtime "+$KEEP_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name "${MYSQL_DATABASE}-*.counts" -mtime "+$KEEP_DAYS" -delete
