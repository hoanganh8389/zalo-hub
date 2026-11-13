// phase-099-cell-selfcheck.js - PHASE-0.99 vòng 3 S99-P26/P27/P31/P32: kiểm dashboard cell sau deploy.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 — read-only browser evidence, kiểu client-mcp-selfcheck.js: cookie phiên dashboard,
// fetch same-origin, 401 = chưa đăng nhập (không phải lỗi của trang).
//
// CHỈ GỌI GET. KHÔNG in nội dung, số điện thoại, tên sổ: chỉ đếm, nhãn, mã, 4 ký tự cuối của id.
//   GET /api/client-mcp, /api/client-mcp/:tenant?account_id=
//   GET …/calls (S99-P26) · …/turns (S99-P26) · …/deep-jobs (S99-P27) · …/packs, …/packs/notebook_meta/sample (S99-P31/P32)
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /client-mcp/<id> (tab nào cũng được) → DevTools > Console → dán file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__phase099CellSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/phase-099-cell-selfcheck.js";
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
  const HEX64 = /[0-9a-f]{64}/i;
  const PHONE = /(?<!\d)(?:\+?84|0)\d{8,10}(?!\d)/;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  const leaks = (group, label, obj) => {
    const s = JSON.stringify(obj ?? {});
    add(group, `${label}: không lộ SĐT / email / user_hash`, !PHONE.test(s) && !EMAIL.test(s) && !HEX64.test(s), "");
  };
  const DEEP_STATUS = ["queued", "done", "failed", "cancelled", "lost"];

  const list = await get("/api/client-mcp");
  if (list.status === 401) {
    add("auth", "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
  } else if (list.status !== 200) {
    add("auth", "GET /api/client-mcp", false, `${list.status}`);
  } else {
    const clients = list.json?.clients || [];
    // Chọn số: window.__ACC = "<4 số cuối của số điện thoại hoặc của id>" (hoặc ?account_id= trên URL) — tìm trong TẤT CẢ client.
    // Không đặt thì ưu tiên client đang mở (/client-mcp/<id>), rồi client đầu tiên có số.
    const want = String(window.__ACC || new URLSearchParams(location.search).get("account_id") || "");
    const tail = (n) => String(n.label || "").replace(/[^0-9]/g, "").slice(-4);
    const matches = (n) => String(n.account_id) === want || String(n.account_id).endsWith(want) || tail(n) === want;
    const m = location.pathname.match(/^[/]client-mcp[/]([^/]+)/);
    const byWant = want ? clients.find((c) => (c.numbers || []).some(matches)) : null;
    const pick = byWant || (m && clients.find((c) => String(c.tenant_id) === m[1] || c.client?.key === m[1])) || clients.find((c) => (c.numbers || []).length > 0);
    clients.forEach((c) => add("detail", `Client ${c.client?.key || c.tenant_id}${c === pick ? " (đang kiểm)" : ""}`, null, `${(c.numbers || []).length} số`));
    if (want && !byWant) add("detail", `Không có số nào khớp __ACC=${want}`, false, "kiểm lại 4 số cuối (điện thoại hoặc id)");
    if (!pick) add("detail", "Có client có số để kiểm", null, "chưa có dữ liệu");
    else {
      const id = pick.tenant_id;
      const nums = pick.numbers || [];
      const chosen = (want && nums.find(matches)) || nums[0];
      for (const n of nums) {
        const pk = await get(`/api/client-mcp/${id}/packs?account_id=${encodeURIComponent(n.account_id)}`);
        add("detail", `Số id …${String(n.account_id).slice(-4)} · đầu số …${tail(n)}${n === chosen ? " (đang kiểm)" : ""}`, null, `${(pk.json?.items || []).length} gói trên cell`);
      }
      const accRaw = chosen.account_id;
      const acc = encodeURIComponent(accRaw);
      add("detail", "Số được kiểm (4 ký tự cuối)", true, `…${String(accRaw).slice(-4)}`);

      // ── S99-P26 Lần gọi gần nhất ──
      const calls = await get(`/api/client-mcp/${id}/calls?account_id=${acc}`);
      add("P26", "GET …/calls trả 200", calls.status === 200, `${calls.status} · ${calls.ms} ms${calls.status === 404 && !calls.json?.error ? " · route chưa có ⇒ cell còn chạy bản cũ (chưa deploy vòng 3)" : ""}`);
      if (calls.status === 200) {
      const items = calls.json?.items || [];
      add("P26", "trần 20 lần/số (max=20, ≤ 20 dòng)", calls.json?.max === 20 && items.length <= 20, `${items.length} dòng · max=${calls.json?.max}`);
      add("P26", "mỗi dòng có tool, turnId, ms, args, result{items,bytes,code,as_of}", items.every((e) => e.tool && "turnId" in e && typeof e.ms === "number" && e.args && typeof e.args === "object" && e.result && ["items", "bytes", "code", "as_of"].every((k) => k in e.result)), items.length ? "" : "chưa có lần gọi — gửi 1 tin hỏi sổ rồi chạy lại");
      add("P26", "mới nhất trước", items.every((e, i) => i === 0 || items[i - 1].at >= e.at), "");
      add("P26", "mẫu kết quả ≤ 2 KB", items.every((e) => !e.sample || new TextEncoder().encode(e.sample).length <= 2048), `${items.filter((e) => e.sample).length} dòng có mẫu · samples_enabled=${calls.json?.samples_enabled}`);
      add("P26/T25", "lượt khách không có mẫu kết quả", items.filter((e) => e.guest).every((e) => !e.sample), `${items.filter((e) => e.guest).length} lượt khách`);
      leaks("P26/T23", "…/calls", calls.json);
      const ks = items.filter((e) => e.tool === "knowledge.search");
      add("P26/T23", "knowledge.search: có tham số + số mục + as_of", ks.length === 0 ? null : ks.every((e) => Object.keys(e.args).length > 0 && e.result?.items !== undefined), ks.length ? `${ks.length} lần` : "chưa có knowledge.search");
      const ids = ks.map((e) => e.args?.notebook_ids).filter(Array.isArray);
      add("P26/T18", "knowledge.search: notebook_ids ≤ 5", ids.length === 0 ? null : ids.every((a) => a.length <= 5), ids.length ? `max=${Math.max(...ids.map((a) => a.length))}` : "args không có notebook_ids");
      const byTool = await get(`/api/client-mcp/${id}/calls?account_id=${acc}&tool=knowledge.search`);
      add("P26", "lọc ?tool= chỉ trả đúng tool", byTool.status === 200 && (byTool.json?.items || []).every((e) => e.tool === "knowledge.search"), `${(byTool.json?.items || []).length} dòng`);
      }

      // ── S99-P26 Lượt gần đây ──
      const turns = await get(`/api/client-mcp/${id}/turns?account_id=${acc}&limit=20`);
      add("P26", "GET …/turns trả 200", turns.status === 200, `${turns.status} · ${turns.ms} ms${turns.status === 404 && !turns.json?.error ? " · route chưa có ⇒ cell bản cũ" : ""}`);
      if (turns.status === 200) {
      const t = turns.json?.items || [];
      add("P26", "mỗi lượt có id, at, chain[], mcp_calls[]", t.every((x) => x.id && x.at && Array.isArray(x.chain) && Array.isArray(x.mcp_calls)), `${t.length} lượt`);
      add("P26", "chuỗi tool: mỗi mắt có tool, input, output, hong", t.every((x) => x.chain.every((l) => l.tool && "input" in l && "output" in l && typeof l.hong === "boolean")), `${t.reduce((n, x) => n + x.chain.length, 0)} mắt`);
      add("P26", "mcp_calls trong lượt có args + result (đã gộp)", t.every((x) => x.mcp_calls.every((c) => c && c.tool)), `${t.reduce((n, x) => n + x.mcp_calls.length, 0)} lần gọi site`);
      leaks("P26/T23", "…/turns", turns.json);
      }

      // ── S99-P27 Sổ việc MPR ──
      const dj = await get(`/api/client-mcp/${id}/deep-jobs?account_id=${acc}`);
      add("P27", "GET …/deep-jobs trả 200 (migration 033 đã chạy)", dj.status === 200, `${dj.status} · ${dj.ms} ms${dj.status === 404 && !dj.json?.error ? " · route chưa có ⇒ cell bản cũ" : ""}`);
      if (dj.status === 200) {
      const jobs = dj.json?.items || [];
      add("P27", "summary đủ 6 khoá", ["queued", "done", "failed", "cancelled", "lost", "overdue"].every((k) => typeof dj.json?.summary?.[k] === "number"), JSON.stringify(dj.json?.summary || {}));
      add("P27", "overdue_s = 900 (quá hạn 15 phút)", dj.json?.overdue_s === 900, dj.json?.overdue_s);
      add("P27", "job id dạng da_… và status hợp lệ", jobs.every((j) => /^da_/.test(j.jobId) && DEEP_STATUS.includes(j.status)), `${jobs.length} việc`);
      add("P27/T22", "notebook_ids ≤ 5", jobs.every((j) => (j.notebookIds || []).length <= 5), jobs.length ? `max=${Math.max(0, ...jobs.map((j) => (j.notebookIds || []).length))}` : "chưa có việc MPR");
      add("P27/T22", "việc xong có trích dẫn / thời lượng", jobs.filter((j) => j.status === "done").length === 0 ? null : jobs.filter((j) => j.status === "done").every((j) => j.citations >= 0 && j.durationS >= 0), `${jobs.filter((j) => j.status === "done").length} việc xong`);
      add("P27", "việc queued quá hạn được đánh dấu overdue", jobs.filter((j) => j.status === "queued" && j.waitingS >= 900).every((j) => j.overdue), "");
      add("P27", "không lộ user_hash (đã bỏ khỏi view)", !jobs.some((j) => "userHash" in j), "");
      leaks("P27", "…/deep-jobs", dj.json);
      }

      // ── S99-P31/P32 Thẻ sổ ──
      const packs = await get(`/api/client-mcp/${id}/packs?account_id=${acc}`);
      const nm = (packs.json?.items || []).find((p) => p.kind === "notebook_meta");
      add("P31", "gói notebook_meta có trên cell", packs.status === 200 && !!nm, nm ? `v${nm.version} · ${nm.items} sổ · ${nm.status}` : "chưa có — chờ đồng bộ gói từ site");
      if (nm) {
        const smp = await get(`/api/client-mcp/${id}/packs/notebook_meta/sample?account_id=${acc}`);
        const cards = smp.json?.items || [];
        add("P32", "Xem mẫu notebook_meta trả 200", smp.status === 200, `${cards.length}/${smp.json?.total} sổ`);
        const withStatus = cards.filter((c) => c.skeleton_status);
        add("P32/T19", "có thẻ sổ (skeleton_status) — site đã nâng cấp", withStatus.length > 0, `${withStatus.length}/${cards.length} sổ có thẻ`);
        const by = {};
        withStatus.forEach((c) => { by[c.skeleton_status] = (by[c.skeleton_status] || 0) + 1; });
        add("P32", "đếm trạng thái skeleton", true, JSON.stringify(by));
        add("P31", "sổ ready có topic hoặc tags", withStatus.filter((c) => c.skeleton_status === "ready").every((c) => c.topic || (c.tags || []).length > 0), "");
        // Tenant ẩn nội dung ⇒ tags/topic thành chuỗi "[ẩn …]" (không phải mảng): không kiểm được, không phải lỗi.
        const redacted = cards.some((c) => typeof c.tags === "string" || typeof c.topic === "string" && /^\[ẩn/.test(c.topic));
        add("P31", "tags ≤ 12 mỗi sổ", redacted ? null : cards.every((c) => (c.tags || []).length <= 12), redacted ? "tenant ẩn nội dung — kiểm tags trên dashboard Bot Studio" : "");
        leaks("P32", "notebook_meta sample", smp.json);
      }
    }
  }

  // ── giao diện (trang đang mở) ──
  const q = (s) => document.querySelectorAll(s);
  if (location.pathname.startsWith("/client-mcp/")) {
    add("ui", "Có tab 'Lượt gần đây' (data-client-mcp-tabbtn)", [...q("[data-client-mcp-tabbtn]")].some((b) => /turn|luot|recent/i.test(b.dataset.clientMcpTabbtn)), [...q("[data-client-mcp-tabbtn]")].map((b) => b.dataset.clientMcpTabbtn).join(","));
    add("ui", "Thẻ MPR deep research (data-client-mcp-deepjobs)", q("[data-client-mcp-deepjobs]").length > 0 ? true : null, "mở tab 'Lượt gần đây' nếu SKIP");
    add("ui", "Ngăn 'Lần gọi gần nhất' (data-client-mcp-lastcall)", q("[data-client-mcp-lastcall]").length > 0 ? true : null, "mở tab Tools, bấm một tool nếu SKIP");
    add("ui", "Dòng lượt có data-client-mcp-turn", q("[data-client-mcp-turn]").length > 0 ? true : null, `${q("[data-client-mcp-turn]").length} lượt`);
  } else add("ui", "Mở /client-mcp/<id> để kiểm giao diện", null, location.pathname);

  console.table(report);
  const fail = report.filter((r) => r.status === "FAIL").length;
  const pass = report.filter((r) => r.status === "PASS").length;
  const skip = report.filter((r) => r.status === "SKIP").length;
  window.__phase099CellSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), pass, fail, skip, report };
  console.log(`[claude-handoff] ${ARTIFACT} PASS=${pass} FAIL=${fail} SKIP=${skip}`);
})();
