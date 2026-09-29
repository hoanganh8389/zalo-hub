#!/usr/bin/env bash
# Backup volume Docker `zalo_hub_data` (PHASE-0.80 · Track D · 2a-8):
# media + credentials.enc (cookie Zalo đã mã hoá) + SQLite (khi còn dùng) + log.
#
# Cách làm: chạy một container tạm mount volume chỉ đọc, tar ra BACKUP_DIR.
# Không dừng cell. Bỏ qua file WAL/SHM của SQLite (`*.db-wal`, `*.db-shm`) vì tar
# giữa lúc ghi cho bản WAL không nhất quán - xem ghi chú SQLite bên dưới.
#
# Env:
#   VOLUME       (mặc định zalo_hub_data)
#   BACKUP_DIR   (mặc định /backup/zalo-hub)
#   KEEP_DAYS    (mặc định 14)
#   WITH_SQLITE  (mặc định 1) - 0 để bỏ luôn *.db khỏi tar (sau khi đã sang MySQL)
#   WITH_LOGS    (mặc định 0) - 1 để kèm thư mục logs
#
# Dùng: backup-volume.sh
#
# ---- SQLite: bản nhất quán thay vì tar file đang mở ----
# Khi cell còn STORE_DRIVER=sqlite, tar `zalo-agent.db` lúc đang ghi (WAL) có
# thể thiếu giao dịch cuối. Muốn bản nhất quán thì dùng API backup của SQLite
# (an toàn khi DB đang mở, không khoá lâu):
#   docker run --rm -v zalo_hub_data:/data:ro -v "$BACKUP_DIR":/out \
#     keinos/sqlite3 sqlite3 /data/zalo-agent.db ".backup /out/zalo-agent-$(date +%F).db"
#   # hoặc trong container cell (node có sẵn node:sqlite):
#   docker exec zalo-hub node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/zalo-agent.db',{readOnly:true});d.exec(\"VACUUM INTO '/data/backup-zalo-agent.db'\");d.close()"
#   rồi docker cp zalo-hub:/data/backup-zalo-agent.db "$BACKUP_DIR"/ && docker exec zalo-hub rm /data/backup-zalo-agent.db
# `VACUUM INTO` / `.backup` đều cho file .db độc lập, không cần -wal/-shm.
#
# ---- Khoá mã hoá ----
# credentials.enc và cột API key chỉ mở được bằng CREDENTIALS_ENCRYPTION_KEY
# (và _PREVIOUS khi đang xoay). Backup .env (hoặc riêng khoá) cùng chỗ, quyền 0600.
set -euo pipefail

VOLUME="${VOLUME:-zalo_hub_data}"
BACKUP_DIR="${BACKUP_DIR:-/backup/zalo-hub}"
KEEP_DAYS="${KEEP_DAYS:-14}"
WITH_SQLITE="${WITH_SQLITE:-1}"
WITH_LOGS="${WITH_LOGS:-0}"

command -v docker >/dev/null || { echo "Không có docker" >&2; exit 2; }
docker volume inspect "$VOLUME" >/dev/null 2>&1 || { echo "Volume $VOLUME không tồn tại" >&2; exit 2; }
mkdir -p "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR" 2>/dev/null || true

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/${VOLUME}-${STAMP}.tar.gz"

EXCLUDES=(--exclude='*.db-wal' --exclude='*.db-shm' --exclude='tmp' --exclude='tmp/*')
[[ "$WITH_SQLITE" == "1" ]] || EXCLUDES+=(--exclude='*.db')
[[ "$WITH_LOGS" == "1" ]] || EXCLUDES+=(--exclude='logs' --exclude='logs/*')

# Container tạm, volume mount chỉ đọc; tar ra stdout để không cần ghi vào volume
docker run --rm -v "$VOLUME":/data:ro alpine:3 \
  tar -C /data "${EXCLUDES[@]}" -czf - . > "$OUT.part"
mv "$OUT.part" "$OUT"
chmod 0600 "$OUT"

echo "Backup volume: $OUT ($(du -h "$OUT" | cut -f1))"
echo "Gồm: accounts/*/credentials.enc, media, $( [[ "$WITH_SQLITE" == "1" ]] && echo 'sqlite (*.db, không WAL)' || echo 'không sqlite' )$( [[ "$WITH_LOGS" == "1" ]] && echo ', logs' )"
echo "NHẮC: backup CREDENTIALS_ENCRYPTION_KEY cùng chỗ (quyền 0600) - không có khoá thì credentials.enc vô dụng."

find "$BACKUP_DIR" -maxdepth 1 -name "${VOLUME}-*.tar.gz" -mtime "+$KEEP_DAYS" -print -delete
