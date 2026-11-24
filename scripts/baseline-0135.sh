#!/usr/bin/env bash
# [2026-10-25 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 T-0 (doc 40) — ĐƯỜNG CƠ SỞ trước khi đổi hành vi: MỘT lệnh, CHỈ ĐỌC (SELECT), in các chỉ số của tuyên ngôn từ dữ liệu đã có.
#
#   bash /home/vibeyeuc/zalo-hub/scripts/baseline-0135.sh            # 7 ngày, mọi số
#   bash /home/vibeyeuc/zalo-hub/scripts/baseline-0135.sh 3           # 3 ngày
#   bash /home/vibeyeuc/zalo-hub/scripts/baseline-0135.sh 7 100006    # chỉ một số Zalo (account_id)
#
# Đọc: agent_turns (input_tokens · steps · source · meta.door · meta.turn_context) và assistant_jobs (status · failure_code · plan: mode của bước).
# Không ghi gì, không gọi model, không gọi site. DB: trong container (đọc /config/.env như app; STORE_DRIVER=mysql ⇒ mysql2, khác ⇒ node:sqlite /data) — cùng cách trace-cell.sh.
# Chỉ số (doc 00 §5): lượt xong ở L0–L2 · mở planner / yêu cầu · việc nền theo trạng thái / mã dừng · bước direct vs agent · token / lượt. Right-first-time (C-1): tính bằng dist/src/ops/right-first-time.js của chính image (messages + agent_turns).
set -u
DAYS="${1:-7}"
ACC="${2:-}"
cd /home/vibeyeuc/zalo-hub 2>/dev/null || { echo "khong co /home/vibeyeuc/zalo-hub"; exit 1; }
C=zalo-hub
JS=/tmp/bizcity-baseline-0135.js
cat > "$JS" <<'JS'
const fs = require('fs');
const DAYS = Math.max(1, Math.min(60, +(process.env.DAYS || 7)));
const ACC = String(process.env.ACC || '').replace(/[^0-9A-Za-z_-]/g, '');
const env = {};
for (const l of fs.readFileSync(process.env.ENV_FILE || '/config/.env', 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l); if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ''); }
const since = new Date(Date.now() - DAYS * 86400000).toISOString();
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 + '%' : '-');
const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
const p50 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const top = (o, n = 12) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => k + '=' + v).join(' · ') || '-';
async function query(sql, args) {
  if ((env.STORE_DRIVER || 'sqlite') === 'mysql') {
    const mysql = require('mysql2/promise');
    const ssl = ['require', 'verify'].includes(env.MYSQL_SSL) ? { rejectUnauthorized: env.MYSQL_SSL === 'verify' } : undefined;
    const c = await mysql.createConnection({ host: env.MYSQL_HOST || '127.0.0.1', port: +(env.MYSQL_PORT || 3306), socketPath: env.MYSQL_SOCKET || undefined, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database: env.MYSQL_DATABASE, ssl });
    const [r] = await c.query(sql, args); await c.end(); return r;
  }
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync((env.DATA_DIR || '/data') + '/zalo-agent.db', { readOnly: true });
  return db.prepare(sql.replace(/\?/g, () => '?')).all(...args);
}
const json = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(String(v || '')); } catch { return null; } };
(async () => {
  const w = ACC ? ' AND account_id = ?' : '';
  const a = ACC ? [since, ACC] : [since];
  console.log(`== BASELINE 0.135 · ${DAYS} ngày (từ ${since.slice(0, 16)}Z)${ACC ? ' · số ' + ACC : ' · mọi số'} · CHỈ ĐỌC ==\n`);

  // ── lượt chat ──
  const turns = await query(`SELECT id, account_id, thread_id, created_at, source, input_tokens, total_tokens, steps, meta FROM agent_turns WHERE created_at >= ?${w} ORDER BY id`, a);
  const bySource = {}, door = {}, why = {}, route = {}, rungs = { L0_turn_context: 0, direct_first: 0 }, tokensByRoute = {}, noMeta = { n: 0 };
  let opened = 0, closed = 0, multi = 0, steps0 = 0, toolTurns = 0;
  for (const t of turns) {
    bump(bySource, t.source);
    const m = json(t.meta);
    if (!m) { noMeta.n++; continue; }
    const d = m.door;
    if (d && typeof d === 'object') {
      if (d.open) opened++; else closed++;
      if (d.kind === 'multi') multi++;
      for (const x of Array.isArray(d.why) ? d.why : []) bump(why, x);
      if (Array.isArray(d.why) && d.why.includes('direct_first')) rungs.direct_first++;
    }
    const tc = m.turn_context || {};
    const r = tc.tc_route || (m.route && m.route.road) || '-';
    bump(route, String(r));
    (tokensByRoute[r] = tokensByRoute[r] || []).push(+t.input_tokens || 0);
    if ((+t.steps || 0) === 0) steps0++; else toolTurns++;
    if (String(r).startsWith('status') || String(r) === 'chat') rungs.L0_turn_context += 0;
  }
  console.log('— LƯỢT CHAT —');
  console.log(`tổng lượt: ${turns.length} (không có meta: ${noMeta.n}) · theo nguồn: ${top(bySource)}`);
  console.log(`token vào / lượt: TB ${avg(turns.map((t) => +t.input_tokens || 0))} · trung vị ${p50(turns.map((t) => +t.input_tokens || 0))}`);
  console.log(`lượt không gọi tool (steps=0): ${steps0} (${pct(steps0, turns.length)}) · có gọi tool: ${toolTurns} (${pct(toolTurns, turns.length)})`);
  console.log(`CỔNG VIỆC NỀN (meta.door): mở planner ${opened} · đóng ${closed} · ý định multi ${multi} · mở / lượt có door = ${pct(opened, opened + closed)}`);
  console.log(`lý do đóng cổng: ${top(why)}`);
  console.log(`đường (turn_context.tc_route): ${top(route)}`);
  console.log(`token vào TB theo đường: ${Object.entries(tokensByRoute).map(([k, v]) => k + '=' + avg(v)).join(' · ')}`);
  console.log(`lượt đóng bởi direct_first: ${rungs.direct_first} (0 trước khi R-DIRECT-FIRST lên)\n`);

  // ── việc nền ──
  // assistant_jobs has no account_id (owner_user_ref only): the job half always covers every number
  const jobs = await query("SELECT job_id, status, failure_code, contract_json FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND created_at >= ?", [since]);
  const st = {}, fail = {}, modes = {}, rung = {}, stepsPer = [], hasFile = { yes: 0, no: 0 };
  for (const j of jobs) {
    bump(st, j.status);
    if (j.failure_code) bump(fail, j.failure_code);
    const c = json(j.contract_json);
    const plan = c && c.inputs && c.inputs.plan;
    const list = (plan && plan.steps) || [];
    stepsPer.push(list.length);
    for (const s of list) {
      bump(modes, s.mode || (s.dispatch && s.dispatch.mode) || 'agent(cũ)');
      const dm = s.dispatch && s.dispatch.mode;
      bump(rung, dm === 'direct' ? 'L1/L2 (direct)' : dm === 'workflow' ? 'L3' : 'L4 (agent)');
    }
  }
  console.log('— VIỆC NỀN (planner) — ' + (ACC ? '(bảng việc không có số Zalo: tính MỌI số)' : ''));
  console.log(`tổng việc: ${jobs.length} · bước / việc TB ${avg(stepsPer)} (trung vị ${p50(stepsPer)}, max ${Math.max(0, ...stepsPer)})`);
  console.log(`trạng thái: ${top(st)}`);
  console.log(`mã dừng / lỗi: ${top(fail)}`);
  console.log(`bước theo mode: ${top(modes)}`);
  console.log(`bước theo nấc (suy từ dispatch): ${top(rung)}`);
  console.log(`việc ≤ 2 bước: ${stepsPer.filter((n) => n <= 2).length} (${pct(stepsPer.filter((n) => n <= 2).length, jobs.length)}) — ứng viên "việc một tài liệu" không đáng lập kế hoạch`);
  console.log(`việc hết hạn xác nhận / bỏ (confirm_expired · owner_reworded · owner_cancel): ${['confirm_expired', 'owner_reworded', 'owner_cancel'].map((k) => k + '=' + (fail[k] || 0)).join(' · ')} (chỉ có sau R-ONE-ASK)`);
  // [2026-10-25 12:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-1 — right-first-time@1 from the SAME code the cell ships (dist/src/ops/right-first-time.js); an image without it says so
  console.log('\n— ĐÚNG NGAY LƯỢT ĐẦU (right-first-time@1, C-1) —');
  let rft = null;
  try { rft = await import(process.env.RFT_JS || '/app/dist/src/ops/right-first-time.js'); } catch { console.log('(image này chưa có dist/src/ops/right-first-time.js — cần bản cell có C-1)'); }
  if (rft) {
    const msgs = await query(`SELECT id, account_id, thread_id, role, sender_id, content, created_at FROM messages WHERE created_at >= ?${w} ORDER BY id`, a);
    const rows = rft.rftRows(msgs.map((m) => ({ ...m, id: +m.id, content: String(m.content || '') })), turns.map((t) => ({ account_id: String(t.account_id), thread_id: String(t.thread_id), created_at: String(t.created_at), steps: +t.steps || 0, meta: t.meta })));
    const s = rft.summarizeRft(rows);
    const f = (r) => (r && r.n ? `${r.right}/${r.n} = ${pct(r.right, r.n)}` : '-');
    console.log(`yêu cầu đo được: ${s.total.n} · đúng ngay lượt đầu: ${f(s.total)} · hỏi trước khi có kết quả: ${s.asked_before_result}`);
    console.log(`theo loại việc: ${Object.entries(s.by_kind).map(([k, r]) => k + ' ' + f(r)).join(' · ') || '-'}`);
    console.log(`theo nấc: ${Object.entries(s.by_rung).map(([k, r]) => k + ' ' + f(r)).join(' · ') || '-'}`);
    console.log(`lượt kế của người dùng: ${top(s.followups)}`);
  }
  console.log('\n(Chưa đo ở đây: độ trúng của scope (precision@3) — T-8, scripts/scope-eval-0135.ts.)');
})().catch((e) => { console.error('LOI:', e.message); process.exit(1); });
JS
docker exec -i -w /app -e DAYS="$DAYS" -e ACC="$ACC" "$C" node - < "$JS"
