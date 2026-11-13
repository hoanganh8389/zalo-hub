#!/usr/bin/env bash
# [2026-10-25 07:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — BẰNG CHỨNG cho lỗi "Model không trả lời khi đọc tài liệu" (summary_empty): MỘT lệnh, CHỈ ĐỌC, không đoán.
#
#   bash /home/vibeyeuc/zalo-hub/scripts/entry-meta-evidence.sh          # 180 phút gần nhất
#   bash /home/vibeyeuc/zalo-hub/scripts/entry-meta-evidence.sh 600
#
# Trả lời ba câu bằng DỮ LIỆU CÓ SẴN (không cần bản cell mới):
#   A. Log "Đọc lúc lưu: không xong" — mã lỗi từng tệp (summary_empty · no_text · image_download_failed · …), đếm theo mã.
#   B. token_ledger: các lời gọi phụ gần đây — model nào, bao nhiêu token trả lời (completion) và bao nhiêu token "suy nghĩ" (reasoning), có is_error không.
#      Nếu các lần đọc rỗng có completion_tokens ≈ trần (1024) và reasoning_tokens ≈ completion ⇒ model đã dùng hết trần vào suy nghĩ.
#      Nếu completion_tokens = 0 và is_error = 1 ⇒ lời gọi lỗi / hết giờ (không phải "model im lặng").
#   C. Mục đích `summary` đang cấu hình model + trần nào (platform config), để đối chiếu.
# Không ghi gì, không gọi model, không gọi site.
set -u
MIN="${1:-180}"
cd /home/vibeyeuc/zalo-hub 2>/dev/null || { echo "khong co /home/vibeyeuc/zalo-hub"; exit 1; }
C=zalo-hub
echo "== A. LOG đọc tệp (${MIN} phút) =="
docker logs --since "${MIN}m" "$C" 2>&1 | grep -E 'Đọc lúc lưu|Đọc tài liệu: |entry-meta|Quét đọc lại' | cut -c1-420 | tail -40
echo
echo "-- đếm theo mã lỗi --"
docker logs --since "${MIN}m" "$C" 2>&1 | grep 'Đọc lúc lưu: không xong' | grep -o '"code":"[a-z_]*"' | sort | uniq -c | sort -rn
echo
JS=/tmp/bizcity-entry-meta-evidence.js
cat > "$JS" <<'JS'
const fs = require('fs');
const MIN = Math.max(10, Math.min(2880, +(process.env.MIN || 180)));
const env = {};
for (const l of fs.readFileSync(process.env.ENV_FILE || '/config/.env', 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l); if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ''); }
const since = new Date(Date.now() - MIN * 60000).toISOString();
async function query(sql, args) {
  if ((env.STORE_DRIVER || 'sqlite') === 'mysql') {
    const mysql = require('mysql2/promise');
    const ssl = ['require', 'verify'].includes(env.MYSQL_SSL) ? { rejectUnauthorized: env.MYSQL_SSL === 'verify' } : undefined;
    const c = await mysql.createConnection({ host: env.MYSQL_HOST || '127.0.0.1', port: +(env.MYSQL_PORT || 3306), socketPath: env.MYSQL_SOCKET || undefined, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database: env.MYSQL_DATABASE, ssl });
    const [r] = await c.query(sql, args); await c.end(); return r;
  }
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync((env.DATA_DIR || '/data') + '/zalo-agent.db', { readOnly: true });
  return db.prepare(sql).all(...args);
}
(async () => {
  console.log(`== B. token_ledger — lời gọi gần đây (từ ${since.slice(0, 16)}Z) ==`);
  // the ledger's own words first: which (surface, tool_kind, entry_kind) exist, so nothing here is a guess
  const kinds = await query('SELECT surface, tool_kind, entry_kind, COUNT(*) n, SUM(is_error) errs, ROUND(AVG(completion_tokens)) avg_out, ROUND(AVG(reasoning_tokens)) avg_reason FROM token_ledger WHERE occurred_at >= ? GROUP BY surface, tool_kind, entry_kind ORDER BY n DESC LIMIT 20', [since]);
  console.table(kinds);
  // a side call OUTSIDE a chat turn (the document reader, the thread summary) is recorded with turn_id = its start time in ms (record.ts: turnId = startedAt) — a 13-digit number; a real chat turn id is small
  const rows = await query("SELECT occurred_at, surface, tool_kind, model, prompt_tokens, completion_tokens, reasoning_tokens, is_error, ref_request_id FROM token_ledger WHERE occurred_at >= ? AND CAST(turn_id AS UNSIGNED) > 1000000000000 ORDER BY id DESC LIMIT 60", [since]);
  console.log('-- lời gọi phụ NGOÀI lượt chat (bộ đọc tài liệu, tóm tắt hội thoại, đọc ảnh…) — turn_id là mốc ms --');
  console.table(rows.map((r) => ({ at: String(r.occurred_at).slice(11, 19), surface: r.surface, kind: r.tool_kind, model: r.model, in: r.prompt_tokens, out: r.completion_tokens, reason: r.reasoning_tokens, err: r.is_error, req: String(r.ref_request_id).slice(-28) })));
  const empty = rows.filter((r) => +r.completion_tokens === 0 || (+r.reasoning_tokens > 0 && +r.reasoning_tokens >= +r.completion_tokens));
  console.log(`lời gọi phụ: ${rows.length} · out = 0: ${rows.filter((r) => +r.completion_tokens === 0).length} · reasoning ≥ out: ${rows.filter((r) => +r.reasoning_tokens > 0 && +r.reasoning_tokens >= +r.completion_tokens).length} · lỗi: ${rows.filter((r) => +r.is_error).length} · nghi rỗng tổng: ${empty.length}`);
  console.log();
  // [2026-10-25 08:32 PM Johnny Chu - Chu Hoàng Anh] the purposes live in runtime_settings (key llm_purposes; source key llm_config_source) — read by SQL; importing the store needs initDatabase()
  console.log('== C. mục đích đang cấu hình (runtime_settings.llm_purposes) ==');
  try {
    const rows = await query("SELECT `key` AS k, value AS v FROM runtime_settings WHERE `key` IN ('llm_purposes', 'llm_config_source')", []);
    const by = Object.fromEntries(rows.map((r) => [r.k, r.v]));
    console.log('nguồn cấu hình:', by.llm_config_source || 'cell (mặc định)');
    const cfg = JSON.parse(by.llm_purposes || '{}');
    const p = cfg.purposes || {};
    console.table(['summary', 'json', 'fast', 'router', 'bot_zalo', 'chat'].map((k) => ({ purpose: k, model: (p[k] && p[k].primary) || '(trống = như chat)', reasoning: p[k] ? p[k].reasoning : '-', max_tokens: p[k] && p[k].max_tokens != null ? p[k].max_tokens : '-', no_fallback: p[k] ? !!p[k].no_fallback : '-' })));
  } catch (e) { console.log('không đọc được cấu hình:', e && e.message); }
})().catch((e) => { console.error('LOI:', e.message); process.exit(1); });
JS
docker exec -i -w /app -e MIN="$MIN" "$C" node - < "$JS"
echo
echo "Gửi lại toàn bộ màn hình này (từ '== A.' tới hết)."
