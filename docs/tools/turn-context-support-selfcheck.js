// turn-context-support-selfcheck.js - PHASE-0.132 S132-S4 / doc 35 B7: tab "Tra lượt" của /tuning/context (dashboard zalo-hub).
// [2026-10-24 05:41 PM Johnny Chu - Chu Hoàng Anh] Read-only browser evidence: khớp route + data-testid thật (src/server/routes/turn-context-routes.ts support/*,
// src/server/turn-context-support.ts, web/src/pages/turn-context-support-tab.tsx). Xác thực bằng cookie phiên dashboard, fetch same-origin.
//
// CHỈ GỌI GET: /api/tuning/context/scope · …/support/search · …/support/thread · …/support/turn/<id> (KHÔNG ?full=1 — lần đó cell ghi log) · …/support/adherence · …/support/turn/0 (lỗi 4 trường).
// Không PATCH, không POST, không gửi tin, không tạo việc. KHÔNG in nội dung tin: chỉ đếm, mã TCA, đường đi. Payload đã che phải: không số điện thoại, không URL, không 64-hex, không email.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /context?tab=support → (tuỳ chọn) chọn doanh nghiệp, nhập số / tên khách, bấm Tìm, bấm một cuộc trò chuyện và một lượt
// → DevTools > Console → dán toàn bộ file → Enter. URL tuỳ chọn: &tenant=<id>&q=<số>&account=<số>&thread=<id>&turn=<id> (kiểm thêm DOM dòng thời gian + chi tiết lượt);
// &view=adherence để kiểm DOM tab Chấm điểm. Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__turnContextSupportSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/turn-context-support-selfcheck.js";
  const report = [];
  const add = (check, pass, detail) => report.push({ check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "").slice(0, 160) });
  async function get(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) { /* non-JSON */ }
      return { status: r.status, json, text };
    } catch (e) {
      return { status: 0, json: null, text: "" };
    }
  }
  const HAS_URL = /https?:\/\//i;
  const HAS_HASH = /\b[a-f0-9]{64}\b/i;
  const HAS_PHONE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
  const HAS_EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/;
  const leak = (text) => [HAS_PHONE.test(text) && "SĐT", HAS_URL.test(text) && "URL", HAS_HASH.test(text) && "64-hex", HAS_EMAIL.test(text) && "email"].filter(Boolean);
  const has4 = (e) => !!(e && e.error && e.error.code && e.error.message && e.error.hint && e.error.help_code);
  const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); const s = p.toString(); return s ? `?${s}` : ""; };

  const u = new URL(location.href);
  const sp = (k) => u.searchParams.get(k) || "";

  // 0. đăng nhập
  const scope = await get("/api/tuning/context/scope");
  if (scope.status === 401) {
    add("0. Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
    console.table(report);
    return;
  }
  add("0. GET …/context/scope 200", scope.status === 200, `HTTP ${scope.status}`);

  // 1. DOM
  const onPage = /^\/(?:tuning\/)?context\/?$/.test(location.pathname); // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — /context (new) or /tuning/context (old redirect)
  if (!onPage) add("1. DOM tab Tra lượt", null, "không ở trang /context — mở /context?tab=support rồi chạy lại");
  else {
    add("1. Có tab tc-tab-support", !!document.querySelector('[data-testid="tc-tab-support"]'), "");
    if (sp("tab") !== "support") add("2. Vùng tc-support", null, "URL chưa có ?tab=support — bấm tab Tra lượt rồi chạy lại");
    else {
      const view = sp("view");
      const ids = ["tc-support", view === "adherence" ? "tc-adherence" : "tc-support-search"];
      if (view !== "adherence" && sp("thread") && sp("account")) ids.push("tc-support-timeline");
      if (view !== "adherence" && Number(sp("turn")) > 0) ids.push("tc-support-turn", "tc-support-copy");
      const found = ids.map((t) => [t, !!document.querySelector(`[data-testid="${t}"]`)]);
      add("2. data-testid theo URL (R-ROUTE)", found.every(([, ok]) => ok), found.map(([t, ok]) => `${t}:${ok ? "✓" : "✗"}`).join(" "));
    }
  }

  // 3. search
  const tenants = (scope.json && scope.json.tenants) || [];
  const tenant = sp("tenant") || (tenants[0] ? String(tenants[0].tenant_id) : "");
  const s = await get(`/api/tuning/context/support/search${qs({ tenant, q: sp("q"), fail: sp("fail") })}`);
  if (s.status === 404 && !has4(s.json)) add("3. GET …/support/search", null, "404 — route S132-S4 chưa lên cell");
  else {
    const conv = (s.json && s.json.conversations) || [];
    // [2026-10-24 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — chạy thật trên VPS: route trả thread_ref mờ (doc 35 X2), không thread_id; bản kiểm tra cũ đòi thread_id nên ô 3 FAIL và ô 5–8 SKIP
    const shapeOk = conv.every((c) => "account_id" in c && "account_label" in c && "thread_ref" in c && "thread_label" in c && typeof c.turns === "number" && typeof c.failed_turns === "number" && "last_at" in c);
    add("3. GET …/support/search 200 · conversations[] đủ trường · retention_h", s.status === 200 && Array.isArray(conv) && shapeOk && typeof (s.json || {}).retention_h === "number", `HTTP ${s.status} n=${conv.length} retention=${s.json && s.json.retention_h}h`);
    const lk = leak(s.text);
    add("4. search không lộ SĐT / URL / 64-hex / email", s.status === 200 ? lk.length === 0 : null, lk.join(", "));

    // 5. thread
    const acc = sp("account") || (conv[0] && conv[0].account_id) || "";
    const thread = sp("thread") || (conv[0] && conv[0].thread_ref) || "";
    if (!acc || !thread) {
      add("5. GET …/support/thread", null, "chưa có cuộc trò chuyện khớp — chọn doanh nghiệp / số có lượt trong 24 giờ rồi chạy lại");
      add("6. timeline không lộ SĐT / URL / 64-hex / email", null, "chưa có cuộc trò chuyện");
      add("7. GET …/support/turn/<id> bốn khối + mã ca", null, "chưa có lượt");
      add("8. chi tiết lượt đã che (không ?full=1)", null, "chưa có lượt");
    } else {
      const t = await get(`/api/tuning/context/support/thread${qs({ tenant, account: acc, thread })}`);
      const items = (t.json && t.json.items) || [];
      const need = ["turn_id", "at", "user_excerpt", "intent", "tc", "tools", "reply_excerpt", "adherence"];
      const miss = items[0] ? need.filter((k) => !(k in items[0])) : [];
      const exOk = items.every((i) => (i.user_excerpt === null || i.user_excerpt.length <= 80) && (i.reply_excerpt === null || i.reply_excerpt.length <= 80));
      add("5. GET …/support/thread 200 · items đủ trường · trích ≤ 80 ký tự", t.status === 200 && miss.length === 0 && exOk, `HTTP ${t.status} n=${items.length}${miss.length ? ` thiếu: ${miss.join(",")}` : ""}`);
      const lt = leak(t.text);
      add("6. timeline không lộ SĐT / URL / 64-hex / email", t.status === 200 ? lt.length === 0 : null, lt.join(", "));
      const turnId = Number(sp("turn")) || (items.length ? items[items.length - 1].turn_id : 0);
      if (!turnId) {
        add("7. GET …/support/turn/<id> bốn khối + mã ca", null, "cuộc trò chuyện không còn lượt có chẩn đoán");
        add("8. chi tiết lượt đã che (không ?full=1)", null, "chưa có lượt");
      } else {
        const d = await get(`/api/tuning/context/support/turn/${encodeURIComponent(turnId)}${qs({ tenant })}`);
        const j = d.json || {};
        if (d.status === 404 && has4(j)) add("7. GET …/support/turn/<id> bốn khối + mã ca", null, `${j.error.code} (lỗi 4 trường đủ) — chẩn đoán đã hết hạn giữ`);
        else {
          const blocks = j.saw && j.did && j.said && j.score && Array.isArray(j.did.tools) && j.score.checks;
          const snapOk = j.saw && (j.saw.snapshot !== null || typeof j.saw.rebuild_hint === "string");
          const caseOk = typeof j.case_code === "string" && /^turn=\d+;tenant=\d+;account=[^;]+;at=[^;]+;fail=/.test(j.case_code);
          add("7. GET …/support/turn/<id> bốn khối + mã ca", d.status === 200 && !!blocks && !!snapOk && caseOk, `HTTP ${d.status} score=${j.score && j.score.score} fail=${j.score && (j.score.fail_codes || []).join("|")} snapshot=${j.saw && j.saw.snapshot ? "có" : "không"}`);
          const ld = leak(d.text);
          add("8. chi tiết lượt đã che (không ?full=1)", d.status === 200 ? ld.length === 0 && j.said && j.said.full === false : null, ld.join(", "));
        }
      }
    }
  }

  // 9. adherence
  const a = await get(`/api/tuning/context/support/adherence${qs({ tenant, days: "7" })}`);
  if (a.status === 404 && !has4(a.json)) add("9. GET …/support/adherence", null, "404 — route chưa lên");
  else {
    const j = a.json || {};
    const ok = a.status === 200 && j.summary && typeof j.summary.turns === "number" && Array.isArray(j.checks) && j.checks.length === 8 && Array.isArray(j.series) && Array.isArray(j.by_account);
    add("9. GET …/support/adherence 200 · summary · 8 TCA · chuỗi ngày · theo số", !!ok, `HTTP ${a.status} turns=${j.summary && j.summary.turns} rate=${j.summary && j.summary.rate}`);
    const la = leak(a.text);
    add("10. adherence không lộ SĐT / URL / 64-hex / email", a.status === 200 ? la.length === 0 : null, la.join(", "));
  }

  // 11. lỗi theo R-ERROR-UX
  const bad = await get("/api/tuning/context/support/turn/0");
  add("11. Lỗi có đủ code · message · hint · help_code", bad.status === 400 ? has4(bad.json) : null, `HTTP ${bad.status}`);

  const failed = report.filter((r) => r.status === "FAIL").length;
  const skipped = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  const line = `[claude-handoff] phase=PHASE-0.132 task=S132-S4 surface=dashboard-cell/tuning/context?tab=support view=${sp("view") || "trace"} layout=${window.innerWidth <= 760 ? "phone" : "desktop"} artifact=${ARTIFACT} failed=${failed} skipped=${skipped}`;
  console.log(line);
  window.__turnContextSupportSelfcheck = { report, line, artifact: ARTIFACT };
})();
