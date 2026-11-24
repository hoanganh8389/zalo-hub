// journal-tools-selfcheck.js - PHASE-0.131 S131-C4 / T131-07, T131-08: nhóm "Sổ ghi chép" + cửa Journal trên trang /tools của dashboard zalo-hub.
// [2026-10-24 01:23 AM Johnny Chu - Chu Hoàng Anh] Read-only browser evidence, cùng khuôn dashboard-tree-selfcheck.js: xác thực bằng cookie phiên dashboard,
// fetch same-origin; 401 = chưa đăng nhập / chạy sai chỗ (không phải lỗi của trang).
//
// CHỈ GỌI GET: /api/tools · /api/accounts · /api/tools/journal-door?account=<số đầu tiên> (KHÔNG refresh=1: refresh gọi website — chỉ chạy khi chủ bấm nút).
// KHÔNG POST/PATCH (không bật/tắt tool). KHÔNG in nội dung: chỉ đếm, key tool, trạng thái cửa.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /tools → chọn một số → DevTools > Console → dán toàn bộ file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__journalToolsSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/journal-tools-selfcheck.js";
  const report = [];
  const add = (check, pass, detail) => report.push({ check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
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

  const tools = await get("/api/tools");
  if (tools.status === 401) {
    add("0. Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
    console.table(report);
    return;
  }
  add("0. GET /api/tools 200", tools.status === 200, `HTTP ${tools.status}`);
  const items = (tools.json && tools.json.items) || [];
  const journal = items.filter((t) => t.group === "journal");
  const keys = journal.map((t) => t.key);
  add("1. Catalog có nhóm journal (≥ 5 tool)", journal.length >= 5, `${journal.length}: ${keys.join(" ")}`);
  for (const k of ["book_record", "book_void", "book_export"]) add(`2. ${k} nằm ở nhóm journal (dời khỏi Hành động)`, keys.includes(k), items.find((t) => t.key === k) ? `group=${items.find((t) => t.key === k).group}` : "không có trong catalog");
  const roles = new Set(journal.map((t) => t.journalRole).filter(Boolean));
  add("3. journalRole đủ find · get · record", ["find", "get", "record"].every((r) => roles.has(r)), [...roles].join(" "));
  add("4. Không tool journal nào thiếu group", items.every((t) => typeof t.group === "string" && t.group), "");

  // DOM (trang /tools, đã chọn số)
  const onTools = location.pathname.replace(/\/$/, "").endsWith("/tools");
  const grp = document.querySelector('[data-testid="journal-door"]');
  if (!onTools) add("5. DOM nhóm Sổ ghi chép", null, "không ở trang /tools — mở /tools và chọn một số rồi chạy lại");
  else {
    add("5. Thanh cửa site hiện (data-testid=journal-door)", !!grp, grp ? `data-state=${grp.getAttribute("data-state")}` : "chưa chọn số? (thanh chỉ hiện trong nhóm journal)");
    const rows = ["find", "get", "record", "link"].map((r) => [r, !!document.querySelector(`[data-testid="journal-row-${r}"]`)]);
    add("6. Bốn hàng Tìm · Đọc · Ghi · Nối", rows.every(([, ok]) => ok), rows.map(([r, ok]) => `${r}:${ok ? "✓" : "✗"}`).join(" "));
    const state = grp && grp.getAttribute("data-state");
    add("7. Trạng thái cửa ∈ ready|missing|old|unread", !!state && ["ready", "missing", "old", "unread"].includes(state), state || "");
  }

  // route
  const accs = await get("/api/accounts");
  const first = accs.json && Array.isArray(accs.json.items) ? accs.json.items[0] : Array.isArray(accs.json) ? accs.json[0] : null;
  const accId = first && (first.id || first.accountId);
  if (!accId) add("8. GET /api/tools/journal-door", null, "chưa có account nào");
  else {
    const d = await get(`/api/tools/journal-door?account=${encodeURIComponent(accId)}`);
    const j = d.json || {};
    add("8. GET /api/tools/journal-door 200 + 4 trường (door · say · jobs_7d · checked_at)", d.status === 200 && j.door && "say" in j && typeof j.jobs_7d === "number" && !!j.checked_at, `HTTP ${d.status} state=${j.door && j.door.state} reason=${j.door && j.door.reason} from_site=${j.door && j.door.from_site} jobs_7d=${j.jobs_7d}`);
    add("9. Cửa vắng thì có câu cố định (say) cho trợ lý", j.door ? (j.door.state === "ready" ? j.say === "" : typeof j.say === "string" && j.say.length > 20) : null, j.door ? j.door.state : "");
    // [2026-10-24 01:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — sheet 7 ngày: route trả số đếm theo chức năng, không nội dung
    const u = await get(`/api/tools/journal-usage?account=${encodeURIComponent(accId)}`);
    const uu = (u.json && u.json.usage) || null;
    add("10. GET /api/tools/journal-usage 200 + days=7 + by_fn", u.status === 200 && !!uu && uu.days === 7 && typeof uu.by_fn === "object", `HTTP ${u.status} turns=${uu && uu.turns} fns=${uu ? Object.keys(uu.by_fn).join("|") : ""}`);
    add("11. Lỗi gần nhất chỉ là mã (không câu chữ)", uu ? (uu.last_error === null || uu.last_error.code === null || /^[a-z0-9_.]{1,40}$/.test(uu.last_error.code)) : null, uu && uu.last_error ? String(uu.last_error.code) : "chưa có lỗi");
  }

  const failed = report.filter((r) => r.status === "FAIL").length;
  const skipped = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  const line = `[claude-handoff] phase=PHASE-0.131 task=T131-07 surface=dashboard-cell/tools artifact=${ARTIFACT} failed=${failed} skipped=${skipped}`;
  console.log(line);
  window.__journalToolsSelfcheck = { report, line, artifact: ARTIFACT };
})();
