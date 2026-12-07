#!/usr/bin/env bash
# [2026-11-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.146 — một lệnh cập nhật Cell zalo-hub trên VPS (theo khuôn open-ketoan scripts/cap-nhat.sh).
# =============================================================================
# Cập nhật Cell trên máy chủ: lấy code mới (git) → sao lưu CSDL → dựng image + thay container (swap-cell-image.sh) → kiểm tra.
#
#   bash /www/wwwroot/zalo-hub/scripts/cap-nhat.sh              # cập nhật đầy đủ
#   bash /www/wwwroot/zalo-hub/scripts/cap-nhat.sh --dry-run    # chỉ xem sẽ đổi gì, không đổi gì
#   bash /www/wwwroot/zalo-hub/scripts/cap-nhat.sh --chi-lay-ma # chỉ lấy code (git), không sao lưu / dựng / thay container
#   bash /www/wwwroot/zalo-hub/scripts/cap-nhat.sh --rollback   # đưa container về image :prev (bản chạy ngay trước đó)
#
# NGUỒN CHÂN LÝ = GitHub (main). Quy trình: sửa trên nhánh → PR → chủ duyệt + merge → chạy script này trên VPS. Không rải file bằng tarball nữa.
#
# Tuỳ chọn thêm:  --backup (BẬT sao lưu CSDL; mặc định BỎ QUA vì MySQL ở máy khác)   --yes (không hỏi lại ở lần chuyển sang git đầu tiên)   --force (dựng lại dù code không đổi)
# Biến môi trường (tuỳ chọn):
#   ZALO_HUB_DIR      thư mục Cell                 (mặc định /www/wwwroot/zalo-hub)
#   ZALO_HUB_REMOTE   địa chỉ repo                 (mặc định git@github.com:hoanganh8389/zalo-hub.git — repo private, cần Deploy Key)
#   ZALO_HUB_BRANCH   nhánh                        (mặc định main)
#   BACKUP_DIR        nơi lưu sao lưu              (mặc định /www/backup/zalo-hub)
#   BACKUP_MYSQL_HOST máy MySQL khi sao lưu từ host (mặc định lấy MYSQL_HOST trong env/.env)
#
# LẦN ĐẦU, thư mục chưa phải kho git (code từng được tải lên bằng tarball): script tự nén bản code cũ vào BACKUP_DIR, nối thư mục
# với repo bằng `git init` + `read-tree` rồi LIỆT KÊ file trên máy chủ khác với main trước khi ghi đè. .env, env/, data/, logs/ nằm
# trong .gitignore nên không bị đụng. Mã nguồn chỉ thay bằng `git reset --hard origin/<nhánh>` SAU khi anh/chị xác nhận.
#
# Luật không bao giờ phá (như swap-cell-image.sh): không in nội dung .env, không chown -R thư mục Cell, không docker prune / down -v.
# =============================================================================
set -euo pipefail

# [2026-12-08 12:40 AM Johnny Chu - Chu Hoàng Anh] OPS-VPS-AAPANEL — mac dinh theo VPS aaPanel (truoc: /home/vibeyeuc/zalo-hub, /home/vibeyeuc/backups)
DIR="${ZALO_HUB_DIR:-/www/wwwroot/zalo-hub}"
REMOTE="${ZALO_HUB_REMOTE:-git@github.com:hoanganh8389/zalo-hub.git}"
BRANCH="${ZALO_HUB_BRANCH:-main}"
BACKUP_DIR="${BACKUP_DIR:-/www/backup/zalo-hub}"

DRY=0; GIT_ONLY=0; ROLLBACK=0; SKIP_BACKUP=1; ASSUME_YES=0; FORCE=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --chi-lay-ma) GIT_ONLY=1 ;;
    --rollback) ROLLBACK=1 ;;
    --backup) SKIP_BACKUP=0 ;;
    --skip-backup) SKIP_BACKUP=1 ;;   # giữ tương thích; đã là mặc định
    --yes) ASSUME_YES=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n 2,28p "$0"; exit 0 ;;
    *) echo "Tham số không hợp lệ: $a (xem: $0 --help)" >&2; exit 2 ;;
  esac
done

die() { echo "DỪNG: $*" >&2; exit 1; }
step() { echo; echo "== $1"; }
# git chạy bằng root trên thư mục của user khác ⇒ khai safe.directory cho đúng thư mục này; không bao giờ hỏi mật khẩu (treo).
g() { GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new}" git -c "safe.directory=$DIR" -C "$DIR" "$@"; }

[ -d "$DIR" ] || die "không thấy thư mục $DIR (đặt ZALO_HUB_DIR nếu Cell ở chỗ khác)."
if [ "$GIT_ONLY" = "0" ]; then
  [ "$(id -u)" -eq 0 ] || die "cần chạy bằng root (docker.sock)."
  command -v docker >/dev/null || die "không có docker."
fi
command -v git >/dev/null || die "không có git (cài: dnf/apt install git)."
cd "$DIR"
echo "Thư mục: $DIR | nhánh: $BRANCH | chế độ: $([ "$ROLLBACK" = 1 ] && echo rollback || { [ "$DRY" = 1 ] && echo dry-run || { [ "$GIT_ONLY" = 1 ] && echo chỉ-lấy-mã || echo cập-nhật; }; })"

# ---------------------------------------------------------------------------------------------------------------
if [ "$ROLLBACK" = "1" ]; then
  step "Rollback: đưa container về image :prev"
  [ -f scripts/swap-cell-image.sh ] || die "không có scripts/swap-cell-image.sh."
  bash scripts/swap-cell-image.sh --rollback
  [ -f .git/cap-nhat-truoc ] && echo "Lưu ý: image đã về bản cũ, còn MÃ NGUỒN vẫn ở bản mới. Muốn khớp lại: git -C $DIR reset --hard $(cat .git/cap-nhat-truoc)  (rồi chạy lại với --force khi sẵn sàng)."
  exit 0
fi

# ---------------------------------------------------------------------------------------------------------------
step "1. Lấy code mới từ $REMOTE ($BRANCH)"

fail_fetch() {
  cat >&2 <<EOF

Không lấy được code từ $REMOTE. Repo này là PRIVATE nên máy chủ cần Deploy Key (chỉ đọc), làm một lần:
  1) ssh-keygen -t ed25519 -f ~/.ssh/zalo_hub_deploy_key -N ""
     cat ~/.ssh/zalo_hub_deploy_key.pub
  2) GitHub → hoanganh8389/zalo-hub → Settings → Deploy keys → Add deploy key, dán khoá công khai, KHÔNG tick "Allow write access".
  3) printf 'Host github.com\n  IdentityFile ~/.ssh/zalo_hub_deploy_key\n  IdentitiesOnly yes\n' >> ~/.ssh/config && chmod 600 ~/.ssh/config
  4) Thử: ssh -T git@github.com   (phải thấy "successfully authenticated")
Rồi chạy lại script này.
EOF
  exit 1
}

# Kho hợp lệ = git thấy đúng THƯ MỤC NÀY là gốc kho (không phải kho ở thư mục cha). Tarball từng kéo theo .git rỗng / hỏng ⇒ "-d .git" đúng nhưng git vẫn báo not a repository.
# (git trả đúng ".git" khi gốc kho là thư mục hiện tại; kho ở thư mục cha hoặc không có kho thì trả khác / lỗi)
if [ "$(g rev-parse --git-dir 2>/dev/null || true)" != ".git" ]; then
  if [ -e .git ]; then
    BAD=".git.hong-$(date +%F-%H%M%S)"
    echo "   Có .git nhưng KHÔNG phải kho git hợp lệ ($(ls -A .git 2>/dev/null | wc -l | tr -d ' ') mục bên trong — thường là .git rỗng đi kèm tarball)."
    if [ "$DRY" = "1" ]; then
      echo "   [dry-run] thật sự sẽ: dời nó sang $BAD, nối repo, liệt kê file khác main, hỏi xác nhận. Chạy bỏ --dry-run để làm."
      exit 0
    fi
    mv .git "$BAD" || die "không dời được .git hỏng."
    echo "   Đã dời sang $BAD (xoá tay được khi đã chắc)."
  fi
  echo "   Thư mục chưa phải kho git (code tải lên bằng tarball). Nối với repo, CHƯA ghi đè gì."
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR" 2>/dev/null || true
  SRC_TAR="$BACKUP_DIR/zalo-hub-ma-nguon-$(date +%F-%H%M).tar.gz"
  base="$(basename "$DIR")"
  if [ "$DRY" = "0" ]; then
    tar czf "$SRC_TAR" -C "$(dirname "$DIR")" --exclude="$base/node_modules" --exclude="$base/web/node_modules" --exclude="$base/data" \
      --exclude="$base/dist" --exclude="$base/web/dist" --exclude="$base/logs" "$base" || die "nén bản code cũ thất bại."
    echo "   Đã nén bản code cũ (không gồm node_modules/data/dist/logs): $SRC_TAR ($(du -h "$SRC_TAR" | cut -f1))"
  fi
  # mọi đường thoát trước khi reset xong (lỗi, từ chối, dry-run, không có bàn phím) đều gỡ .git vừa tạo: không để lại kho nửa vời
  trap 'rm -rf "$DIR/.git"' EXIT
  g init -q -b "$BRANCH" 2>/dev/null || { g init -q && g symbolic-ref HEAD "refs/heads/$BRANCH"; }
  g remote add origin "$REMOTE" 2>/dev/null || g remote set-url origin "$REMOTE"
  if ! g fetch -q origin "$BRANCH" 2>/tmp/cap-nhat-fetch.err; then
    cat /tmp/cap-nhat-fetch.err >&2 || true
    fail_fetch
  fi
  g read-tree "origin/$BRANCH"               # chỉ nạp index; chưa đụng file nào
  g update-ref "refs/heads/$BRANCH" "origin/$BRANCH"
  CHANGED="$(g status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
  echo "   File đang trên máy chủ KHÁC main: $CHANGED  (M = sửa · D = thiếu so với main). Danh sách (tối đa 40):"
  g status --porcelain --untracked-files=no | head -40 | sed 's/^/     /'
  if [ "$DRY" = "1" ]; then
    echo "   [dry-run] không ghi đè, .git vừa tạo sẽ được gỡ."
    exit 0
  fi
  if [ "$ASSUME_YES" != "1" ]; then
    [ -t 0 ] || die "không có bàn phím để xác nhận. Thêm --yes sau khi đã đọc danh sách trên."
    printf '   Ghi đè các file trên bằng bản main (bản cũ đã nén ở %s)? [y/N] ' "$SRC_TAR"
    read -r ans; case "$ans" in y|Y|yes) ;; *) die "không xác nhận, giữ nguyên code (đã gỡ .git vừa tạo)." ;; esac
  fi
  g reset -q --hard "origin/$BRANCH"
  trap - EXIT   # đã nối xong, giữ .git
  echo "   Đã chuyển sang git: $(g rev-parse --short HEAD)"
  BEFORE="$(g rev-parse HEAD)"; echo "$BEFORE" > .git/cap-nhat-truoc
  AFTER="$BEFORE"; FIRST=1
else
  FIRST=0
  # sửa tay trên máy chủ ⇒ git pull có thể đè hoặc bị chặn: dừng, cho xem trước khi quyết
  DIRTY="$(g status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
  [ "$DIRTY" = "0" ] || { g status --porcelain --untracked-files=no | head -20 >&2; die "$DIRTY file trên máy chủ đang sửa dở (danh sách trên). Xử lý (git -C $DIR stash hoặc checkout) rồi chạy lại."; }
  g fetch -q origin "$BRANCH" 2>/tmp/cap-nhat-fetch.err || { cat /tmp/cap-nhat-fetch.err >&2 || true; fail_fetch; }
  BEFORE="$(g rev-parse HEAD)"; AFTER="$(g rev-parse "origin/$BRANCH")"
  echo "   $(g rev-parse --short HEAD) → $(g rev-parse --short "origin/$BRANCH")"
  if [ "$BEFORE" = "$AFTER" ]; then
    echo "   Code đã là bản mới nhất."
    [ "$FORCE" = "1" ] || [ "$DRY" = "1" ] || { echo "   (thêm --force nếu vẫn muốn dựng lại image)"; exit 0; }
  else
    echo "   Các commit sắp lấy (tối đa 30):"
    g log --oneline "$BEFORE..$AFTER" | head -30 | sed 's/^/     /'
    MIG="$(g diff --name-only "$BEFORE" "$AFTER" -- 'src/db/migrations' | head -10)"
    [ -z "$MIG" ] || { echo "   CÓ MIGRATION CSDL mới (chạy khi container khởi động):"; echo "$MIG" | sed 's/^/     /'; }
    if [ "$DRY" = "0" ]; then
      echo "$BEFORE" > .git/cap-nhat-truoc
      g merge -q --ff-only "origin/$BRANCH" || die "không fast-forward được (nhánh máy chủ lệch origin). Xem: git -C $DIR log --oneline origin/$BRANCH..HEAD"
      echo "   Đã lấy code: $(g rev-parse --short HEAD)"
    fi
  fi
fi

[ "$GIT_ONLY" = "1" ] && { echo; echo "Xong phần lấy code (--chi-lay-ma)."; exit 0; }

# ---------------------------------------------------------------------------------------------------------------
step "2. Sao lưu cơ sở dữ liệu"
if [ "$SKIP_BACKUP" = "1" ] || [ "$DRY" = "1" ]; then
  echo "   (bỏ qua: $([ "$DRY" = 1 ] && echo dry-run || echo "mặc định — MySQL ở máy khác; thêm --backup nếu muốn"))"
else
  [ -f env/.env ] || die "không có env/.env."
  envget() { grep -E "^$1=" env/.env | tail -1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//"; }
  if [ -z "$(envget MYSQL_DATABASE)" ]; then
    echo "   env/.env không có MYSQL_* (Cell dùng SQLite?). Sao lưu thư mục data/ thay thế."
    mkdir -p "$BACKUP_DIR"; cp -a data "$BACKUP_DIR/data-$(date +%F-%H%M)" 2>/dev/null && echo "   Đã chép data/ vào $BACKUP_DIR" || echo "   (không có data/ để chép)"
  else
    command -v mysqldump >/dev/null || die "không có mysqldump (cài mysql-client / mariadb-client) hoặc chạy với --skip-backup sau khi tự sao lưu."
    mkdir -p "$BACKUP_DIR/mysql"; chmod 700 "$BACKUP_DIR" "$BACKUP_DIR/mysql" 2>/dev/null || true
    MYSQL_HOST="${BACKUP_MYSQL_HOST:-$(envget MYSQL_HOST)}" MYSQL_PORT="$(envget MYSQL_PORT)" MYSQL_USER="$(envget MYSQL_USER)" \
    MYSQL_PASSWORD="$(envget MYSQL_PASSWORD)" MYSQL_DATABASE="$(envget MYSQL_DATABASE)" BACKUP_DIR="$BACKUP_DIR/mysql" \
      bash scripts/backup/backup-zalohub.sh || die "sao lưu CSDL thất bại, CHƯA dựng gì. Nếu MYSQL_HOST trong env/.env là tên chỉ có trong Docker, đặt BACKUP_MYSQL_HOST=127.0.0.1 (hoặc --skip-backup khi đã tự sao lưu)."
  fi
fi

# ---------------------------------------------------------------------------------------------------------------
step "3. Dựng image mới + thay container (swap-cell-image.sh: build, bằng chứng trong image, dừng cũ, lên mới, kiểm sức khoẻ)"
[ -f scripts/swap-cell-image.sh ] || die "không có scripts/swap-cell-image.sh."
# Mã đến từ commit git, không phải tarball nên không có deploy-manifest.json để đối chiếu: git đã là bằng chứng.
export SKIP_MANIFEST=1
# Bằng chứng "mã đợt này nằm TRONG image": cờ gửi hàng loạt theo số (PHASE-0.146). Nguồn không có thì dùng mặc định của swap.
# Tự chọn: đặt PROOF_FILE + PROOF_SYMBOL tay thì dùng; không thì lấy mốc mới nhất có trong nguồn vừa kéo (mốc sau cùng thắng).
if [ -z "${PROOF_FILE:-}" ]; then
  if grep -q "export async function switchMode" src/llm-gateway/llm-profiles.ts 2>/dev/null; then
    export PROOF_FILE="dist/src/llm-gateway/llm-profiles.js" PROOF_SYMBOL="switchMode"
  elif grep -q GROUP_BROADCAST_KEY src/config/agent-config.ts 2>/dev/null; then
    export PROOF_FILE="dist/src/config/agent-config.js" PROOF_SYMBOL="GROUP_BROADCAST"
  fi
fi
echo "   Bằng chứng trong image: ${PROOF_SYMBOL-keepExtras (mặc định swap)} @ ${PROOF_FILE:-mặc định swap}"
if [ "$DRY" = "1" ]; then
  bash scripts/swap-cell-image.sh --dry-run
  echo; echo "[dry-run] chưa đổi gì."
  exit 0
fi
bash scripts/swap-cell-image.sh

# ---------------------------------------------------------------------------------------------------------------
step "4. Kết quả"
echo "   Code: $(g rev-parse --short HEAD) — $(g log -1 --format=%s | cut -c1-90)"
H="$(curl -sS --max-time 5 http://127.0.0.1:3900/api/health 2>/dev/null || true)"
echo "   /api/health: ${H:-<không trả lời>}"
echo "   Cần quay lại bản trước: bash $DIR/scripts/cap-nhat.sh --rollback"
