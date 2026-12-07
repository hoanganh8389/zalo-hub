#!/usr/bin/env bash
# swap-cell-image.sh - MOT LENH: build image moi + bang chung + thay container zalo-hub.
#
# Mac dinh = BUILD + THAY (sau khi da upload ma nguon len /www/wwwroot/zalo-hub). Khi image :local DA build roi (vi du sau
# reboot: Docker tu bat lai container CU chay image CU, image moi van con) thi dung --no-build. Khuon da chung minh
# (docker-services-vps-runbook, muc 3): doi Docker -> kiem .env -> moc lui + build -> bang chung trong image -> dung + cho ->
# go (busy => umount ban sao virtfs) -> up --no-build -> kiem suc khoe -> doi chieu image dang chay voi zalo-hub:local.
# Build that bai hoac bang chung khong dat => DUNG truoc khi dung container cu.
#
# Cach dung (chay bang root, tu bat ky thu muc nao):
#   bash /www/wwwroot/zalo-hub/scripts/swap-cell-image.sh              # build + thay (mac dinh)
#   bash /www/wwwroot/zalo-hub/scripts/swap-cell-image.sh --no-build   # chi thay (image :local da build, vd sau reboot)
#   bash /www/wwwroot/zalo-hub/scripts/swap-cell-image.sh --dry-run    # chi kiem, khong build, khong dung gi
#   bash /www/wwwroot/zalo-hub/scripts/swap-cell-image.sh --rollback   # dua zalo-hub:prev thanh :local roi thay
# Bien moi truong (tuy chon):
#   ZALO_HUB_DIR       thu muc cell                       (mac dinh /www/wwwroot/zalo-hub)
#   ZALO_HUB_USER      user cPanel co virtfs              (mac dinh vibeyeuc; chi dung tren may cPanel cu)
#   PROOF_FILE         file trong image de lam bang chung (mac dinh dist/src/agent/tools/schedule-task-tool-schema.js)
#   PROOF_SYMBOL       ten ham/chuoi moi cua dot nay      (mac dinh keepExtras; dat rong de bo qua buoc nay)
#   SKIP_MANIFEST=1    bo qua kiem manifest
#   ALLOW_MANIFEST_MISMATCH=1  van build du nguon lech manifest (mac dinh: DUNG khi MISMATCH>0 hoac MISSING>0)
#
# Luat khong bao gio pha: khong --force-recreate, khong down -v, khong prune, khong chown -R, khong in .env, khong umount -l,
# chi go container co CA HAI nhan compose project + service (khong cham zca-bridge).
# [2026-10-13 Johnny Chu - Chu Hoang Anh] PHASE-0.97 - tien ich sau lan deploy S97-W5.

set -uo pipefail

DIR="${ZALO_HUB_DIR:-/www/wwwroot/zalo-hub}"
USER_NAME="${ZALO_HUB_USER:-vibeyeuc}"
PROJECT="zalo-hub"
SERVICE="zalo-hub"
IMAGE="zalo-hub:local"
PREV="zalo-hub:prev"
PROOF_FILE="${PROOF_FILE:-dist/src/agent/tools/schedule-task-tool-schema.js}"
PROOF_SYMBOL="${PROOF_SYMBOL-keepExtras}"
HEALTH_URL="http://127.0.0.1:3900/api/health"

MODE="swap"
BUILD=1
BUILD_WHY=""
case "${1:-}" in
  "") ;;
  --no-build) BUILD=0; BUILD_WHY="--no-build: dung image :local da co" ;;  --dry-run) MODE="dry"; BUILD=0; BUILD_WHY="--dry-run" ;;
  --rollback) MODE="rollback"; BUILD=0; BUILD_WHY="--rollback" ;;
  -h|--help) sed -n 2,32p "$0"; exit 0 ;;
  *) echo "Tham so khong hop le: $1 (dung --no-build | --dry-run | --rollback | khong tham so)"; exit 2 ;;
esac

TOTAL=9
step() { echo; echo "[$1/$TOTAL] $2"; }
die()  { echo "DUNG: $*"; exit 1; }

# Id container zalo-hub theo CA HAI nhan (rong neu khong co)
cell_cid() {
  docker ps -aq --filter "label=com.docker.compose.project=${PROJECT}" --filter "label=com.docker.compose.service=${SERVICE}" | head -n1
}
# [2026-10-20 11:10 PM Johnny Chu - Chu Hoang Anh] PHASE-0.125 — MOI container co CA HAI nhan (ca 2026-10-20: container chet con sot lam "up" that bai)
cell_cids() {
  docker ps -aq --filter "label=com.docker.compose.project=${PROJECT}" --filter "label=com.docker.compose.service=${SERVICE}"
}
# go MOT container; overlay2 busy => umount DUNG ban sao virtfs cua no (khong -l), roi go lai
# [2026-12-08 12:40 AM Johnny Chu - Chu Hoàng Anh] OPS-VPS-AAPANEL — VPS aaPanel (tu 2026-12-04) khong co virtfs: nhanh umount duoi day chi con cho may cPanel cu; tren aaPanel docker rm thuong la du
remove_cell_container() {
  local C="$1"
  if docker rm -f "$C" >/dev/null 2>&1; then echo "Da go ${C:0:12}."; return 0; fi
  echo "docker rm ${C:0:12} bao loi (nghi overlay2 busy). Xu ly ban sao virtfs..."
  local MERGED OV M INFO LEFT
  MERGED="$(docker inspect -f '{{.GraphDriver.Data.MergedDir}}' "$C" 2>/dev/null || true)"
  OV="$(echo "$MERGED" | cut -d/ -f6)"
  [ -n "$OV" ] || die "khong doc duoc ma overlay2 cua ${C:0:12}. Khong tu xu ly them."
  M="/home/virtfs/${USER_NAME}/var/lib/docker/overlay2/${OV}/merged"
  INFO="$(findmnt -rn -o TARGET,FSTYPE,OPTIONS "$M" 2>/dev/null | cut -c1-160 || true)"
  echo "findmnt: ${INFO:-<khong phai mountpoint>}"
  [ -n "$INFO" ] || die "$M khong phai mountpoint - nguyen nhan khac, dung lai de nguoi kiem tra."
  echo "$INFO" | grep -q "overlay" || die "mount khong phai overlay - khong umount."
  umount "$M" || die "umount that bai."
  LEFT="$(findmnt -rn | grep -c "$OV" || true)"
  echo "con mount: $LEFT (phai 0)"
  [ "$LEFT" = "0" ] || die "van con mount cua container ${C:0:12}."
  docker rm -f "$C" >/dev/null 2>&1 || die "docker rm ${C:0:12} van that bai sau umount."
  echo "Da go ${C:0:12} sau umount."
}

[ "$(id -u)" -eq 0 ] || die "can chay bang root (docker.sock)."
[ -d "$DIR" ] || die "khong thay thu muc $DIR"
cd "$DIR" || die "khong cd duoc vao $DIR"
echo "Thu muc: $(pwd) | che do: $MODE"

# ---------------------------------------------------------------------------------------------------------------
step 1 "Doi Docker san sang (toi da 180 giay)"
for i in $(seq 1 36); do
  if docker info >/dev/null 2>&1; then echo "Docker san sang."; break; fi
  [ "$i" -eq 36 ] && die "Docker chua len sau 180 giay."
  sleep 5
done

# ---------------------------------------------------------------------------------------------------------------
step 2 "Kiem env/.env (khong in noi dung)"
if [ -f env/.env ]; then
  OWN="$(stat -c '%u:%g %a' env/.env)"
  echo "env/.env: $OWN (can 1000:1000 600)"
  [ "$OWN" = "1000:1000 600" ] || die "quyen env/.env sai. Sua: chown 1000:1000 env env/.env && chmod 700 env && chmod 600 env/.env (KHONG chown -R)."
else
  die "khong co env/.env"
fi

# ---------------------------------------------------------------------------------------------------------------
step 3 "Build image moi (container cu van phuc vu trong luc build)"
if [ "$BUILD" = "1" ]; then
  # Kiem manifest: nguon tren VPS PHAI khop manifest di kem (MISMATCH=0 MISSING=0), neu khong la nguon lech/upload do (da xay ra
  # 2026-10-13: events.ts moi nhung thieu ledger-close.ts => TS2307). EXTRA chi canh bao. Bo qua: SKIP_MANIFEST=1;
  # chap nhan lech co y: ALLOW_MANIFEST_MISMATCH=1.
  if [ "${SKIP_MANIFEST:-0}" != "1" ] && command -v corepack >/dev/null 2>&1; then
    MOUT="$(corepack pnpm exec tsx scripts/deploy-sync-manifest.ts --check 2>&1 || true)"
    echo "$MOUT" | grep -E '^(MISMATCH|MISSING|EXTRA)' | head -15
    MLINE="$(echo "$MOUT" | grep 'TONG:' | tail -1)"
    echo "manifest: ${MLINE:-<khong doc duoc ket qua>}"
    MM="$(echo "$MLINE" | sed -n 's/.*MISMATCH=\([0-9]*\).*/\1/p')"
    MS="$(echo "$MLINE" | sed -n 's/.*MISSING=\([0-9]*\).*/\1/p')"
    if [ "${MM:-0}" != "0" ] || [ "${MS:-0}" != "0" ]; then
      if [ "${ALLOW_MANIFEST_MISMATCH:-0}" = "1" ]; then
        echo "CANH BAO: nguon lech manifest nhung ALLOW_MANIFEST_MISMATCH=1 nen van build."
      else
        die "nguon tren VPS LECH manifest (MISMATCH=${MM:-?} MISSING=${MS:-?}). Upload lai TRON goi tarball + deploy-manifest.json roi chay lai (hoac ALLOW_MANIFEST_MISMATCH=1 neu chu y)."
      fi
    fi
  fi
  # Moc lui = image CONTAINER DANG CHAY (khong phai :local): neu build/thay hong giua chung roi chay lai, :prev van la ban dang phuc vu that.
  RUNNING_CID="$(cell_cid)"
  if [ -n "$RUNNING_CID" ]; then
    RUNNING_IMG="$(docker inspect -f '{{.Image}}' "$RUNNING_CID" 2>/dev/null || true)"
    if [ -n "$RUNNING_IMG" ]; then
      docker tag "$RUNNING_IMG" "$PREV" || die "khong dat duoc moc lui $PREV."
      echo "Moc lui: $PREV = ${RUNNING_IMG:0:19} (image container dang chay)"
    fi
  fi
  docker compose config -q || die "docker compose config loi."
  if ! docker compose build "$SERVICE"; then
    die "build THAT BAI - container cu van chay nguyen, chua thay gi."
  fi
  echo "BUILD_OK"
else
  echo "Bo qua build ($BUILD_WHY)."
fi

# ---------------------------------------------------------------------------------------------------------------
step 4 "Chon image"
if [ "$MODE" = "rollback" ]; then
  docker image inspect "$PREV" >/dev/null 2>&1 || die "khong co $PREV de lui."
  [ "$MODE" = "rollback" ] && PROOF_SYMBOL=""   # image cu khong co symbol moi
  echo "ROLLBACK: $PREV -> $IMAGE"
  docker tag "$PREV" "$IMAGE" || die "docker tag that bai."
fi
docker image inspect "$IMAGE" >/dev/null 2>&1 || die "khong co image $IMAGE (can build truoc)."
NEW_ID="$(docker image inspect -f '{{.Id}}' "$IMAGE")"
PREV_ID="$(docker image inspect -f '{{.Id}}' "$PREV" 2>/dev/null || echo '-')"
echo "$IMAGE = ${NEW_ID:0:19}"
echo "$PREV = ${PREV_ID:0:19}"
if [ "$MODE" = "swap" ] || [ "$MODE" = "dry" ]; then
  [ "$NEW_ID" = "$PREV_ID" ] && echo "LUU Y: $IMAGE va $PREV la CUNG mot image (chua co ban moi hon ban lui?)."
fi

# ---------------------------------------------------------------------------------------------------------------
step 5 "Bang chung ma moi nam TRONG image (khong dua vao CACHED)"
if [ -n "$PROOF_SYMBOL" ]; then
  OUT="$(docker run --rm --entrypoint sh "$IMAGE" -c "if [ -f '$PROOF_FILE' ]; then grep -c '$PROOF_SYMBOL' '$PROOF_FILE' || true; else echo THIEU; fi" 2>&1)"
  echo "grep '$PROOF_SYMBOL' trong $PROOF_FILE => $OUT"
  case "$OUT" in
    THIEU*|0|"") die "bang chung KHONG dat - image khong chua ma moi. Chua thay container." ;;
  esac
  echo "$OUT" | grep -Eq '^[0-9]+$' || die "ket qua bang chung la la: $OUT"
else
  echo "Bo qua (PROOF_SYMBOL rong)."
fi

if [ "$MODE" = "dry" ]; then
  echo
  echo "DRY-RUN xong: moi kiem tra truoc khi thay deu dat. Container hien tai: $(cell_cid | cut -c1-12 || true)"
  exit 0
fi

# ---------------------------------------------------------------------------------------------------------------
step 6 "Dung container cu va cho no thoat han"
CID="$(cell_cid)"
if [ -n "$CID" ]; then
  echo "Container cu: ${CID:0:12} (image $(docker inspect -f '{{.Image}}' "$CID" | cut -c1-19))"
  docker compose stop "$SERVICE" || die "docker compose stop that bai."
  docker wait "$CID" >/dev/null 2>&1 || true
else
  echo "Khong co container zalo-hub (se tao moi o buoc 7)."
fi

# ---------------------------------------------------------------------------------------------------------------
step 7 "Go MOI container cu cua cell (neu overlay2 busy: umount DUNG ban sao virtfs cua container da chet, khong -l)"
ALL="$(cell_cids)"
if [ -n "$ALL" ]; then
  echo "Container se go: $(echo "$ALL" | cut -c1-12 | tr '\n' ' ')"
  for C in $ALL; do
    docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null | grep -q true && { docker stop "$C" >/dev/null 2>&1 || true; docker wait "$C" >/dev/null 2>&1 || true; }
    remove_cell_container "$C"
  done
  [ -z "$(cell_cids)" ] || die "van con container cua cell sau khi go."
else
  echo "Khong co container nao de go."
fi

# ---------------------------------------------------------------------------------------------------------------
step 8 "Len container moi tu $IMAGE (--no-build) va cho 15 giay"
docker compose up -d --no-build "$SERVICE" || die "docker compose up that bai."
sleep 15
docker compose ps -a
echo "--- log 1 phut (loc) ---"
docker compose logs --since=1m --tail=60 "$SERVICE" 2>&1 | grep -iE "error|migration|ready|san sang|sẵn sàng" | grep -v ZaloApiError | tail -15 | cut -c1-300 || true

# ---------------------------------------------------------------------------------------------------------------
step 9 "Kiem suc khoe (toi da 60 giay) va doi chieu image dang chay"
OK=0
for i in $(seq 1 12); do
  H="$(curl -sS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)"
  if echo "$H" | grep -q '"ok":true'; then OK=1; break; fi
  sleep 5
done
echo "cell /api/health: ${H:-<khong tra loi>}"
[ "$OK" = "1" ] || { echo "Cell CHUA khoe. Xem log: docker compose logs --since=5m $SERVICE | tail -50"; echo "Lui: bash $0 --rollback"; exit 1; }

RUN_CID="$(cell_cid)"
RUN_ID="$(docker inspect -f '{{.Image}}' "$RUN_CID" 2>/dev/null || true)"
if [ "$RUN_ID" = "$NEW_ID" ]; then
  echo "IMAGE DANG CHAY = $IMAGE (${NEW_ID:0:19})  -> OK"
else
  echo "CANH BAO: container dang chay image ${RUN_ID:0:19} KHAC $IMAGE (${NEW_ID:0:19})."
  exit 1
fi

echo
echo "SWAP_OK. Nhan thu mot tin vao so Zalo va doi ~10 giay (cell lay lai tools/list)."
echo "Lui neu can: bash $0 --rollback"
