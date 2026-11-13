// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — thẻ Tools → Harness (doc 60 §6, R-BCB-12 (f)): một chỗ xem trạng thái nghiên cứu sâu,
// hàng chờ, trần, cầu dao VPS (nút Bật lại), chạy thử 1 việc (thử khô) và 20 việc gần nhất. Sửa trần ở trang Cấu hình nhóm "harness";
// địa chỉ/token container ở .env (ops) — thẻ chỉ báo đã đặt hay chưa.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type HarnessState, type HarnessTenantRow } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";

const STATUS: Record<HarnessState["status"], { tone: "green" | "red" | "gray"; label: string }> = {
  ready: { tone: "green", label: "Sẵn sàng" },
  paused: { tone: "red", label: "Cầu dao máy chủ đã ngắt" },
  off: { tone: "gray", label: "Đang tắt" },
};

const RUN_TONE: Record<string, "green" | "red" | "amber" | "gray" | "blue"> = {
  done: "green",
  partial: "amber",
  failed: "red",
  capped: "red",
  refused: "amber",
  skipped: "gray",
  queued: "blue",
  running: "blue",
};

export function HarnessCard({ accountId }: { accountId: string }) {
  const [st, setSt] = useState<HarnessState | null>(null);
  const [loi, setLoi] = useState<string>("");
  const [bao, setBao] = useState<string>("");
  const [tenants, setTenants] = useState<HarnessTenantRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [mo, setMo] = useState(false);

  const load = useCallback(async () => {
    try {
      setSt(await api.harness.status());
      // S101-B25: bảng theo doanh nghiệp — lỗi đọc bảng không chặn thẻ
      setTenants(await api.harness.tenants().then((r) => r.tenants).catch(() => null));
      setLoi("");
    } catch (e) {
      setLoi(e instanceof Error ? e.message : "Không đọc được trạng thái harness");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function resume() {
    setBusy(true);
    try {
      await api.harness.resume();
      setBao("Đã bật lại harness.");
      await load();
    } catch (e) {
      setLoi(e instanceof Error ? e.message : "Bật lại lỗi");
    } finally {
      setBusy(false);
    }
  }

  async function tryRun() {
    if (!accountId) return;
    setBusy(true);
    setBao("");
    try {
      const r = await api.harness.tryRun(accountId);
      setBao(r.ok ? `Đã giao việc thử ${r.job_id} (thử khô, không gọi website). Tải lại sau ít giây để xem kết quả.` : `${r.message ?? "Chưa chạy được"} — ${r.hint ?? ""}`);
      await load();
    } catch (e) {
      setLoi(e instanceof Error ? e.message : "Chạy thử lỗi");
    } finally {
      setBusy(false);
    }
  }

  if (!st && !loi) return null;
  const s = st ? STATUS[st.status] : null;

  return (
    <div className="gc-card mb-6 px-5 py-3.5" data-testid="harness-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-medium text-ink">Nghiên cứu sâu (harness)</span>
            {s && <Badge tone={s.tone}>{s.label}</Badge>}
          </div>
          {st && (
            <div className="mt-0.5 text-[12.5px] text-ink-soft">
              {/* [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (X5) — người thi hành */}
              Người thi hành {st.runner_kind === "openclaw" ? "OpenClaw (container)" : "native (trong cell)"} · bật {st.enabled ? "có" : "không"} · hàng chờ {st.queue.running}/{st.queue.concurrency} đang chạy, {st.queue.queued}/{st.queue.queue_max} chờ · lỗi 1 giờ qua {st.vps_fails_last_hour}/{st.caps.vps_fails_per_hour}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {st?.status === "paused" && (
            <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-[13px] font-medium text-red-800 transition-colors hover:bg-red-100 disabled:opacity-50" disabled={busy} onClick={() => void resume()}>
              Bật lại
            </button>
          )}
          <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink disabled:opacity-50" disabled={busy || !accountId || st?.status !== "ready"} onClick={() => void tryRun()} title="Thử khô: kiểm container + runner, không chạm dữ liệu website">
            Chạy thử 1 việc
          </button>
          <Link className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink disabled:opacity-50" to="/tuning/harness">
            Trần &amp; bật/tắt
          </Link>
          <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink disabled:opacity-50" onClick={() => setMo((v) => !v)} aria-expanded={mo}>
            {mo ? "Ẩn chi tiết" : "Chi tiết"}
          </button>
        </div>
      </div>

      {loi && <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{loi}</div>}
      {bao && <div className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-[12.5px] text-blue-800">{bao}</div>}

      {mo && st && (
        <div className="mt-3 space-y-3 text-[12.5px] text-ink-soft">
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {st.runner_kind === "openclaw" ? (
              <div>Container: địa chỉ {st.container.base_url_set ? "đã đặt" : "CHƯA đặt"} · token gateway {st.container.gateway_token_set ? "đã đặt" : "chưa"} · token MCP {st.container.mcp_token_set ? "đã đặt" : "chưa"} · model {st.container.model}</div>
            ) : (
              <div>Model: theo tenant qua Hub (mục đích harness_job), số của cell theo Providers</div>
            )}
            <div>Trần: {st.caps.jobs_per_day} việc/số/ngày · {st.caps.job_timeout_s} giây/việc</div>
            <div>Chi phí: {st.caps.cost_per_job_usd} USD/việc · {st.caps.cost_per_day_usd} USD/số/ngày</div>
            {/* [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B18 — trần gốc theo tenant; gói Hub chỉ hạ thấp hơn */}
            {st.caps.tenant_jobs_per_day !== undefined && (
              <div>Trần doanh nghiệp (gốc ở cell, gói Hub chỉ hạ): {st.caps.tenant_jobs_per_day} việc/ngày · {st.caps.tenant_cost_per_day_usd} USD/ngày</div>
            )}
          </div>
          {st.runner_kind === "openclaw" && !st.container.base_url_set && (
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
              Ops: đặt HARNESS_BASE_URL, HARNESS_GATEWAY_TOKEN, HARNESS_MCP_TOKEN trong env/.env của cell rồi khởi động lại cell (hướng dẫn: zalo-hub/harness/README.md).
            </div>
          )}
          {tenants && tenants.length > 0 && (
            <div className="overflow-x-auto">
              <div className="mb-1 font-medium text-ink">Theo doanh nghiệp (hôm nay)</div>
              <table className="w-full min-w-[720px] text-left">
                <thead>
                  <tr className="text-ink">
                    <th className="py-1 pr-3 font-medium">Tenant</th>
                    <th className="py-1 pr-3 font-medium">Việc / trần</th>
                    <th className="py-1 pr-3 font-medium">Kết cục</th>
                    <th className="py-1 pr-3 font-medium">Chi phí / trần</th>
                    <th className="py-1 pr-3 font-medium">Token vào · ra</th>
                    <th className="py-1 pr-3 font-medium">Thời gian p50 · p95</th>
                    <th className="py-1 pr-3 font-medium">Lỗi hay gặp</th>
                    <th className="py-1 pr-3 font-medium">Hàng chờ</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.map((t) => {
                    const total = Object.values(t.jobs).reduce((a, b) => a + b, 0);
                    return (
                      <tr key={t.tenant_id} className="border-t border-neutral-100">
                        <td className="py-1 pr-3 font-mono text-[11.5px]">
                          {t.tenant_id === 0 ? "0 (chủ cell)" : t.tenant_id}
                          {t.paused_until ? <Badge tone="red" dot={false}>tạm dừng</Badge> : null}
                        </td>
                        <td className="py-1 pr-3">
                          {total} / {t.limits.jobs_per_day}
                          {t.limits.source === "plan" ? <span className="ml-1 text-[11px]">(gói)</span> : null}
                        </td>
                        <td className="py-1 pr-3 text-[11.5px]">{Object.entries(t.jobs).map(([k, v]) => `${k} ${v}`).join(" · ")}</td>
                        <td className="py-1 pr-3">{t.cost_usd} / {t.limits.cost_per_day_usd} USD</td>
                        <td className="py-1 pr-3">{t.tokens.in} · {t.tokens.out}</td>
                        <td className="py-1 pr-3">{t.duration_s.p50 ?? "—"} · {t.duration_s.p95 ?? "—"} s</td>
                        <td className="py-1 pr-3 font-mono text-[11px]">{t.top_errors.map((e) => `${e.code}×${e.n}`).join(" ") || "—"}</td>
                        <td className="py-1 pr-3">{t.queue.running} chạy · {t.queue.queued} chờ</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left">
              <thead>
                <tr className="text-ink">
                  <th className="py-1 pr-3 font-medium">Việc</th>
                  <th className="py-1 pr-3 font-medium">Loại</th>
                  <th className="py-1 pr-3 font-medium">Trạng thái</th>
                  {/* [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B25 — lý do ngay trên thẻ (trước phải tra phpMyAdmin) */}
                  <th className="py-1 pr-3 font-medium">Mã · lý do</th>
                  <th className="py-1 pr-3 font-medium">Ca</th>
                  <th className="py-1 pr-3 font-medium">Lúc</th>
                </tr>
              </thead>
              <tbody>
                {st.recent.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-2">
                      Chưa có việc nào.
                    </td>
                  </tr>
                ) : (
                  st.recent.map((r) => (
                    <tr key={r.job_id} className="border-t border-neutral-100">
                      <td className="py-1 pr-3 font-mono text-[11.5px]">{r.job_id}</td>
                      <td className="py-1 pr-3">
                        {r.kind ?? ""} {r.mode === "dry" ? "(thử khô)" : ""}
                      </td>
                      <td className="py-1 pr-3">
                        <Badge tone={RUN_TONE[r.status] ?? "gray"} dot={false}>
                          {r.status}
                        </Badge>
                        {r.cap_reason ? ` ${r.cap_reason}` : ""}
                      </td>
                      <td className="max-w-[320px] py-1 pr-3 text-[11.5px]" title={r.reason ?? ""}>
                        {r.code || r.error_code ? <span className="font-mono">{r.code ?? r.error_code}</span> : null}
                        {r.reason ? <span className="block truncate text-ink-soft">{r.reason.slice(0, 120)}</span> : null}
                      </td>
                      <td className="py-1 pr-3">{r.case_id ?? ""}</td>
                      <td className="py-1 pr-3">{(r.created_at ?? "").replace("T", " ").slice(0, 16)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
