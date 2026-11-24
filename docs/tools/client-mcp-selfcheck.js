// client-mcp-selfcheck.js - PHASE-0.94 S94-C1…C9 + S94-MEM-10: trang "Client & MCP", bước mới của Trace agent và trang Memory theo cây.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-08 11:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C9 — read-only browser evidence, kiểu dashboard-tree-selfcheck.js: cookie phiên
// dashboard, fetch same-origin, 401 = chưa đăng nhập / chạy sai chỗ (không phải lỗi của trang).
//
// CHỈ GỌI GET + một POST không ghi gì:
//   GET /api/client-mcp, /api/client-mcp/:tenant, …/tools?principal=owner|guest, …/packs, …/scenarios, …/log
//   GET /api/memories/summary, /api/memories/tenants, /api/memories/channels?tenantId=
//   POST …/dry-run (chỉ đọc gói, không gọi model, không ghi gì - cùng hàm với /wp/scenario/dry-run)
// KHÔNG gọi …/pull, …/tools/call-test, KHÔNG gọi tools/list mới (không ?refresh=1). KHÔNG in nội dung: chỉ đếm, nhãn, mã.
// Giao diện: đọc các thuộc tính data-client-mcp-* / data-memory-* của trang đang mở.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /client-mcp (hoặc /client-mcp/<id>, /trace, /memory) → DevTools > Console → dán file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__clientMcpSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/client-mcp-selfcheck.js";
  const report = [];
  const add = (group, check, pass, detail) => report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function call(path, body) {
    const t0 = performance.now();
    try {
      const r = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin", cache: "no-store" });
      let json = null;
      try { json = await r.json(); } catch (e) { /* non-JSON */ }
      return { status: r.status, json, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return { status: 0, json: null, ms: 0 };
    }
  }
  const HEX64 = /[0-9a-f]{64}/i;
  const WOULD = ["run", "ask_inputs", "confirm_then_run", "explain_not_configured", "ask_channel", "confirm_channel", "no_channel_scenario", "no_match_chat"];

  // ── S94-C1 danh sách ──
  const list = await call("/api/client-mcp");
  if (list.status === 401) {
    add("auth", "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
  } else {
    const totals = list.json?.totals || {};
    const clients = list.json?.clients || [];
    add("list", "GET /api/client-mcp trả 200", list.status === 200, `${list.status} · ${list.ms} ms`);
    add("list", "Ô tổng đủ 11 khoá (doc 50 §3)", ["clients", "numbers", "mcp_5m", "failures_5m", "timeouts_5m", "packs", "pack_bytes", "pack_cap", "scenarios", "not_configured", "attention"].every((k) => typeof totals[k] === "number"), Object.keys(totals).join(","));
    add("list", "Mọi client có khoá k-<id> (R-CLIENT-TREE)", clients.every((c) => /^k-\d+$/.test(c.client?.key || "")), `${clients.length} client`);
    add("list", "Không lộ user_hash 64 hex", !HEX64.test(JSON.stringify(list.json)), "");
    add("list", "Đếm 'Cần xem' khớp số client có attention", totals.attention === clients.filter((c) => (c.attention || []).length > 0).length, `${totals.attention}`);

    // ── S94-C2…C7 chi tiết của client đầu tiên có số ──
    const first = clients.find((c) => (c.numbers || []).length > 0);
    if (!first) add("detail", "Có client có số để kiểm chi tiết", null, "chưa có dữ liệu");
    else {
      const id = first.tenant_id;
      const acc = encodeURIComponent(first.numbers[0].account_id);
      const det = await call(`/api/client-mcp/${id}?account_id=${acc}`);
      add("detail", "GET chi tiết trả 200 + 5 nhóm ô tổng", det.status === 200 && ["mcp", "tools", "packs", "scenarios", "matches_24h"].every((k) => det.json?.totals?.[k]), `${det.ms} ms`);
      add("detail", "Không lộ user_hash", !HEX64.test(JSON.stringify(det.json)), "");
      const owner = await call(`/api/client-mcp/${id}/tools?account_id=${acc}&principal=owner`);
      const guest = await call(`/api/client-mcp/${id}/tools?account_id=${acc}&principal=guest`);
      const ot = owner.json?.tools || [];
      const gt = guest.json?.tools || [];
      add("tools", "tools (chủ) trả 200", owner.status === 200, `${ot.length} tool · ok=${owner.json?.ok}`);
      add("tools", "Tool hệ thống không bao giờ 'Gọi thử'", ot.filter((t) => t.visible === "system").every((t) => !t.can_test), ot.filter((t) => t.visible === "system").map((t) => t.name).join(","));
      add("tools", "Tool ghi không bao giờ 'Gọi thử'", ot.filter((t) => t.kind === "write").every((t) => !t.can_test), "");
      add("tools", "Khách vãng lai: không tool hệ thống, ⊆ danh sách cho khách", gt.every((t) => t.visible !== "system" && /^(knowledge\.(search|get_passage|list_notebooks)|automation\.(list_scenarios|run_scenario))$/.test(t.name)), gt.map((t) => t.name).join(","));
      const packs = await call(`/api/client-mcp/${id}/packs?account_id=${acc}`);
      add("packs", "packs trả 200 + cap_bytes > 0", packs.status === 200 && packs.json?.cap_bytes > 0, `${(packs.json?.items || []).length} gói`);
      add("packs", "Không lộ user_hash trong gói", !HEX64.test(JSON.stringify(packs.json)), "");
      const sc = await call(`/api/client-mcp/${id}/scenarios?account_id=${acc}`);
      add("scenarios", "scenarios trả 200", sc.status === 200, `${(sc.json?.items || []).length} kịch bản · site_newer=${sc.json?.site_newer}`);
      add("scenarios", "status ∈ usable|not_configured", (sc.json?.items || []).every((i) => i.status === "usable" || i.status === "not_configured"), "");
      const dr = await call(`/api/client-mcp/${id}/dry-run`, { account_id: first.numbers[0].account_id, text: "đăng web chủ đề về dinh dưỡng đặc biệt cho người bệnh gout nhé", role: "owner" });
      add("try", "dry-run trả 200 + would hợp lệ", dr.status === 200 && WOULD.includes(dr.json?.would), `${dr.json?.would} · ${dr.ms} ms`);
      add("try", "dry-run cùng hình /wp/scenario/dry-run", dr.json && ["pack", "publish_intent", "channels", "matches", "would", "asks", "hint_block", "say"].every((k) => k in dr.json), "");
      const log = await call(`/api/client-mcp/${id}/log?account_id=${acc}&limit=50`);
      const rows = log.json?.items || [];
      add("log", "log trả 200, mới nhất trước", log.status === 200 && rows.every((r, i) => i === 0 || rows[i - 1].at >= r.at), `${rows.length} dòng`);
      add("log", "Không lộ text_hash", !JSON.stringify(log.json || {}).includes("text_hash"), "");
    }
  }

  // ── S94-MEM-10 Memory theo cây ──
  const ms = await call("/api/memories/summary");
  if (ms.status === 200) {
    add("memory", "summary có mốc 5 % + trần từng tầng", ms.json?.guidePercent === 5 && ms.json?.maxChars?.client === 600, `ladder=${ms.json?.ladder?.rows}`);
    const mt = await call("/api/memories/tenants");
    const t0 = (mt.json?.items || [])[0];
    add("memory", "tenants trả 200", mt.status === 200, `${(mt.json?.items || []).length} client`);
    if (t0) {
      const mc = await call(`/api/memories/channels?tenantId=${t0.tenantId}`);
      add("memory", "channels gom theo nhóm nền tảng, có 5 tầng", mc.status === 200 && (mc.json?.groups || []).every((g) => g.channels.every((c) => ["client", "channel", "group", "thread", "person"].every((s) => c.levels?.[s]))), "");
    }
  } else add("memory", "summary", ms.status === 401 ? false : null, ms.status);

  // ── giao diện (trang đang mở) ──
  const path = location.pathname;
  const q = (s) => document.querySelectorAll(s);
  add("ui", "Sidebar có mục Client & MCP", !!document.querySelector('a[href="/client-mcp"]'), "");
  if (path === "/client-mcp") {
    add("ui", "5 ô tổng", q("[data-client-mcp-tiles=list] [data-client-mcp-tile]").length === 5, q("[data-client-mcp-tile]").length);
    add("ui", "Chip lọc có 4 nút", q("[data-client-mcp-chips=list] button").length === 4, "");
    add("ui", "Mỗi dòng client có nút Mở", q("[data-client-mcp-row]").length === q("[data-client-mcp-open]").length, q("[data-client-mcp-row]").length);
  } else if (path.startsWith("/client-mcp/")) {
    add("ui", "5 ô tổng chi tiết", q("[data-client-mcp-tiles=detail] [data-client-mcp-tile]").length === 5, "");
    add("ui", "5 tab", q("[data-client-mcp-tabbtn]").length === 5, [...q("[data-client-mcp-tabbtn]")].map((b) => b.dataset.clientMcpTabbtn).join(","));
    add("ui", "Không nút 'Gọi thử' trên tool ghi/hệ thống", [...q("[data-client-mcp-tool]")].every((tr) => (tr.dataset.clientMcpKind === "read" && tr.dataset.clientMcpVisible === "model") || !tr.querySelector("[data-client-mcp-action=call-test]")), q("[data-client-mcp-tool]").length);
  } else if (path.startsWith("/trace")) {
    add("ui", "Bước Gợi ý kịch bản (nếu lượt đang mở có)", q("[data-client-mcp-trace]").length > 0 ? true : null, q("[data-client-mcp-trace]").length);
  } else if (path.startsWith("/memory")) {
    add("ui", "Tab Theo cây + Fact đã ghi nhớ", q("[data-memory-tab]").length === 2, "");
  } else add("ui", "Mở /client-mcp, /client-mcp/<id>, /trace hoặc /memory để kiểm giao diện", null, path);

  console.table(report);
  const fail = report.filter((r) => r.status === "FAIL").length;
  const pass = report.filter((r) => r.status === "PASS").length;
  const skip = report.filter((r) => r.status === "SKIP").length;
  window.__clientMcpSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), pass, fail, skip, report };
  console.log(`[claude-handoff] ${ARTIFACT} PASS=${pass} FAIL=${fail} SKIP=${skip}`);
})();
