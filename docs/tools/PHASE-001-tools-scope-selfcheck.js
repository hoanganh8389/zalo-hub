// PHASE-001-tools-scope-selfcheck.js — PHASE-001 S001-14 A10: trang /tools của dashboard cell — tab Zalo / Kênh khác, cột Chủ · Khách · Nhóm, Quản lý nhóm + Trợ lý nhóm.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 A10 — read-only browser evidence (cookie phiên dashboard, fetch same-origin).
//
// CHỈ GỌI GET: /api/tools, /api/accounts. KHÔNG bấm công tắc, KHÔNG PATCH, không ghi gì. Không in token / PII: chỉ đếm, khoá tool, ngữ cảnh.
// Cách dùng: đăng nhập dashboard zalo-hub → mở /tools (thử cả /tools?tab=other) → DevTools > Console → dán cả tệp → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo đầy đủ: window.__toolsScopeSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/PHASE-001-tools-scope-selfcheck.js";
  const CTX = ["zalo.owner", "zalo.customer", "zalo.group", "channel.customer"];
  const report = [];
  const add = (group, check, pass, detail) => report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "").slice(0, 160) });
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

  // 1. API /api/tools — mỗi tool có ô của 4 ngữ cảnh + bậc
  const t = await call("/api/tools");
  const items = Array.isArray(t.json?.items) ? t.json.items : [];
  add("api", "GET /api/tools trả 200 + danh sách", t.status === 200 && items.length > 0, `HTTP ${t.status} · ${items.length} tool`);
  const withCtx = items.filter((x) => x.contexts && CTX.every((c) => ["ok", "na", "owner_only"].includes(x.contexts[c])));
  add("api", "Mọi tool có contexts đủ 4 ngữ cảnh (ok · na · owner_only)", items.length > 0 ? withCtx.length === items.length : null, `${withCtx.length}/${items.length}`);
  add("api", "Có trường risk (R0–R3 hoặc null)", items.length > 0 ? items.every((x) => x.risk === null || /^R[0-3]$/.test(x.risk ?? "")) : null, `${items.filter((x) => x.risk).length} tool có bậc`);
  const by = new Map(items.map((x) => [x.key, x]));
  const kick = by.get("kick_member");
  add("api", "kick_member: Nhóm = ok, Khách Zalo = — (không áp dụng)", kick ? kick.contexts?.["zalo.group"] === "ok" && kick.contexts?.["zalo.customer"] === "na" : null, kick ? JSON.stringify(kick.contexts) : "không có tool");
  const po = by.get("place_order");
  add("api", "place_order: chỉ Kênh khác", po ? po.contexts?.["channel.customer"] === "ok" && po.contexts?.["zalo.customer"] === "na" : null, po ? JSON.stringify(po.contexts) : "không có tool");
  const nr = by.get("notebook_remember");
  add("api", "notebook_remember: Khách Zalo = 🔒 chỉ chủ", nr ? nr.contexts?.["zalo.customer"] === "owner_only" : null, nr ? nr.contexts?.["zalo.customer"] : "không có tool");

  // 2. Danh sách tắt của các số — mục có tiền tố phải thuộc 4 ngữ cảnh + tool có thật
  const a = await call("/api/accounts");
  const accs = Array.isArray(a.json?.items) ? a.json.items : [];
  let bad = 0, scoped = 0;
  for (const acc of accs) for (const e of acc.disabledTools ?? []) {
    const i = e.indexOf(":");
    if (i < 0) { if (!by.has(e)) bad++; continue; }
    scoped++;
    if (!CTX.includes(e.slice(0, i)) || !by.has(e.slice(i + 1))) bad++;
  }
  add("data", "Mục tắt của các số hợp lệ (trần hoặc <ngữ cảnh>:<tool>)", accs.length ? bad === 0 : null, `${accs.length} số · ${scoped} mục theo ngữ cảnh · ${bad} mục lạ`);

  // 3. Giao diện đang mở
  const m = document.querySelector('[data-testid="tools-scope-matrix"]');
  const urlTab = new URL(location.href).searchParams.get("tab") === "other" ? "other" : "zalo";
  if (!m) {
    add("ui", "Có ma trận công tắc", location.pathname.endsWith("/tools") ? false : null, location.pathname.endsWith("/tools") ? "không thấy (đang ở kiểu xem khác?)" : "không ở trang /tools");
  } else {
    add("ui", "Có ma trận công tắc", true, `tab=${m.getAttribute("data-tab")}`);
    add("ui", "Tab khớp URL (?tab=, F5 giữ)", m.getAttribute("data-tab") === urlTab, `URL ${urlTab} · màn ${m.getAttribute("data-tab")}`);
    const ths = m.querySelectorAll("thead th").length - 2;
    add("ui", "Số cột ngữ cảnh đúng tab (Zalo 3 · Kênh khác 1)", ths === (urlTab === "zalo" ? 3 : 1), `${ths} cột`);
    const ga = m.querySelector('[data-section="__group_admin"]');
    const gs = m.querySelector('[data-section="__group_assist"]');
    add("ui", "Zalo: có nhóm Quản lý nhóm + Trợ lý nhóm", urlTab === "zalo" ? !!ga && !!gs : null, urlTab === "zalo" ? `${ga ? "có" : "thiếu"} quản lý · ${gs ? "có" : "thiếu"} trợ lý` : "tab Kênh khác");
    const cells = [...m.querySelectorAll("td[data-cell]")];
    const cnt = (v) => cells.filter((c) => c.getAttribute("data-cell") === v).length;
    add("ui", "Ô: bật/tắt · 🔒 chỉ chủ · — đếm được", cells.length > 0, `ok ${cnt("ok")} · chỉ chủ ${cnt("owner_only")} · — ${cnt("na")}`);
    add("ui", "Không có thay đổi chưa lưu treo", !document.querySelector('[data-testid="tools-dirty-bar"]'), document.querySelector('[data-testid="tools-dirty-bar"]') ? "đang có ô đánh dấu chưa lưu" : "sạch");
  }

  const failed = report.filter((r) => r.status === "FAIL").length;
  const skipped = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  console.log(`[claude-handoff] phase=PHASE-001 task=S001-14 surface=/tools tab=${urlTab} artifact=${ARTIFACT} failed=${failed} skipped=${skipped}`);
  window.__toolsScopeSelfcheck = { artifact: ARTIFACT, report, failed, skipped };
})();
