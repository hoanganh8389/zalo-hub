// dashboard-tree-selfcheck.js - PHASE-0.91 SS-E3 + SP-E2 (R-CLIENT-TREE): trang Sessions và Lịch hẹn của dashboard zalo-hub.
// [2026-10-05 Claude Opus 5.5] Read-only browser evidence, kiểu platform-media-selfcheck.js: xác thực bằng cookie phiên
// của dashboard (/api/auth/*), fetch same-origin, 401 = chưa đăng nhập / chạy sai chỗ (không phải lỗi của trang).
//
// CHỈ GỌI GET:
//   /api/sessions/summary, /api/sessions/tenants, /api/sessions/channels?tenant=…, /api/sessions?tenant=…&channel=…
//   /api/schedule/summary, /api/schedule/tenants, /api/schedule/channels?tenant=…, /api/schedule?tenant=…&channel=…
// KHÔNG bao giờ gọi POST/PATCH/DELETE (bật/tắt bot, tắt lịch của kênh, chạy thử…).
// KHÔNG in nội dung: chỉ đếm, nhãn client/kênh và cờ `redacted`.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở trang bất kỳ → DevTools > Console → dán toàn bộ file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__dashboardTreeSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/dashboard-tree-selfcheck.js";
  const report = [];
  const add = (group, check, pass, detail) => report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function get(path) {
    const t0 = performance.now();
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      let json = null;
      try { json = await r.json(); } catch (e) { /* non-JSON */ }
      return { status: r.status, json, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return { status: 0, json: null, ms: 0 };
    }
  }
  const GROUPS = ["zalo", "facebook", "web", "zalo_oa", "tiktok_shop", "shopee", "other"];

  for (const page of ["sessions", "schedule"]) {
    const base = `/api/${page}`;
    const sum = await get(`${base}/summary`);
    if (sum.status === 401) {
      add(page, "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
      continue;
    }
    add(page, "summary trả 200", sum.status === 200, `${sum.status} · ${sum.ms} ms`);
    add(page, "summary < 1000 ms (có bộ đệm 15-30 s, lần 2 gần 0 ms)", sum.ms < 1000, `${sum.ms} ms`);
    if (page === "schedule" && sum.json) add(page, "load24h có đúng 24 cột", Array.isArray(sum.json.load24h) && sum.json.load24h.length === 24, sum.json.load24h?.length);
    if (page === "sessions" && sum.json) add(page, "byGroup chỉ dùng nhóm nền tảng R-CT-3", Object.keys(sum.json.byGroup || {}).every((g) => GROUPS.includes(g)), Object.keys(sum.json.byGroup || {}).join(","));

    const ten = await get(`${base}/tenants`);
    const items = ten.json?.items || [];
    add(page, "tenants trả 200 + mảng", ten.status === 200 && Array.isArray(items), `${items.length} client · ${ten.ms} ms`);
    add(page, "Mọi client có nhãn domain + khoá (R-CT-2)", items.every((t) => t.client && /^(k-\d+|cell)$/.test(t.client.key)), items.slice(0, 3).map((t) => t.client?.label).join(" | "));
    const first = items.find((t) => t.tenantId > 0) || items[0];
    if (!first) {
      add(page, "Có client để kiểm tầng dưới", null, "chưa có dữ liệu");
      continue;
    }
    const ch = await get(`${base}/channels?tenant=${first.tenantId}`);
    const groups = ch.json?.groups || [];
    add(page, "channels gom theo nhóm nền tảng", ch.status === 200 && groups.every((g) => GROUPS.includes(g.group) && Array.isArray(g.channels)), groups.map((g) => `${g.group}:${g.channels.length}`).join(" "));
    add(page, "Mọi kênh có nhãn (số / page / site)", groups.every((g) => g.channels.every((c) => typeof c.label === "string" && c.label.length > 0)), "");
    const fb = groups.find((g) => g.group === "facebook");
    if (fb) add(page, "Messenger + bình luận của một page là MỘT kênh", new Set(fb.channels.map((c) => c.channelRef)).size === fb.channels.length, fb.channels.length);
    const c0 = groups[0]?.channels[0];
    if (!c0) continue;
    const list = await get(`${base}?tenant=${first.tenantId}&channel=${encodeURIComponent(c0.channelRef)}`);
    const rows = list.json?.items || [];
    add(page, "Danh sách của một kênh trả 200", list.status === 200, `${rows.length} dòng · ${list.ms} ms`);
    if (first.tenantId > 0 && rows.length) {
      add(page, "Nội dung client được ẩn (redacted)", rows.every((r) => r.redacted === true), rows.length);
      if (page === "sessions") add(page, "Nhãn session = vai + 4 ký tự cuối (Q91-21)", rows.every((r) => /^(Chủ|Người phụ trách|Khách|Nhóm khách)( · …\w{1,4})?$/.test(r.displayName)), rows[0]?.displayName);
    }
  }

  // giao diện: trang hiện tại có phải trang cây không
  const path = location.pathname;
  if (path.startsWith("/sessions") || path.startsWith("/schedule")) {
    const txt = document.body.innerText;
    add("ui", "Bảng có cột theo cây client", /Client › nền tảng › tài khoản/.test(txt), path);
  } else add("ui", "Mở /sessions hoặc /schedule để kiểm giao diện", null, path);

  console.table(report);
  const fail = report.filter((r) => r.status === "FAIL").length;
  const pass = report.filter((r) => r.status === "PASS").length;
  const skip = report.filter((r) => r.status === "SKIP").length;
  window.__dashboardTreeSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), pass, fail, skip, report };
  console.log(`[claude-handoff] ${ARTIFACT} PASS=${pass} FAIL=${fail} SKIP=${skip}`);
})();
