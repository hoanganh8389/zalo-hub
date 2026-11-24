// harness-selfcheck.js - PHASE-0.101 S101-B27 (doc 95 O8): thẻ Tools → Harness của dashboard cell — runner, bật, cầu dao, hàng chờ theo tenant,
// trần doanh nghiệp, việc kẹt, tỷ lệ partial, có ít nhất một việc done, không lộ bí mật.
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-11 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B27 — read-only browser evidence, cùng kiểu client-mcp-selfcheck.js: cookie phiên
// dashboard, fetch same-origin, 401 = chưa đăng nhập / chạy sai chỗ (không phải lỗi của harness).
//
// CHỈ GỌI GET: /api/harness, /api/harness/tenants. KHÔNG bấm "Chạy thử", KHÔNG "Bật lại", KHÔNG gọi /wp/*. KHÔNG in nội dung kết quả: chỉ đếm, mã, nhãn.
//
// Cách dùng: đăng nhập dashboard zalo-hub → mở /tools → DevTools > Console → dán file → Enter.
// Kết quả: console.table (PASS / FAIL / SKIP) + dòng [claude-handoff]. Báo cáo: window.__harnessSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/harness-selfcheck.js";
  const report = [];
  const add = (group, check, pass, detail) => report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail: String(detail ?? "") });
  async function call(path) {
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
  const SECRET = /(sk-[a-z0-9]{8,}|sk-or-|bearer\s+[a-z0-9._-]{12,}|cell_secret)/i;
  const DAY_MS = 24 * 3600 * 1000;

  const st = await call("/api/harness");
  if (st.status === 401) {
    add("auth", "Đăng nhập dashboard", false, "401 - đăng nhập dashboard zalo-hub rồi chạy lại");
  } else {
    const s = st.json || {};
    add("status", "GET /api/harness trả 200", st.status === 200, `${st.status} · ${st.ms} ms`);
    add("status", "Runner đã đăng ký (bootHarnessRunner)", s.runner === true, `runner=${s.runner} · người thi hành=${s.runner_kind}`);
    add("status", "Nghiên cứu sâu đang bật (Cấu hình → Nghiên cứu sâu)", s.enabled === true ? true : null, s.enabled ? "bật" : "đang tắt - bật ở /tuning/harness nếu muốn kiểm tiếp");
    add("status", "Cầu dao máy chủ không ngắt", s.status !== "paused", `status=${s.status} · lỗi 1 giờ ${s.vps_fails_last_hour}/${s.caps?.vps_fails_per_hour}`);
    if (s.runner_kind === "openclaw") add("status", "OpenClaw: địa chỉ + 2 token đã đặt", !!(s.container?.base_url_set && s.container?.gateway_token_set && s.container?.mcp_token_set), JSON.stringify(s.container || {}));
    else add("status", "OpenClaw: không cần (người thi hành native)", null, "native chạy trong cell");
    add("caps", "Trần doanh nghiệp có mặt (S101-B18)", typeof s.caps?.tenant_jobs_per_day === "number" && typeof s.caps?.tenant_cost_per_day_usd === "number", `${s.caps?.tenant_jobs_per_day} việc · ${s.caps?.tenant_cost_per_day_usd} USD`);
    add("secret", "Không lộ user_hash / token / khoá", !HEX64.test(JSON.stringify(s)) && !SECRET.test(JSON.stringify(s)), "");

    const recent = Array.isArray(s.recent) ? s.recent : [];
    const now = Date.now();
    const stuck = recent.filter((r) => (r.status === "running" || r.status === "queued") && r.created_at && now - Date.parse(r.created_at) > 20 * 60 * 1000);
    add("jobs", "Không có việc kẹt > 20 phút (dọn định kỳ S101-B26)", stuck.length === 0, stuck.map((r) => r.job_id).join(",") || "0");
    const day = recent.filter((r) => r.created_at && now - Date.parse(r.created_at) < DAY_MS && !["queued", "running", "skipped"].includes(r.status));
    if (day.length === 0) add("jobs", "Có việc kết thúc trong 24 giờ", null, "chưa có việc - bấm Chạy thử 1 việc trên thẻ rồi chạy lại selfcheck");
    else {
      const done = day.filter((r) => r.status === "done").length;
      const partial = day.filter((r) => r.status === "partial").length;
      add("jobs", "Ít nhất 1 việc done trong 24 giờ", done > 0, `${done} done / ${day.length}`);
      add("jobs", "Tỷ lệ partial 24 giờ < 50 % (prompt/schema không lệch)", partial * 2 < day.length, `${partial}/${day.length} partial`);
      const noReason = day.filter((r) => ["partial", "failed", "refused", "capped"].includes(r.status) && !r.code && !r.cap_reason);
      add("jobs", "Việc không done đều có mã (S101-B25)", noReason.length === 0, noReason.map((r) => r.job_id).join(",") || "đủ mã");
    }

    const tn = await call("/api/harness/tenants");
    add("tenants", "GET /api/harness/tenants trả 200 (S101-B25)", tn.status === 200, `${tn.status} · ${tn.ms} ms`);
    const rows = Array.isArray(tn.json?.tenants) ? tn.json.tenants : [];
    add("tenants", "Không lộ user_hash", !HEX64.test(JSON.stringify(tn.json || {})), `${rows.length} tenant hôm nay`);
    const over = rows.filter((t) => {
      const total = Object.values(t.jobs || {}).reduce((a, b) => a + b, 0);
      return total > (t.limits?.jobs_per_day ?? Infinity) + 1 || (t.cost_usd ?? 0) > (t.limits?.cost_per_day_usd ?? Infinity) * 1.2;
    });
    add("tenants", "Không tenant nào vượt trần ngày (việc / chi phí)", over.length === 0, over.map((t) => t.tenant_id).join(",") || "trong trần");
    const plan = rows.filter((t) => t.limits?.source === "plan");
    add("tenants", "Gói Hub chỉ hạ trần (không vượt trần cell)", plan.every((t) => t.limits.jobs_per_day <= (s.caps?.tenant_jobs_per_day ?? Infinity) && t.limits.cost_per_day_usd <= (s.caps?.tenant_cost_per_day_usd ?? Infinity)), plan.length ? `${plan.length} tenant theo gói` : "chưa tenant nào có gói");
    const perTenantQueue = rows.filter((t) => (t.queue?.running ?? 0) + (t.queue?.queued ?? 0) > 0);
    add("queue", "Hàng chờ theo tenant đọc được (S101-B17)", true, perTenantQueue.map((t) => `${t.tenant_id}:${t.queue.running}+${t.queue.queued}`).join(" ") || "trống");
    const paused = rows.filter((t) => t.paused_until);
    add("breaker", "Không tenant nào đang tạm dừng (S101-B19)", paused.length === 0 ? true : null, paused.map((t) => `${t.tenant_id} tới ${t.paused_until}`).join(" ") || "không");
  }

  const fail = report.filter((r) => r.status === "FAIL").length;
  const skip = report.filter((r) => r.status === "SKIP").length;
  console.table(report);
  console.log(`[claude-handoff] ${ARTIFACT} · ${report.length} kiểm · ${fail} FAIL · ${skip} SKIP · ${new Date().toISOString()}`);
  window.__harnessSelfcheck = { artifact: ARTIFACT, at: new Date().toISOString(), report };
})();
