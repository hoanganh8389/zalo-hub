// scope-trace-selfcheck.js - PHASE-0.134 S134-C6 (doc 50 §9 "Tra phạm vi"): một lượt đi Turn Context ⇒ Journal ⇒ Scope ⇒ lượt B ⇒ Context có đúng và minh bạch không (chỉ đọc).
// [2026-10-25 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B5 — read-only browser evidence, cùng khuôn turn-e2e-cell-selfcheck.js.
//
// Cách dùng: đăng nhập dashboard cell → mở /tuning/context?tab=scope (tuỳ chọn &turn=<mã lượt>; không có ⇒ lượt mới nhất có Scope hôm nay)
//            → DevTools > Console → dán toàn bộ file → Enter.
// CHỈ GET: /api/tuning/context/support/scope-day · /api/tuning/context/support/scope/<id>. Không ghi gì. Không in chữ tin: chỉ mã, số đếm, PASS / FAIL / SKIP.
// Báo cáo: window.__scopeTrace.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/scope-trace-selfcheck.js";
  const report = [];
  const add = (check, pass, detail) => report.push({ check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function get(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) { /* not json */ }
      return { status: r.status, json, text };
    } catch (e) { return { status: 0, json: null, text: "" }; }
  }
  const HAS_PHONE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
  const HAS_URL = /https?:\/\//i;
  const HAS_HASH = /\b[a-f0-9]{64}\b/i;
  const sp = (k) => new URL(location.href).searchParams.get(k) || "";
  const bare = (r) => String(r).replace(/@v\d+$/i, "").toUpperCase();

  // 1. danh sách hôm nay
  const day = await get(`/api/tuning/context/support/scope-day${sp("tenant") ? `?tenant=${encodeURIComponent(sp("tenant"))}` : ""}`);
  if (day.status === 401) { add("0. Đăng nhập dashboard", false, "401 - đăng nhập rồi chạy lại"); console.table(report); return; }
  add("1. GET …/support/scope-day 200", day.status === 200 && !!day.json, `HTTP ${day.status}`);
  const items = (day.json && day.json.items) || [];
  const s = (day.json && day.json.summary) || {};
  add("2. Lượt hôm nay có Scope", items.length ? (s.with_scope > 0 ? true : null) : null, `${s.turns ?? 0} lượt · ${s.with_scope ?? 0} có Scope · TB ${s.avg_candidates ?? "—"} ứng viên → ${s.avg_selected ?? "—"} nạp · đọc đúng mã chọn ${s.read_selected_rate ?? "—"}`);

  // 2. chọn lượt
  let turnId = Number(sp("turn")) || 0;
  if (!turnId) turnId = (items.find((x) => x.selected > 0) || {}).turn_id || 0;
  if (!turnId) { add("3. Chọn một lượt có Scope", null, "hôm nay chưa có lượt nào có Scope — nhắn một tin có file / mã TL-… vào số Zalo, đợi 30 giây, chạy lại (hoặc thêm &turn=<mã>)"); console.table(report); return; }
  const r = await get(`/api/tuning/context/support/scope/${turnId}`);
  add("3. GET …/support/scope/<id> 200", r.status === 200 && !!r.json, `turn=${turnId} HTTP ${r.status}`);
  if (r.status !== 200 || !r.json) { console.table(report); return; }
  const j = r.json;
  const st = j.steps || {};

  // 3. sáu bước
  add("4. Đủ sáu bước (Turn Context · Journal · Scope · lượt B · Context · trả lời)", ["turn_context", "journal", "scope", "pass_b", "context", "answer"].every((k) => k in st), Object.keys(st).join(","));
  add("5. Turn Context dựng được", st.turn_context && st.turn_context.valid === true && st.turn_context.messages > 0, st.turn_context ? `${st.turn_context.messages} tin · ${st.turn_context.sources_ok}/${st.turn_context.sources} nguồn ok · ${st.turn_context.build_ms} ms` : "—");
  add("6. Journal tra được", st.journal ? (st.journal.status === "ok" ? true : st.journal.status === "skipped" ? null : false) : null, st.journal ? `${st.journal.refs} mã · ${st.journal.status}${st.journal.ambiguous ? " · khớp nhiều dòng" : ""}` : "—");

  // 4. Scope
  const sc = st.scope;
  if (!sc) add("7. Scope có", null, "lượt không có ứng viên (khách, hoặc không nhắc file / mã / việc) — đúng là không có Scope");
  else {
    add("7. Scope: nạp ≤ limit và ≤ số đạt ngưỡng (trừ tài liệu đang nói tới)", sc.selected <= sc.limit && sc.selected <= Math.max(sc.above, 1), `${sc.candidates} ứng viên → ${sc.above} ≥ ${sc.threshold} → ${sc.selected} nạp (limit ${sc.limit}) · ý định ${sc.intent}`);
    const cands = j.candidates || [];
    const okParts = cands.every((c) => c.parts === null || (Array.isArray(c.parts) && c.parts.length === 5 && c.parts.every((p) => p >= 0 && p <= 100)));
    const okScore = cands.every((c) => c.score >= 0 && c.score <= 100);
    const okWhy = cands.every((c) => (c.why || []).every((w) => /^[a-z_]+:[a-z_]+$/.test(w)));
    add("8. Ứng viên: điểm 0..100, 5 phần, lý do là mã đóng", okParts && okScore && okWhy, `${cands.length} dòng`);
    const sorted = cands.every((c, i) => i === 0 || cands[i - 1].score >= c.score);
    add("9. Ứng viên sắp theo điểm giảm dần", sorted, cands.map((c) => `${c.ref}:${c.score}`).join(" "));
  }

  // 5. lượt B
  const pb = st.pass_b || {};
  const reads = j.reads || [];
  add("10. Lượt B: có tool đọc", reads.length ? true : null, reads.length ? reads.map((x) => `${x.name}[${x.source}]${x.ok ? "" : "✗"}${x.refs.length ? " " + x.refs.join(",") : ""}`).join(" · ") : "lượt không gọi tool");
  if (sc && sc.selected) add("11. Lượt B đọc đúng mã đã chọn", pb.read_selected > 0 ? (pb.outside.length === 0 || pb.unread.length === 0 ? true : null) : null, `đọc ${pb.read_selected}/${pb.selected} · ngoài danh sách: ${pb.outside.length ? pb.outside.join(",") : "0"} · chưa đọc: ${pb.unread.length ? pb.unread.join(",") : "0"}`);
  const allRead = new Set(reads.flatMap((x) => x.refs.map(bare)));
  const selSet = new Set(((j.candidates || []).filter((c) => c.result === "selected_read")).map((c) => bare(c.ref)));
  add("12. Kết quả 'đã nạp + đã đọc' khớp tool thật", [...selSet].every((x) => allRead.has(x)), `${selSet.size} mã`);
  add("13. ms của tool không bịa", reads.every((x) => x.ms === null || typeof x.ms === "number"), "agent_steps chưa ghi thời gian từng tool ⇒ null");

  // 6. Context
  const tk = j.tokens;
  add("14. Token theo khối cộng đúng tổng", tk ? tk.recent + tk.jobs + tk.pending + tk.references + tk.scope + tk.session === tk.total : null, tk ? `tin ${tk.recent} · việc ${tk.jobs} · mã ${tk.references} · scope ${tk.scope} · phiên ${tk.session} = ${tk.total} / lượt ${st.context.turn_tokens}` : "lượt dựng trước khi có block_tokens");
  add("15. <Scope> trong ảnh chụp XML", j.scope_xml ? /^<Scope contract="scope-resolver@1"/.test(j.scope_xml) : null, j.scope_xml ? `${j.scope_xml.length} ký tự` : "không có ảnh chụp (TURN_CONTEXT_SNAPSHOT_H = 0) — dùng Tái dựng");

  // 7. riêng tư
  // [2026-10-25 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — "Dán mã lượt": the code the website prints = first 12 hex of sha256(trace id); the cell must resolve it back to THIS turn
  try {
    const tid = j.head && j.head.tc_turn_id;
    if (!tid) add("16. Mã lượt (turn_hash) tra ngược về đúng lượt", null, "lượt không có mã vết");
    else {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(tid)));
      const code = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
      const rh = await get(`/api/tuning/context/support/scope-by-hash?hash=${code}`);
      add("16. Mã lượt (turn_hash) tra ngược về đúng lượt", rh.status === 200 && rh.json && Number(rh.json.turn_id) === Number(turnId), `mã ${code} → HTTP ${rh.status}${rh.json && rh.json.turn_id ? " · lượt " + rh.json.turn_id : ""}`);
    }
  } catch (e) { add("16. Mã lượt (turn_hash) tra ngược về đúng lượt", null, "trình duyệt không có crypto.subtle (cần https)"); }
  const lk = [HAS_PHONE.test(r.text) && "SĐT", HAS_URL.test(r.text) && "URL", HAS_HASH.test(r.text) && "64-hex"].filter(Boolean);
  add("17. Payload không lộ SĐT / URL / 64-hex", lk.length === 0, lk.join(", "));

  const failed = report.filter((x) => x.status === "FAIL").length;
  const skipped = report.filter((x) => x.status === "SKIP").length;
  console.table(report);
  const line = `[claude-handoff] phase=PHASE-0.134 task=S134-C6 surface=cell:/tuning/context?tab=scope artifact=${ARTIFACT} turn=${turnId} failed=${failed} skipped=${skipped}`;
  console.log(line);
  window.__scopeTrace = { report, line, artifact: ARTIFACT, turn_id: turnId };
})();
