#!/usr/bin/env bash
# Restore drill CSDL `zalohub` vào CSDL TẠM `zalohub_restore` (PHASE-0.80 · 2a-7).
#
# Gate G-2a: "restore đủ bảng, cell chạy được trên bản restore". Script này làm
# phần 1 (nạp + đếm đối chiếu); phần 2 (chạy cell tạm với MYSQL_DATABASE=zalohub_restore
# rồi kiểm /wp/health) in ra hướng dẫn ở cuối - xem scripts/mysql/README.md §4.
#
# KHÔNG BAO GIỜ nạp vào CSDL production. Tên CSDL đích mặc định zalohub_restore và
# script từ chối nếu RESTORE_DATABASE trùng MYSQL_DATABASE nguồn.
#
# Env:
#   MYSQL_HOST / MYSQL_PORT / MYSQL_USER / MYSQL_PASSWORD_FILE|MYSQL_PASSWORD  (như backup-zalohub.sh)
#   RESTORE_DATABASE   (mặc định zalohub_restore - phải tồn tại, GRANT cho user, xem create-db.sql)
#   SOURCE_DATABASE    (mặc định zalohub - chỉ để chặn nhầm)
#
# Dùng: restore-drill.sh /backup/mysql/zalohub-YYYYMMDD-HHMMSS.sql.gz
set -euo pipefail

DUMP="${1:-}"
[[ -n "$DUMP" && -f "$DUMP" ]] || { echo "Dùng: $0 <file .sql.gz>" >&2; exit 2; }

MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
MYSQL_PORT="${MYSQL_PORT:-3306}"
MYSQL_USER="${MYSQL_USER:-zalohub_rw}"
RESTORE_DATABASE="${RESTORE_DATABASE:-zalohub_restore}"
SOURCE_DATABASE="${SOURCE_DATABASE:-zalohub}"

if [[ "$RESTORE_DATABASE" == "$SOURCE_DATABASE" ]]; then
  echo "TỪ CHỐI: RESTORE_DATABASE trùng CSDL nguồn ($SOURCE_DATABASE) - drill chỉ nạp vào CSDL tạm" >&2
  exit 2
fi
if [[ -n "${MYSQL_PASSWORD_FILE:-}" ]]; then
  MYSQL_PWD="$(<"$MYSQL_PASSWORD_FILE")"
elif [[ -n "${MYSQL_PASSWORD:-}" ]]; then
  MYSQL_PWD="$MYSQL_PASSWORD"
else
  echo "Thiếu MYSQL_PASSWORD_FILE hoặc MYSQL_PASSWORD" >&2
  exit 2
fi
export MYSQL_PWD

M=(mysql -h "$MYSQL_HOST" -P "$MYSQL_PORT" -u "$MYSQL_USER" --batch --skip-column-names)

echo "1/3 Làm sạch $RESTORE_DATABASE (drop mọi bảng/view cũ)..."
"${M[@]}" "$RESTORE_DATABASE" -e "SELECT CONCAT('DROP ', IF(table_type='VIEW','VIEW','TABLE'), ' IF EXISTS \`', TABLE_NAME, '\`;') FROM information_schema.tables WHERE table_schema = DATABASE()" \
  | { echo "SET FOREIGN_KEY_CHECKS=0;"; cat; } | "${M[@]}" "$RESTORE_DATABASE"

echo "2/3 Nạp $DUMP ..."
T0=$(date +%s)
gzip -dc "$DUMP" | "${M[@]}" "$RESTORE_DATABASE"
echo "    xong sau $(( $(date +%s) - T0 )) s"

echo "3/3 Đếm bảng và đối chiếu với .counts lúc dump (nếu có)..."
COUNTS="${DUMP%.sql.gz}.counts"
FAIL=0
printf '%-28s %10s %10s  %s\n' "bảng" "restore" "lúc dump" "kết quả"
"${M[@]}" "$RESTORE_DATABASE" -e "SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY TABLE_NAME" \
  | while read -r t; do
      n="$("${M[@]}" "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM \`$t\`")"
      if [[ -f "$COUNTS" ]]; then
        m="$(awk -F'\t' -v t="$t" '$1==t {print $2}' "$COUNTS")"
        if [[ -z "$m" ]]; then kq="(không có trong .counts)";
        elif [[ "$m" == "$n" ]]; then kq="khớp";
        else kq="LỆCH"; echo "$t" >> "/tmp/restore-drill-lech.$$"; fi
      else
        m="-"; kq=""
      fi
      printf '%-28s %10s %10s  %s\n' "$t" "$n" "$m" "$kq"
    done
if [[ -f "/tmp/restore-drill-lech.$$" ]]; then FAIL=1; rm -f "/tmp/restore-drill-lech.$$"; fi

VIEWS="$("${M[@]}" "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM information_schema.views WHERE table_schema = DATABASE() AND TABLE_NAME LIKE 'ro\\_%'")"
echo "view ro_*: $VIEWS"

cat <<EOF

Bước tiếp (phần 2 của drill - chạy cell TẠM trên bản restore, không đụng cell đang chạy):
  MYSQL_DATABASE=$RESTORE_DATABASE STORE_DRIVER=mysql DASHBOARD_PORT=3910 WP_SURFACE_PORT=3911 \\
    DATA_DIR=/tmp/zalohub-restore-drill node dist/src/index.js
  curl -fsS http://127.0.0.1:3910/api/health        # {"ok":true}
  # /wp/health cần header cell secret như Hub gọi - phải báo driver "mysql" và đúng số account
Ghi ngày, tên dump, thời gian nạp, bảng đếm vào evidence G-2a.
EOF

if [[ "$FAIL" == "1" ]]; then
  echo "KẾT QUẢ: CÓ BẢNG LỆCH ĐẾM (xem trên) - dump đang chạy giữa lúc cell ghi thì lệch vài dòng là bình thường; lệch lớn = xem lại." >&2
  exit 1
fi
echo "KẾT QUẢ: restore OK"
