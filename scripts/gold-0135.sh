#!/usr/bin/env bash
# [2026-10-25 12:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 T-1…T-5 (doc 40) — CHẤM CA VÀNG T-GOLD-2…6 trên lượt THẬT: Boss nhắn câu của ca trên Zalo, rồi chạy MỘT lệnh, CHỈ ĐỌC.
#
#   bash /home/vibeyeuc/zalo-hub/scripts/gold-0135.sh T-GOLD-2            # yêu cầu mới nhất trong 20 phút, mọi số
#   bash /home/vibeyeuc/zalo-hub/scripts/gold-0135.sh T-GOLD-6 30 100006  # 30 phút, chỉ số Zalo 100006
#
# Câu mẫu của ca (doc 40 §T):
#   T-GOLD-2 "soạn cho anh cái hợp đồng thuê nhà"           ⇒ 0 job · cổng việc nền đóng · không hỏi trước · có create_word_document
#   T-GOLD-3 "nghiên cứu giúp anh … rồi xuất file Word"      ⇒ 0 job · cổng đóng · không hỏi trước · có web_search (hoặc research) + create_word_document
#   T-GOLD-4 câu hỏi về tài liệu cũ không nêu mã             ⇒ 0 bước L4 · có tìm (retrieved_refs trong Turn Context hoặc journal_find / vault_search)
#   T-GOLD-5 việc cần ngữ cảnh mà kho không có               ⇒ có job, bước L4 có climbed_from (context_gate: ghi rõ nếu runtime chưa có)
#   T-GOLD-6 việc nhiều bước có hành động ra ngoài           ⇒ 1 job · cổng mở · trả thẻ xác nhận (hỏi một lần) · job xong (done) hoặc đang chờ ok
#
# Đọc: messages · agent_turns (steps, meta.door, meta.turn_context) · agent_steps (tool_calls) · assistant_jobs (plan). Không ghi gì, không gọi model, không gọi site.
# Nấc của bước và "hỏi trước" dùng CHÍNH mã của image (dist/src/jobs/ladder.js, dist/src/ops/right-first-time.js): image thiếu file ⇒ in "chưa có".
# Lệnh này chấm một lượt; tổng tỷ lệ theo tuần ⇒ scripts/baseline-0135.sh.
set -u
CASE="${1:-}"
MIN="${2:-20}"
ACC="${3:-}"
case "$CASE" in T-GOLD-2|T-GOLD-3|T-GOLD-4|T-GOLD-5|T-GOLD-6) ;; *) echo "dùng: gold-0135.sh T-GOLD-2|3|4|5|6 [phút=20] [account_id]"; exit 2 ;; esac
cd /home/vibeyeuc/zalo-hub 2>/dev/null || { echo "khong co /home/vibeyeuc/zalo-hub"; exit 1; }
C=zalo-hub
JS=/tmp/bizcity-gold-0135.js
cat > "$JS" <<'JS'
const fs = require('fs');
const CASE = String(process.env.CASE || '');
const MIN = Math.max(1, Math.min(240, +(process.env.MIN || 20)));
const ACC = String(process.env.ACC || '').replace(/[^0-9A-Za-z_-]/g, '');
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
const json = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(String(v || '')); } catch { return null; } };
const tryImport = async (p) => { try { return await import(p); } catch { return null; } };
(async () => {
  const DIST = process.env.DIST || '/app/dist/src';
  const rft = await tryImport(`${DIST}/ops/right-first-time.js`);
  const lad = await tryImport(`${DIST}/jobs/ladder.js`);
  const w = ACC ? ' AND account_id = ?' : '';
  const a = ACC ? [since, ACC] : [since];
  console.log(`== ${CASE} · ${MIN} phút gần nhất (từ ${since.slice(0, 16)}Z)${ACC ? ' · số ' + ACC : ''} · CHỈ ĐỌC ==`);

  const msgs = await query(`SELECT id, account_id, thread_id, role, sender_id, content, created_at FROM messages WHERE created_at >= ?${w} ORDER BY id`, a);
  const turns = await query(`SELECT id, account_id, thread_id, created_at, steps, meta FROM agent_turns WHERE created_at >= ?${w} ORDER BY id`, a);
  // the newest request that an agent turn answered: user ⇒ assistant, a turn of that thread at/after the request
  let req = null;
  for (let i = msgs.length - 2; i >= 0 && !req; i--) {
    const u = msgs[i], r = msgs[i + 1];
    if (u.role !== 'user' || r.role !== 'assistant' || u.thread_id !== r.thread_id || u.account_id !== r.account_id) continue;
    const t = turns.find((x) => x.account_id === u.account_id && x.thread_id === u.thread_id && Date.parse(x.created_at) >= Date.parse(u.created_at));
    if (t) req = { u, r, t };
  }
  if (!req) { console.log('Không thấy yêu cầu nào có lượt agent trả lời trong cửa sổ — Boss nhắn câu của ca rồi chạy lại (hoặc tăng số phút).'); return; }
  const { u, r, t } = req;
  const meta = json(t.meta) || {};
  const door = meta.door || null;
  const tc = meta.turn_context || {};
  const steps = await query('SELECT tool_calls FROM agent_steps WHERE turn_id = ? ORDER BY step_number', [t.id]);
  const tools = [];
  for (const s of steps) for (const c of (json(s.tool_calls) || [])) if (c && c.toolName) tools.push(String(c.toolName));
  const jobs = await query("SELECT job_id, status, failure_code, contract_json, created_at FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND created_at >= ? ORDER BY created_at", [u.created_at]);
  const asked = rft ? rft.askedOf(String(r.content || '')) : null;
  const retrieved = Array.isArray(tc.retrieved_refs) ? tc.retrieved_refs : [];
  const has = (n) => tools.includes(n);

  console.log(`\nyêu cầu  msg:${u.id} · ${String(u.created_at).slice(0, 19)} · "${String(u.content || '').replace(/\s+/g, ' ').slice(0, 90)}"`);
  console.log(`trả lời  "${String(r.content || '').replace(/\s+/g, ' ').slice(0, 120)}"`);
  console.log(`lượt     turn:${t.id} · steps ${t.steps} · tool: ${tools.join(', ') || '-'}`);
  console.log(`cổng     ${door ? (door.open ? 'MỞ (planner)' : 'đóng') + ' · why ' + (door.why || []).join(',') + ' · nguồn ' + door.source : '- (không có meta.door)'}`);
  console.log(`TC       route ${tc.tc_route ?? '-'} · retrieved ${retrieved.join(',') || '-'} · refs ${(tc.refs || []).slice(0, 6).join(',') || '-'}`);
  console.log(`hỏi trước khi có kết quả: ${asked === null ? '(image chưa có right-first-time.js)' : asked ? 'CÓ' : 'không'}`);

  // the steps of the jobs, on the ladder (same code as the runner)
  const stepRows = [];
  for (const j of jobs) {
    const c = json(j.contract_json);
    const plan = c && c.inputs && c.inputs.plan;
    for (const s of (plan && plan.steps) || []) {
      const d = s.dispatch || null;
      const l = d && lad ? lad.ladderOfDispatch(d, { missingContext: d.why === 'q1_input' }) : null;
      stepRows.push({ job: j.job_id, id: s.id, mode: (d && d.mode) || s.mode || 'agent(cũ)', rung: l ? (d.mode === 'direct' ? 'L1/L2' : l.rung) : (d && d.mode === 'direct' ? 'L1/L2' : d && d.mode === 'workflow' ? 'L3' : 'L4'), climbed: l && l.climbed_from, gate: l && l.context_gate });
    }
  }
  console.log(`việc nền ${jobs.length}${jobs.map((j) => ` · ${j.job_id} ${j.status}${j.failure_code ? '/' + j.failure_code : ''}`).join('')}`);
  for (const s of stepRows) console.log(`  bước ${s.id}: ${s.mode} ⇒ ${s.rung}${s.climbed ? ` (leo từ ${s.climbed.from}: ${s.climbed.reason})` : ''}${s.rung === 'L4' ? ` · context_gate ${s.gate ? JSON.stringify(s.gate) : 'chưa có ở runtime'}` : ''}`);

  const checks = [];
  const ok = (name, pass, note = '') => checks.push([pass === null ? '?' : pass ? '✓' : '✗', name, note]);
  const closedNoJob = () => { ok('0 việc nền (không planner)', jobs.length === 0); ok('cổng việc nền đóng', door ? !door.open : null, door ? '' : 'không có meta.door'); ok('không hỏi trước khi có kết quả', asked === null ? null : !asked); };
  if (CASE === 'T-GOLD-2') { closedNoJob(); ok('tạo file Word (create_word_document)', has('create_word_document')); }
  if (CASE === 'T-GOLD-3') { closedNoJob(); ok('có tra cứu (web_search / research)', tools.some((x) => /web_search|research/.test(x))); ok('tạo file Word', has('create_word_document')); }
  if (CASE === 'T-GOLD-4') {
    ok('có tìm ngữ cảnh (retrieved hoặc journal_find / vault_search)', retrieved.length > 0 || tools.some((x) => /journal_find|vault_search|knowledge_search|notebook_search/.test(x)));
    ok('0 bước sub agent (L4)', !stepRows.some((s) => s.rung === 'L4'));
  }
  if (CASE === 'T-GOLD-5') {
    const l4 = stepRows.filter((s) => s.rung === 'L4');
    ok('có bước L4', l4.length > 0);
    ok('bước L4 có climbed_from', l4.length ? l4.every((s) => s.climbed) : null);
    ok('context_gate ghi trên bước L4', l4.length ? (l4.every((s) => s.gate) ? true : null) : null, 'runtime chưa ghi gate ⇒ "?" (doc 40 C-7)');
  }
  if (CASE === 'T-GOLD-6') {
    ok('đúng 1 việc nền', jobs.length === 1);
    ok('cổng mở', door ? !!door.open : null);
    ok('một thẻ xác nhận (lượt đầu hỏi ok)', asked === null ? null : asked);
    ok('việc xong / đang chờ ok', jobs.length ? ['completed_verified', 'completed_partial', 'waiting_approval', 'queued', 'running'].includes(String(jobs[0].status)) : null, jobs.length ? 'trạng thái ' + jobs[0].status : '');
  }
  console.log('\n— CHẤM —');
  for (const [m, n, note] of checks) console.log(`${m} ${n}${note ? '  (' + note + ')' : ''}`);
  const bad = checks.filter((c) => c[0] === '✗').length, unk = checks.filter((c) => c[0] === '?').length;
  console.log(`\n${CASE}: ${bad ? 'TRƯỢT ' + bad : 'ĐẠT'}${unk ? ' · ' + unk + ' mục chưa đo được' : ''}`);
})().catch((e) => { console.error('LOI:', e.message); process.exit(1); });
JS
docker exec -i -w /app -e CASE="$CASE" -e MIN="$MIN" -e ACC="$ACC" "$C" node - < "$JS"
