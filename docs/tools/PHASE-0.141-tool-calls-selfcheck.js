// PHASE-0.141-tool-calls-selfcheck.js - PHASE-0.141 S141-U5: view "Lượt & công cụ" (/ops?view=calls) và API /api/calls.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — read-only browser evidence, cùng kiểu harness-selfcheck.js.
//
// CHỈ GỌI GET: /api/calls?days=7&limit=20 (+ trang kế bằng before=). KHÔNG in câu hỏi của khách: chỉ đếm, mã, độ dài. Không in token / số điện thoại.
// Cách dùng: đăng nhập dashboard zalo-hub → mở /ops?view=calls → DevTools > Console → dán file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__toolCallsSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/PHASE-0.141-tool-calls-selfcheck.js";
  const SURFACE = "/ops?view=calls";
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
  const PHONE = /(?<![\d.])(\+?84|0)\d{9,10}(?![\d])/;
  const TOKEN = /(sk-[a-z0-9]{8,}|sk-or-|bearer\s+[a-z0-9._-]{12,}|cell_secret|[0-9a-f]{40,})/i;

  const r = await call("/api/calls?days=7&limit=20");
  if (r.status === 401) {
    add("auth", "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
  } else {
    const j = r.json || {};
    add("api", "GET /api/calls trả 200 + envelope {items,next_before,summary,days}", r.status === 200 && Array.isArray(j.items) && "next_before" in j && !!j.summary && typeof j.days === "number", `${r.status}`);
    const items = Array.isArray(j.items) ? j.items : [];
    add("api", "limit=20 được tôn trọng", items.length <= 20, `${items.length} dòng`);
    const s = j.summary || {};
    add("summary", "summary có total/scored/ok/review/bad/top_why", ["total", "scored", "ok", "review", "bad"].every((k) => typeof s[k] === "number") && Array.isArray(s.top_why), JSON.stringify({ total: s.total, scored: s.scored, pct_ok: s.pct_ok }));
    add("summary", "ok + review + bad = scored", s.ok + s.review + s.bad === s.scored, `${s.ok}+${s.review}+${s.bad} vs ${s.scored}`);

    if (items.length === 0) add("rows", "Có ít nhất 1 lượt trong 7 ngày", null, "chưa có lượt nào - nhắn thử vài tin rồi chạy lại");
    else {
      const bad = items.filter((x) => !(x.score === null ? Array.isArray(x.why) : typeof x.score === "number" && Array.isArray(x.why)));
      add("rows", "Mỗi dòng có score hoặc (null + why[])", bad.length === 0, bad.map((x) => x.turn_id).join(",") || "đủ");
      const shape = items.filter((x) => typeof x.turn_id !== "number" || !Array.isArray(x.called) || !Array.isArray(x.expect_tools));
      add("rows", "Mỗi dòng có turn_id, called[], expect_tools[]", shape.length === 0, shape.map((x) => x.turn_id).join(",") || "đủ");
      const range = items.filter((x) => x.score !== null && (x.score < 0 || x.score > 100));
      add("rows", "Điểm nằm trong 0–100", range.length === 0, range.map((x) => x.turn_id).join(",") || "đủ");
    }

    if (j.next_before === null || j.next_before === undefined) add("paging", "Phân trang bằng next_before", null, "chỉ có một trang - không kiểm được trang 2");
    else {
      const r2 = await call(`/api/calls?days=7&limit=20&before=${encodeURIComponent(j.next_before)}`);
      const i2 = Array.isArray(r2.json?.items) ? r2.json.items : [];
      const ids1 = new Set(items.map((x) => x.turn_id));
      add("paging", "Trang 2 trả 200 + không trùng trang 1", r2.status === 200 && i2.every((x) => !ids1.has(x.turn_id)), `${r2.status} · ${i2.length} dòng`);
    }

    const rd = await call("/api/calls/0");
    add("error", "Lượt không tồn tại trả {error:{code,message,hint,help_code}} (R-ERROR-UX)", rd.status === 404 ? !!(rd.json?.error?.code && rd.json.error.message && rd.json.error.hint && rd.json.error.help_code) : null, rd.status === 404 ? "404" : `trả ${rd.status} - bỏ qua`);

    if (location.pathname + location.search !== SURFACE && !(location.pathname === "/ops" && new URLSearchParams(location.search).get("view") === "calls")) add("ui", "Đang ở /ops?view=calls", null, `đang ở ${location.pathname} - mở ${SURFACE} rồi chạy lại để kiểm UI`);
    else {
      add("ui", "Có bảng lượt hoặc thông báo rỗng", !!document.querySelector('[data-ops="calls-table"]') || /Chưa có lượt nào/.test(document.body.innerText), "");
      add("ui", "Có ô tóm tắt (tổng · đạt · xem lại · sai)", !!document.querySelector('[data-ops="calls-summary"]'), "");
    }

    // Chỉ quét các trường ngắn (không có nội dung câu hỏi): thread/account/ask được cắt về độ dài, nên quét cả chuỗi nhưng không in giá trị khớp.
    const blob = JSON.stringify(items);
    add("secret", "Không có chuỗi giống token", !TOKEN.test(blob), "");
    add("secret", "Không có chuỗi giống số điện thoại", !PHONE.test(blob), PHONE.test(blob) ? "có chuỗi giống SĐT trong ask/thread - cần che ở server" : "");
  }

  const fail = report.filter((x) => x.status === "FAIL").length;
  const skip = report.filter((x) => x.status === "SKIP").length;
  console.table(report);
  console.log(`[claude-handoff] phase=0.141 task=S141-U2/U5 surface=${SURFACE} failed=${fail} skipped=${skip}`);
  window.__toolCallsSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), report };
})();
