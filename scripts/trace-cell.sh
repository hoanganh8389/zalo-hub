#!/usr/bin/env bash
# [2026-10-20 10:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B — thêm skill_dropped (B1), dòng Kiểm skill / Đọc ngữ cảnh từ sổ (B3), ký hiệu B trong image.
# [2026-10-20 Johnny Chu - Chu Hoàng Anh] PHASE-0.125 — trace một lượt / một việc nền của cell bằng MỘT lệnh: in rõ IMAGE + BẢNG DB + LOG.
# Luật trace (chủ 2026-10-20): mỗi lần đọc cell phải thấy CẢ log lẫn bảng DB, không đoán từ một phía.
#
#   bash /home/vibeyeuc/zalo-hub/scripts/trace-cell.sh                 # việc nền mới nhất, log 60 phút
#   bash /home/vibeyeuc/zalo-hub/scripts/trace-cell.sh job_xxx 120     # một job, log 120 phút
#   bash /home/vibeyeuc/zalo-hub/scripts/trace-cell.sh turn 13195      # một lượt chat (turnId), log 180 phút
#   bash /home/vibeyeuc/zalo-hub/scripts/trace-cell.sh sql "SELECT …"  # một câu SQL bất kỳ (chỉ đọc) qua kết nối của container
#   bash /home/vibeyeuc/zalo-hub/scripts/trace-cell.sh inbox 100006 120 # hộp thư việc nền + mạch hội thoại của một số (PHASE-0.130 W6-8): việc treo, ghi chú bỏ quên, cổng / hộp thư / câu hỏi mở từng lượt
#
# DB: chạy BÊN TRONG container (đọc /config/.env đúng như app; STORE_DRIVER=mysql ⇒ mysql2, khác ⇒ node:sqlite /data) — không dùng client
# `mysql` ngoài VPS (ca 2026-10-20: Access denied dù cell vẫn chạy). Chỉ đọc: câu SQL không bắt đầu bằng SELECT/SHOW/DESCRIBE bị từ chối.
set -u
cd /home/vibeyeuc/zalo-hub || { echo "khong co /home/vibeyeuc/zalo-hub"; exit 1; }
C=zalo-hub
QJS=/tmp/bizcity-qc.js

cat > "$QJS" <<'JS'
const fs = require('fs');
const sql = String(process.env.SQL || '').trim();
if (!/^(select|show|describe|desc|explain|with)\b/i.test(sql)) { console.error('LOI: chi cho phep cau doc (SELECT/SHOW/DESCRIBE)'); process.exit(2); }
const env = {};
for (const l of fs.readFileSync('/config/.env', 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l); if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ''); }
// [2026-10-24 09:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-8 — mysql2 trả cột JSON thành object ⇒ console.table in "[Object]"; nay in JSON thành chuỗi (cắt 160 ký tự như chuỗi thường)
const cell = (v) => { const s = v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) ? JSON.stringify(v) : v; return typeof s === 'string' && s.length > 160 ? s.slice(0, 160) + '…' : s; };
const show = (rows) => { const list = Array.isArray(rows) ? rows : [rows]; if (list.length === 0) console.log('(0 dong)'); else console.table(list.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cell(v)])))); };
(async () => {
  if ((env.STORE_DRIVER || 'sqlite') === 'mysql') {
    const mysql = require('mysql2/promise');
    const ssl = ['require', 'verify'].includes(env.MYSQL_SSL) ? { rejectUnauthorized: env.MYSQL_SSL === 'verify' } : undefined;
    const c = await mysql.createConnection({ host: env.MYSQL_HOST || '127.0.0.1', port: +(env.MYSQL_PORT || 3306), socketPath: env.MYSQL_SOCKET || undefined, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database: env.MYSQL_DATABASE, ssl });
    const [r] = await c.query(sql); show(r); await c.end();
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync((env.DATA_DIR || '/data') + '/zalo-agent.db', { readOnly: true });
    show(db.prepare(sql).all());
  }
})().catch((e) => { console.error('LOI:', e.message); process.exit(1); });
JS

qc() { echo "SQL> $1"; docker exec -i -w /app -e SQL="$1" "$C" node - < "$QJS"; echo; }
hr() { printf '\n==================== %s ====================\n' "$1"; }
logs() { docker logs --since "${1}m" "$C" 2>&1 | grep -E "$2" | grep -v ZaloApiError | cut -c1-1100 | tail -n "${3:-60}"; }

MODE="${1:-latest}"

# ---- 0. CELL CO DANG CHAY KHONG (truoc moi truy van DB) ----
# [2026-10-21 08:35 AM Johnny Chu - Chu Hoàng Anh] ca 08:12: container "Restarting (1)" có State.Running=true trong lúc khởi động lại ⇒ script đi tiếp và mọi SQL báo "is restarting". Nay đang restart = coi như KHÔNG chạy.
RUN=$(docker inspect -f '{{if .State.Restarting}}restarting{{else}}{{.State.Running}}{{end}}' "$C" 2>/dev/null || echo missing)
hr "0. TRANG THAI CONTAINER ($(date '+%Y-%m-%d %H:%M:%S %Z'))"
docker ps -a --filter "name=^${C}$" --format 'container {{.Names}} | image {{.Image}} | {{.Status}} | tao {{.CreatedAt}}'
docker inspect -f 'state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} started={{.State.StartedAt}} finished={{.State.FinishedAt}} policy={{.HostConfig.RestartPolicy.Name}}' "$C" 2>/dev/null
docker images zalo-hub --format 'image {{.Repository}}:{{.Tag}} {{.ID}} {{.CreatedSince}}'
if [ "$RUN" != "true" ]; then
  echo
  echo "!!! CELL KHONG CHAY (state=$RUN). Khong truy van duoc DB qua container."
  echo "--- dong log KHONG phai info (level>=40 + stderr thuan) trong 300 dong cuoi = ly do thoat ---"
  docker logs --tail 300 "$C" 2>&1 | grep -v '"level":30' | grep -v ZaloApiError | cut -c1-600 | tail -40
  echo "--- 15 dong log cuoi (moi loai) ---"
  docker logs --tail 15 "$C" 2>&1 | cut -c1-400
  echo "--- tien trinh swap / build dang chay? ---"
  ps -eo pid,etime,cmd | grep -E 'swap-cell-image|docker (compose )?(build|up|stop)|buildkit' | grep -v grep || echo "(khong co)"
  echo
  echo "CACH LEN LAI (mot dong): cd /home/vibeyeuc/zalo-hub && bash scripts/swap-cell-image.sh --no-build"
  echo "(khong co lenh swap/build nao dang chay thi moi chay; image :local da build san, script tu go container chet + up + kiem suc khoe)"
  [ "$MODE" = "sql" ] && echo "(bo qua SQL vi cell tat)"
  exit 3
fi
if [ "$MODE" = "sql" ]; then qc "${2:?can cau SQL}"; exit 0; fi

# [2026-10-24 09:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-8 — HOP THU VIEC + MACH HOI THOAI cua mot so (ca 2026-10-23 22:31, so 100006: viec treo nuot cau tra loi lam ghi chu).
#   bash scripts/trace-cell.sh inbox 100006 [phut=120]
# In: viec nen MO cua so do (phut khong dong, lease, ghi chu chua ap), cac luot gan day (decision · cong viec nen open/why · hop thu road · open_ask). Chi doc DB: log cua container cu mat sau khi doi image.
if [ "$MODE" = "inbox" ]; then
  ACC="${2:?can account_id, vd 100006}"
  case "$ACC" in *[!0-9]*) echo "account_id chi gom so"; exit 2;; esac
  MIN="${3:-120}"
  case "$MIN" in *[!0-9]*) MIN=120;; esac
  hr "INBOX 1. VIEC NEN MO CUA SO $ACC (phut khong dong · ghi chu chua ap)"
  qc "SELECT job_id, status, failure_code, TIMESTAMPDIFF(MINUTE, STR_TO_DATE(LEFT(updated_at,19), '%Y-%m-%dT%H:%i:%s'), UTC_TIMESTAMP()) AS idle_min, lease_until, LEFT(JSON_UNQUOTE(JSON_EXTRACT(contract_json,'$.inputs.plan.goal')),60) AS goal, JSON_LENGTH(JSON_EXTRACT(contract_json,'$.inputs.notes')) AS notes, JSON_EXTRACT(contract_json,'$.inputs.notes[*].step') AS note_steps FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND JSON_UNQUOTE(JSON_EXTRACT(contract_json,'$.origin.account_id')) = '$ACC' AND status IN ('queued','running','waiting_approval','retryable_failed','blocked_permission') ORDER BY created_at DESC LIMIT 10"
  hr "INBOX 2. GHI CHU BI BO QUEN (moi so): viec KHONG con chay ma con ghi chu chua ap"
  qc "SELECT job_id, status, JSON_UNQUOTE(JSON_EXTRACT(contract_json,'$.origin.account_id')) AS account, updated_at, JSON_EXTRACT(contract_json,'$.inputs.notes[*].step') AS note_steps FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND status NOT IN ('running','queued') AND JSON_LENGTH(JSON_EXTRACT(contract_json,'$.inputs.notes')) > 0 AND JSON_CONTAINS(JSON_EXTRACT(contract_json,'$.inputs.notes[*].step'), 'null') ORDER BY updated_at DESC LIMIT 10"
  hr "INBOX 3. LUOT GAN DAY CUA SO $ACC ($MIN phut): decision · cong viec nen · hop thu · cau hoi mo"
  qc "SELECT id, thread_id, created_at, steps, JSON_UNQUOTE(JSON_EXTRACT(meta,'$.request.decision')) AS decision, JSON_UNQUOTE(JSON_EXTRACT(meta,'$.request.intent.source')) AS intent_src, JSON_EXTRACT(meta,'$.door.open') AS door_open, JSON_EXTRACT(meta,'$.door.why') AS door_why, JSON_UNQUOTE(JSON_EXTRACT(meta,'$.door.kind')) AS kind, JSON_UNQUOTE(JSON_EXTRACT(meta,'$.inbox.road')) AS inbox, JSON_EXTRACT(meta,'$.inbox.live') AS job_live, JSON_UNQUOTE(JSON_EXTRACT(meta,'$.inbox.why')) AS job_why, JSON_EXTRACT(meta,'$.open_ask.q_chars') AS asked FROM agent_turns WHERE account_id = '$ACC' AND created_at >= DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL $MIN MINUTE, '%Y-%m-%dT%H:%i:%s') ORDER BY id DESC LIMIT 20"
  hr "INBOX 4. LOG (container hien tai): hop thu · cong · cau hoi mo"
  logs "$MIN" '"event":"(quest_inbox|open_ask|quest|slots)"|Cổng việc nền|không thành ghi chú|đóng \(làm được một phần\)' 30
  exit 0
fi

hr "1. IMAGE + DB DANG CHAY"
docker ps --filter "name=^${C}$" --format 'container {{.Names}} | image {{.Image}} | {{.Status}}'
docker inspect "$C" --format 'image id {{.Image}}' 2>/dev/null | cut -c1-30
echo "STORE_DRIVER=$(grep -E '^STORE_DRIVER=' env/.env | cut -d= -f2-)  QUEST=$(grep -E '^QUEST=' env/.env | cut -d= -f2- || true)"
docker exec "$C" sh -c 'for s in startQuest QUEST_JOURNAL_WAIT_MS QUEST_STEP_INTRO REVIEW_READ_CHARS intentTuMa SKILL_CONFIRM_MARKER skillGuideLines; do printf "%s=%s " "$s" "$(grep -rl "$s" dist/src 2>/dev/null | wc -l)"; done; echo'
qc "SELECT name, applied_at FROM schema_migrations ORDER BY name DESC LIMIT 3"
qc "SELECT id, account_id, source, steps, input_tokens, output_tokens, model, JSON_EXTRACT(meta, '$.skill_pinned.name') AS skill, JSON_EXTRACT(meta, '$.skill_pinned.strength') AS skill_strength, JSON_EXTRACT(meta, '$.skill_dropped.name') AS skill_dropped, JSON_EXTRACT(meta, '$.skill_dropped.reason') AS dropped_why, JSON_EXTRACT(meta, '$.reply_kind') AS reply_kind, created_at FROM agent_turns ORDER BY id DESC LIMIT 8"

hr "1b. 8 LUOT CHAT GAN NHAT: Y DINH + CONG VIEC NEN (khong can co job)"
docker logs --since 240m "$C" 2>&1 | grep -E '"event":"(intent|quest|tool_router)"|quest.(plan|plan_error|plan_refused|review)|Bắt đầu việc nền|Kiểm skill khớp theo từ|Đọc ngữ cảnh từ sổ|intent.(raw|llm_error|breaker_open)' | cut -c1-700 | tail -24

if [ "$MODE" = "turn" ]; then
  T="${2:?can turnId}"; MIN="${3:-180}"
  hr "2. LOG CUA LUOT $T (${MIN} phut)"
  docker logs --since "${MIN}m" "$C" 2>&1 | grep "\"turnId\":$T[,}]" | grep -E 'event|intent|quest|Cổng|tool_router|Bộ chọn|Tool đã chạy|"level":(40|50)' | cut -c1-1100 | tail -60
  hr "3. VIEC NEN SINH RA TU LUOT NAY"
  qc "SELECT job_id, status, failure_code, event_seq, created_at, updated_at FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND contract_json LIKE '%-t$T\"%' ORDER BY created_at DESC LIMIT 3"
  exit 0
fi

J="$MODE"; MIN="${2:-60}"
if [ "$J" = "latest" ]; then
  J=$(docker exec -i -w /app -e SQL="SELECT job_id FROM assistant_jobs WHERE skill_id LIKE 'plan:%' ORDER BY created_at DESC LIMIT 1" "$C" node - < "$QJS" 2>/dev/null | grep -oE 'job_[0-9A-Za-z]{10,40}' | head -1)
  [ -n "$J" ] || { echo "chua co viec nen nao (skill_id plan:%)"; J="job_none"; }
fi

hr "2. BANG DB CUA VIEC $J"
qc "SELECT job_id, status, failure_code, event_seq, created_at, updated_at, finished_at FROM assistant_jobs WHERE skill_id LIKE 'plan:%' ORDER BY created_at DESC LIMIT 5"
qc "SELECT position, step_id, executor_id, status, attempts, error_code, LEFT(evidence_json, 220) AS evidence FROM assistant_job_steps WHERE job_id = '$J' ORDER BY position"
qc "SELECT step_id, LEFT(output_json, 400) AS checkpoint FROM assistant_job_steps WHERE job_id = '$J' AND output_json IS NOT NULL ORDER BY position"
qc "SELECT step_id, attempt_no, status, provider_request_ref, result_ref, error_code, started_at, finished_at FROM assistant_job_attempts WHERE job_id = '$J' ORDER BY started_at"
qc "SELECT status, COUNT(*) AS n, MIN(created_at) AS oldest FROM outbox GROUP BY status"
qc "SELECT id, event, status, attempts, created_at FROM outbox WHERE event IN ('job_event', 'twin_agent_turn_complete') ORDER BY id DESC LIMIT 8"

hr "3. LOG VIEC NEN (${MIN} phut)"
logs "$MIN" "$J|Cổng việc nền|quest\\.|việc nền|Lượt bước|Tìm dòng journal|Chờ dòng journal|Đọc ngữ cảnh từ sổ|Kiểm skill|intent\\.(raw|llm_error|breaker_open)|\"level\":50" 80

hr "4. LOI NGHIEM TRONG (${MIN} phut)"
logs "$MIN" '"level":50' 15
echo
echo "Gui lai toan bo man hinh nay (tu dong '==== 1.' den het)."
