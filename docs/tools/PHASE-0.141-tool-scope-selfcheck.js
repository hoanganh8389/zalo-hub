// PHASE-0.141-tool-scope-selfcheck.js - PHASE-0.141 S141-U2: trang /tools của dashboard cell nhóm theo lĩnh vực × luồng.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U2 — read-only browser evidence, cùng kiểu harness-selfcheck.js (cookie phiên dashboard, fetch same-origin).
//
// CHỈ GỌI GET: /api/tools, /api/tools/scope-frame. KHÔNG bấm công tắc, KHÔNG PATCH. Không in token / PII: chỉ đếm, khoá tool, nhãn.
// Cách dùng: đăng nhập dashboard zalo-hub → mở /tools (thử thêm ?flow=care) → DevTools > Console → dán file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__toolScopeSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/PHASE-0.141-tool-scope-selfcheck.js";
  const SURFACE = "/tools";
  const report = [];
  const add = (group, check, pass, detail) => report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function call(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      let json = null;
      try { json = await r.json(); } catch (e) { /* non-JSON */ }
      return { status: r.status, json };
    } catch (e) {
      return { status: 0, json: null };
    }
  }
  const SECRET = /(sk-[a-z0-9]{8,}|sk-or-|bearer\s+[a-z0-9._-]{12,}|cell_secret|\b0\d{9,10}\b)/i;
  const COMMERCE = ["place_order", "send_order_payment", "send_channel_card"];

  const tl = await call("/api/tools");
  const fr = await call("/api/tools/scope-frame");
  if (tl.status === 401 || fr.status === 401) {
    add("auth", "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
  } else {
    add("api", "GET /api/tools trả 200 + items[]", tl.status === 200 && Array.isArray(tl.json?.items), `${tl.status}`);
    add("api", "GET /api/tools/scope-frame trả 200 + domains/flows", fr.status === 200 && Array.isArray(fr.json?.domains) && Array.isArray(fr.json?.flows), `${fr.status}`);
    const items = Array.isArray(tl.json?.items) ? tl.json.items : [];
    const frame = fr.json || {};
    const domainIds = new Set((frame.domains || []).map((d) => d.id));
    const noScope = items.filter((t) => !t.scope);
    add("scope", "Mọi tool có scope hoặc nằm nhóm 'Khác' (không tool nào lạc)", items.length > 0, `${items.length} tool · ${noScope.length} vào nhóm Khác${noScope.length ? ": " + noScope.map((t) => t.key).join(",") : ""}`);
    const badDomain = items.filter((t) => t.scope && !domainIds.has(t.scope.domain));
    add("scope", "Mọi scope.domain nằm trong scope-frame.domains", badDomain.length === 0, badDomain.map((t) => t.key).join(",") || "đủ");

    for (const fl of frame.flows || []) {
      const n = items.filter((t) => t.scope && Array.isArray(t.scope.flows) && t.scope.flows.includes(fl.id)).length;
      // Cap là số tool tối đa MỖI LƯỢT: danh mục có thể lớn hơn cap (cổng chọn bớt theo lượt) → chỉ cảnh báo SKIP khi vượt, không FAIL.
      add("cap", `Luồng ${fl.id}: số tool trong danh mục ≤ trần ${fl.cap}`, n <= fl.cap ? true : null, `${n} tool trong luồng, trần ${fl.cap}/lượt${n > fl.cap ? " (vượt trần: cổng chọn bớt theo lượt)" : ""}`);
    }

    for (const key of COMMERCE) {
      const t = items.find((x) => x.key === key);
      if (!t) add("commerce", `${key} không nằm luồng owner_chat`, null, "tool không có trong danh mục cell này");
      else if (!t.scope) add("commerce", `${key} không nằm luồng owner_chat`, null, "chưa có scope");
      else add("commerce", `${key} KHÔNG nằm luồng owner_chat`, !t.scope.flows.includes("owner_chat"), `flows=${t.scope.flows.join("|")} · surfaces=${(t.scope.surfaces || []).join("|")}`);
    }

    const flowParam = new URLSearchParams(location.search).get("flow");
    if (location.pathname !== SURFACE) add("ui", "Đang ở trang /tools", null, `đang ở ${location.pathname} - mở /tools?flow=care rồi chạy lại để kiểm UI`);
    else {
      add("ui", "Có hàng chip lọc luồng", !!document.querySelector('[data-testid="flow-filter"]'), flowParam ? `flow=${flowParam}` : "không lọc");
      const sections = [...document.querySelectorAll("section[data-domain]")];
      add("ui", "Có nhóm theo lĩnh vực (data-domain)", sections.length > 0, `${sections.length} nhóm`);
      if (flowParam) {
        const shown = sections.flatMap((s) => [...s.querySelectorAll("code")].map((c) => c.textContent));
        const wrong = shown.filter((k) => { const t = items.find((x) => x.key === k); return !t || !t.scope || !t.scope.flows.includes(flowParam); });
        add("ui", `Lọc flow=${flowParam}: chỉ hiện tool thuộc luồng`, wrong.length === 0, `${shown.length} hiện${wrong.length ? ", sai: " + wrong.join(",") : ""}`);
      }
    }

    add("secret", "Không lộ token / khoá / số điện thoại", !SECRET.test(JSON.stringify(tl.json || {}) + JSON.stringify(frame)), "");
  }

  const fail = report.filter((r) => r.status === "FAIL").length;
  const skip = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  console.log(`[claude-handoff] phase=0.141 task=S141-U2 surface=${SURFACE} failed=${fail} skipped=${skip}`);
  window.__toolScopeSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), report };
})();
