// turn-context-selfcheck.js - PHASE-0.132 S132-C4 / T132-08: trang /tuning/context của dashboard zalo-hub ("Ngữ cảnh & Trí nhớ": Cấu hình · Inspector · Kiểm thử).
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] Read-only browser evidence, gộp từ bản W0 core/channel-gateway/docs/PHASE-0.132-TURN-CONTEXT-XML/tools/turn-context-selfcheck.js,
// khớp route + data-testid thật (src/server/routes/turn-context-routes.ts, web/src/pages/turn-context-*.tsx). Xác thực bằng cookie phiên dashboard, fetch same-origin.
//
// CHỈ GỌI GET: /api/tuning (nhóm `context`) · /api/tuning/context/scope · /api/tuning/context/config · /api/tuning/context/turns?…&limit=5 · /api/tuning/context/turns/<id>.
// GET turns/<id> TÁI DỰNG XML ở chế độ chỉ đọc (không tool, không tin, không việc, không ghi meta — đã có test route đếm trước/sau). KHÔNG gọi PATCH config, KHÔNG gọi
// POST preview / eval. KHÔNG in nội dung tin: chỉ đếm, mã TL-/JB-, đường đi, cờ truncated. XML đã che phải: không số điện thoại, không URL, không 64-hex, không nội dung file.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /tuning/context → (tuỳ chọn) chọn doanh nghiệp + số ở thanh lọc ① → DevTools > Console → dán toàn bộ file → Enter.
// URL tuỳ chọn: ?tab=inspector&account=<số> để kiểm thêm DOM bảng lượt. Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__turnContextSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/turn-context-selfcheck.js";
  const report = [];
  const add = (check, pass, detail) => report.push({ check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "").slice(0, 160) });
  async function get(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      let json = null;
      try { json = await r.json(); } catch (e) { /* non-JSON */ }
      return { status: r.status, json };
    } catch (e) {
      return { status: 0, json: null };
    }
  }
  const HAS_URL = /https?:\/\//i;
  const HAS_HASH = /\b[a-f0-9]{64}\b/i;
  const HAS_PHONE = /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/;
  const has4 = (e) => !!(e && e.error && e.error.code && e.error.message && e.error.hint && e.error.help_code);

  // 0. đăng nhập + nhóm tuning `context`
  const tuning = await get("/api/tuning");
  if (tuning.status === 401) {
    add("0. Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
    console.table(report);
    return;
  }
  add("0. GET /api/tuning 200", tuning.status === 200, `HTTP ${tuning.status}`);
  const KEYS = ["TURN_CONTEXT_ENABLED", "TURN_CONTEXT_MAX_RECENT", "TURN_CONTEXT_PRESERVE_LATEST", "TURN_CONTEXT_TOKEN_BUDGET", "TURN_CONTEXT_JOB_LIMIT", "TURN_CONTEXT_INCLUDE_JOBS", "TURN_CONTEXT_DIAG_RETENTION_H", "TURN_CONTEXT_DIAG_REDACT"];
  const defs = (tuning.json && tuning.json.defs) || {};
  add("1. Nhóm tuning `context` có 8 khoá, DIAG_REDACT chỉ đọc (S132-B8)", KEYS.every((k) => defs[k] && defs[k].group === "context") && !!(defs.TURN_CONTEXT_DIAG_REDACT || {}).readOnly, `${KEYS.filter((k) => defs[k]).length}/8`);

  // 2. cấu hình hiệu lực
  const u = new URL(location.href);
  const accQ = u.searchParams.get("account") || "";
  const cfg = await get(`/api/tuning/context/config${accQ ? `?account=${encodeURIComponent(accQ)}` : ""}`);
  if (cfg.status === 404) add("2. GET …/context/config", null, "404 — gói W2 (route) chưa lên cell");
  else {
    const items = (cfg.json && cfg.json.items) || [];
    const okSrc = items.every((i) => i.source === "tenant default" || i.source === "number override");
    add("2. GET …/context/config 200 · 8 khoá · nguồn mỗi khoá · file chỉ là mã", cfg.status === 200 && items.length === 8 && okSrc && cfg.json.invariants && cfg.json.invariants.include_file_content === false, `HTTP ${cfg.status} scope=${cfg.json && cfg.json.scope} n=${items.length}`);
  }

  // 3. DOM (3 tab, URL state)
  const onPage = /^\/(?:tuning\/)?context\/?$/.test(location.pathname); // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — /context (new) or /tuning/context (old redirect)
  if (!onPage) add("3. DOM /tuning/context", null, "không ở trang /context (hoặc /tuning/context cũ) — mở trang rồi chạy lại");
  else {
    const tabs = ["tc-tab-config", "tc-tab-inspector", "tc-tab-tests"].map((t) => [t, !!document.querySelector(`[data-testid="${t}"]`)]);
    add("3. Ba tab (tc-tab-config · tc-tab-inspector · tc-tab-tests)", tabs.every(([, ok]) => ok), tabs.map(([t, ok]) => `${t}:${ok ? "✓" : "✗"}`).join(" "));
    const tab = u.searchParams.get("tab") || "config";
    const want = { config: "tc-config", inspector: "tc-turns", tests: "tc-eval" }[tab];
    add(`4. Vùng của tab đang mở (${want})`, want ? !!document.querySelector(`[data-testid="${want}"]`) : null, `tab=${tab}`);
    add("5. Tab + bộ lọc trong URL (R-ROUTE)", u.searchParams.has("tab") ? true : null, u.searchParams.has("tab") ? `tab=${u.searchParams.get("tab")} tenant=${u.searchParams.has("tenant") ? "có" : "—"} account=${accQ ? "có" : "—"} thread=${u.searchParams.has("thread") ? "có" : "—"}` : "URL chưa có ?tab= — bấm một tab rồi chạy lại");
  }

  // 6. danh sách lượt (đã che)
  const scope = await get("/api/tuning/context/scope");
  const firstAcc = accQ || ((scope.json && scope.json.tenants) || []).flatMap((t) => t.accounts).map((a) => a.account_id)[0] || "";
  const t = await get(`/api/tuning/context/turns?limit=5${firstAcc ? `&account=${encodeURIComponent(firstAcc)}` : ""}`);
  if (t.status === 404 && !(t.json && t.json.error && t.json.error.help_code)) add("6. GET …/context/turns", null, "404 — route W2 chưa lên");
  else {
    const items = (t.json && t.json.items) || [];
    add("6. GET …/context/turns 200 + items[] + đếm (0 byte file)", t.status === 200 && Array.isArray(items) && t.json.counters && t.json.counters.file_content_bytes === 0, `HTTP ${t.status} total=${t.json && t.json.total}`);
    const one = items[0];
    if (!one) {
      add("7. Chẩn đoán có đủ trường (TC-11)", null, "chưa có lượt nào mang turn_context — nhắn 1 tin 1-1 từ chủ số rồi chạy lại");
      add("8. Chi tiết + XML đã che parse được", null, "chưa có lượt");
      add("9. XML không lộ số điện thoại / URL / 64-hex / nội dung file", null, "chưa có lượt");
    } else {
      const need = ["turn_id", "built_at", "message_count", "truncated", "job_count", "ref_count", "source_checks", "token_estimate", "policy_version", "route"];
      const miss = need.filter((k) => !(k in one));
      add("7. Chẩn đoán có đủ trường (TC-11)", miss.length === 0, miss.length ? `thiếu: ${miss.join(", ")}` : `route=${one.route} msgs=${one.message_count} jobs=${one.job_count} refs=${one.ref_count}`);
      const d = await get(`/api/tuning/context/turns/${encodeURIComponent(one.turn_db_id)}`);
      const xml = (d.json && d.json.xml_redacted) || "";
      const rb = d.json && d.json.rebuild;
      if (rb && rb.ok === false) add("8. Chi tiết + XML đã che parse được", has4(rb) ? null : false, `tái dựng không được: ${rb.error && rb.error.code} (lỗi 4 trường ${has4(rb) ? "đủ" : "THIẾU"})`);
      else add("8. Chi tiết + XML đã che parse được", d.status === 200 && xml.includes("<TurnContext") && xml.includes("</TurnContext>") && rb && rb.validation && rb.validation.valid === true, `HTTP ${d.status} len=${xml.length} ${rb && rb.label ? "· nhãn tái dựng ✓" : ""}`);
      add("9. XML không lộ số điện thoại / URL / 64-hex / nội dung file", xml ? !HAS_PHONE.test(xml) && !HAS_URL.test(xml) && !HAS_HASH.test(xml) && !/<FileContent|base64,/i.test(xml) : null, "");
    }
  }

  // 10. lỗi theo R-ERROR-UX (một GET chắc chắn sai: số không tồn tại)
  const bad = await get("/api/tuning/context/config?account=__khong_co__");
  add("10. Lỗi có đủ code · message · hint · help_code", bad.status === 404 ? has4(bad.json) : null, `HTTP ${bad.status}`);

  // [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — the real-XML door asks for the admin password + pledge: never called here
  add("11. xml-real", null, "xml-real: cần mật khẩu, kiểm tay");
  const failed = report.filter((r) => r.status === "FAIL").length;
  const skipped = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  const line = `[claude-handoff] phase=PHASE-0.132 task=T132-08 surface=dashboard-cell/tuning/context tab=${u.searchParams.get("tab") || "config"} layout=${window.innerWidth <= 760 ? "phone" : "desktop"} artifact=${ARTIFACT} failed=${failed} skipped=${skipped}`;
  console.log(line);
  window.__turnContextSelfcheck = { report, line, artifact: ARTIFACT };
})();
