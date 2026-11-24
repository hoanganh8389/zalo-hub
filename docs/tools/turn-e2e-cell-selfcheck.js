// turn-e2e-cell-selfcheck.js - PHASE-0.132 S132-E2E (phía CELL): chứng minh MỘT lượt chat chạy đúng, từ lúc cell thấy ngữ cảnh tới câu trả lời và điểm bám Turn Context.
// [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] Read-only browser evidence, cùng khuôn turn-context-support-selfcheck.js. Cặp với core/channel-gateway/docs/PHASE-0.132-TURN-CONTEXT-XML/tools/turn-e2e-site-selfcheck.js (phía CLIENT/site).
//
// Cách dùng:
//   1. Gửi một tin thật vào số Zalo (ví dụ: gửi hợp đồng, rồi "tóm tắt cho anh"). Đợi ~30 giây.
//   2. Đăng nhập dashboard cell → mở /context?tab=support (tuỳ chọn thêm &turn=<mã lượt> để chọn đúng lượt).
//   3. DevTools > Console → dán toàn bộ file → Enter.
//   4. Cuối bảng có dòng  [e2e-cell] turn=… refs=TL-…,JB-…  — COPY dòng "window.__TURN_E2E_REFS = […]" in ra và dán vào Console của SITE trước khi chạy bản site.
//
// CHỈ GỌI GET: …/context/scope · …/support/search · …/support/thread · …/support/turn/<id> (KHÔNG ?full=1). Không ghi gì.
// KHÔNG in chữ của tin: chỉ mã, số đếm, PASS / FAIL / SKIP. Kiểm không lộ SĐT / URL / 64-hex / email.
// Báo cáo: window.__turnE2E.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/turn-e2e-cell-selfcheck.js";
  const report = [];
  const add = (check, pass, detail) => report.push({ check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function get(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) { /* not json */ }
      return { status: r.status, json, text };
    } catch (e) {
      return { status: 0, json: null, text: "" };
    }
  }
  const HAS_URL = /https?:\/\//i;
  const HAS_HASH = /\b[a-f0-9]{64}\b/i;
  const HAS_PHONE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
  const HAS_EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/;
  const leak = (t) => [HAS_PHONE.test(t) && "SĐT", HAS_URL.test(t) && "URL", HAS_HASH.test(t) && "64-hex", HAS_EMAIL.test(t) && "email"].filter(Boolean);
  const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); const s = p.toString(); return s ? `?${s}` : ""; };
  const sp = (k) => new URL(location.href).searchParams.get(k) || "";

  // 0. đăng nhập + phạm vi
  const scope = await get("/api/tuning/context/scope");
  if (scope.status === 401) { add("0. Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại"); console.table(report); return; }
  add("0. GET …/context/scope 200", scope.status === 200, `HTTP ${scope.status}`);

  // 1. chọn lượt: ?turn=<id> hoặc lượt mới nhất có chẩn đoán trong 24 giờ
  let turnId = Number(sp("turn")) || 0;
  let account = sp("account");
  let thread = sp("thread");
  const tenants = (scope.json && scope.json.tenants) || [];
  const tenant = sp("tenant") || (tenants[0] ? String(tenants[0].tenant_id) : "");
  if (!turnId) {
    const s = await get(`/api/tuning/context/support/search${qs({ tenant, q: sp("q") })}`);
    const conv = ((s.json && s.json.conversations) || []).slice().sort((a, b) => String(b.last_at).localeCompare(String(a.last_at)))[0];
    if (conv) {
      account = conv.account_id;
      thread = conv.thread_ref;
      const t = await get(`/api/tuning/context/support/thread${qs({ tenant, account, thread })}`);
      const items = (t.json && t.json.items) || [];
      const last = items[items.length - 1] || items[0];
      turnId = last ? Number(last.turn_id || last.id) || 0 : 0;
    }
  }
  if (!turnId) {
    add("1. Tìm lượt mới nhất có chẩn đoán Turn Context", null, "không có lượt trong 24 giờ — nhắn một tin vào số Zalo, đợi 30 giây, chạy lại (hoặc thêm &turn=<mã>)");
    console.table(report);
    return;
  }
  add("1. Tìm lượt", true, `turn=${turnId}`);

  // 2. chi tiết lượt (không ?full=1)
  const r = await get(`/api/tuning/context/support/turn/${turnId}`);
  if (r.status !== 200 || !r.json) { add("2. GET …/support/turn/<id> 200", false, `HTTP ${r.status}`); console.table(report); return; }
  const j = r.json;
  const head = j.head || {}, saw = j.saw || {}, did = j.did || {}, said = j.said || {}, score = j.score || {};
  add("2. Bốn khối head · saw · did · said + score + mã ca", !!(j.head && j.saw && j.did && j.said && j.score && j.case_code), `HTTP 200 case_code=${j.case_code ? "có" : "thiếu"}`);

  // 3. CELL ĐÃ THẤY gì
  add("3. Turn Context dựng được (valid, có tin)", saw.valid === true && Number(saw.message_count) > 0, `valid=${saw.valid} tin=${saw.message_count} cắt=${saw.truncated} ước ${saw.token_estimate} token`);
  const down = (saw.source_checks || []).filter((c) => c.status === "unavailable").map((c) => c.source);
  add("4. Nguồn dữ liệu không hỏng", down.length === 0 ? true : null, down.length ? `không đọc được: ${down.join(", ")} (chưa phải lỗi nếu cell nói "chưa kiểm được")` : `${(saw.source_checks || []).length} nguồn ok`);
  const refs = Array.isArray(saw.refs) ? saw.refs.filter((x) => typeof x === "string") : [];
  const jobRefs = Array.isArray(saw.open_job_refs) ? saw.open_job_refs.filter((x) => typeof x === "string") : [];
  add("5. Mã tài liệu / việc cell đã thấy", refs.length + jobRefs.length > 0 ? true : null, `refs=${refs.length} việc mở=${jobRefs.length}${saw.doc_ref ? " doc_ref=" + saw.doc_ref : ""}`);

  // 4. CELL ĐÃ LÀM gì
  add("6. Đường điều phối có lý do", typeof did.route === "string" || typeof did.tc_route === "string", `route=${did.route} tc_route=${did.tc_route} why=${did.route_why}`);
  const tools = Array.isArray(did.tools) ? did.tools : [];
  add("7. Tool đã chạy", tools.length > 0 ? true : null, tools.length ? tools.map((t) => `${t.name}${t.ok === false ? "✗" : "✓"}`).join(" ") : "không tool nào (lượt trò chuyện thường)");
  const toolFail = tools.filter((t) => t.ok === false).map((t) => t.name);
  add("8. Không tool nào lỗi", toolFail.length === 0, toolFail.join(", "));

  // 5. CELL ĐÃ NÓI gì
  const hidden = said.content_hidden === true;
  add("9. Câu trả lời có mặt", hidden ? null : (said.chars > 0 || typeof said.text === "string" || typeof said.excerpt === "string"), hidden ? "ẩn theo DASHBOARD_TENANT_REDACT (số của tenant)" : `chars=${said.chars ?? "?"}`);

  // 6. CHẤM bám Turn Context
  const checks = score.checks || {};
  const fails = Object.entries(checks).filter(([, v]) => v === "fail").map(([k]) => k);
  const applicable = Object.values(checks).filter((v) => v === "pass" || v === "fail").length;
  add("10. Chấm bám Turn Context (tc-adherence@1)", applicable === 0 ? null : fails.length === 0, applicable === 0 ? "không kiểm tra nào áp dụng" : `điểm=${score.score} đạt=${score.pass} trượt=${score.fail}${fails.length ? " → " + (score.fail_codes || fails).join(", ") : ""}`);
  add("11. Token vào của lượt", Number(head.input_tokens) > 0, `${head.input_tokens} token vào`);
  const lk = leak(r.text);
  add("12. Payload không lộ SĐT / URL / 64-hex / email", lk.length === 0, lk.join(", "));

  const failed = report.filter((x) => x.status === "FAIL").length;
  const skipped = report.filter((x) => x.status === "SKIP").length;
  console.table(report);
  const allRefs = [...new Set([...refs, ...jobRefs].map((x) => x.replace(/@v\d+$/, "")))];
  const line = `[claude-handoff] phase=PHASE-0.132 task=S132-E2E side=cell artifact=${ARTIFACT} turn=${turnId} failed=${failed} skipped=${skipped}`;
  console.log(line);
  console.log(`[e2e-cell] turn=${turnId} at=${head.at || ""} route=${did.route || ""} refs=${allRefs.join(",")}`);
  console.log("Dán dòng sau vào Console của SITE trước khi chạy turn-e2e-site-selfcheck.js:");
  console.log(`window.__TURN_E2E_REFS = ${JSON.stringify(allRefs)}; window.__TURN_E2E_AT = ${JSON.stringify(head.at || "")};`);
  window.__turnE2E = { report, line, artifact: ARTIFACT, turn_id: turnId, refs: allRefs, case_code: j.case_code || "" };
})();
