/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — khối "Độ phủ nhà cung cấp": nhà cung cấp (OpenRouter) báo key của cell tiêu bao nhiêu
// so với Σ giá vốn LLM trong sổ cái. Chỉ đọc + một nút "Đối soát ngay". Không có key / key hỏng / không phải OpenRouter ⇒ một dòng
// "chưa so khớp được: <lý do>", không bao giờ trang lỗi. Không hiện key (chỉ nhãn nhà cung cấp trả). Bảng màu sáng trắng/đen/đỏ.
import { useCallback, useEffect, useState } from "react";
import { fmtUsd, ledgerApi, type ProviderReconcileStatus, type ProviderReconcileView } from "../ledger-api-client";
import { Badge, formatTime } from "../shared/ui-bits";

const STATUS: Record<ProviderReconcileStatus, { tone: "green" | "red" | "amber" | "gray" | "blue"; text: string }> = {
  ok: { tone: "green", text: "khớp" },
  under: { tone: "red", text: "sổ thiếu" },
  over: { tone: "amber", text: "sổ dư" },
  no_data: { tone: "gray", text: "chưa có số" },
  shared: { tone: "blue", text: "khoá dùng chung" }, // [2026-10-13 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58
};

const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} %`);

export function LedgerProviderCoverageBlock() {
  const [view, setView] = useState<ProviderReconcileView | null>(null);
  const [loi, setLoi] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    ledgerApi
      .providerReconcile(7)
      .then((v) => {
        setView(v);
        setLoi("");
      })
      .catch((e: unknown) => setLoi(e instanceof Error ? e.message : "Không tải được độ phủ nhà cung cấp"));
  }, []);
  useEffect(load, [load]);

  const run = () => {
    setBusy(true);
    ledgerApi
      .providerReconcileRun()
      .then((r) => {
        setView(r.view);
        setLoi(r.run.ran ? "" : `chưa so khớp được: ${r.run.reason ?? "không rõ lý do"}`);
      })
      .catch((e: unknown) => setLoi(e instanceof Error ? e.message : "Không đối soát được"))
      .finally(() => setBusy(false));
  };

  // [2026-10-13 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — ô "khoá dùng chung với Hub": bật ⇒ không báo "sổ thiếu", độ phủ tổng xem ở Hub
  const setShared = (on: boolean) => {
    setBusy(true);
    ledgerApi
      .providerReconcileShared(on)
      .then((r) => {
        setView(r.view);
        setLoi("");
      })
      .catch((e: unknown) => setLoi(e instanceof Error ? e.message : "Không lưu được cài đặt"))
      .finally(() => setBusy(false));
  };

  const r24 = view?.rolling_24h;
  const target = view?.coverage_target_pct ?? 99;
  const reached = r24?.coverage_pct !== null && r24?.coverage_pct !== undefined && r24.coverage_pct >= target;

  return (
    <div className="gc-card px-4 py-4" data-ledger-provider-coverage="1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[15px] font-semibold text-ink">Độ phủ nhà cung cấp</div>
          <div className="text-[12px] text-ink-soft">OpenRouter báo key của cell tiêu bao nhiêu so với giá vốn LLM trong sổ cái (mục tiêu ≥ {target} %)</div>
        </div>
        <button type="button" disabled={busy} className="rounded-lg border border-line px-2.5 py-1 text-[12px] hover:bg-tile disabled:opacity-50" onClick={run}>
          {busy ? "Đang đối soát…" : "Đối soát ngay"}
        </button>
      </div>

      {view && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-[13px] text-ink" data-provider-shared-key="1">
          <input type="checkbox" className="mt-0.5" checked={view.shared_key} disabled={busy} onChange={(e) => setShared(e.target.checked)} />
          <span>
            Khoá LLM này dùng chung với Hub / nơi khác
            <span className="block text-[12px] text-ink-soft">Bật ⇒ không báo "sổ thiếu"; độ phủ tổng được tính ở Hub: tab Khoá &amp; độ phủ. Số vẫn được lưu.</span>
          </span>
        </label>
      )}

      {view?.shared_key && r24 && r24.status === "shared" && (
        <p className="mt-2 text-[12px] text-ink-soft" data-provider-shared-note="1">
          khoá dùng chung — độ phủ tổng được tính ở Hub: tab Khoá &amp; độ phủ. Nhà cung cấp {fmtUsd(r24.provider_delta_usd)} so với phần của cell {fmtUsd(r24.ledger_cost_usd)}.
        </p>
      )}

      {loi && <div className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}

      {view && !view.available && (
        <div className="mt-3 rounded-xl border border-line bg-tile px-4 py-2.5 text-[13px] text-ink" data-provider-degraded="1">
          chưa so khớp được: {view.reason}
        </div>
      )}

      {view && r24 && r24.status !== "no_data" && (
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-line px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Độ phủ 24 giờ</div>
            <div className={`text-[22px] font-bold tabular-nums ${reached ? "" : "text-brand-600"}`}>{pct(r24.coverage_pct)}</div>
            <Badge tone={STATUS[r24.status].tone}>{STATUS[r24.status].text}</Badge>
          </div>
          <div className="rounded-xl border border-line px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Nhà cung cấp</div>
            <div className="text-[22px] font-bold tabular-nums">{fmtUsd(r24.provider_delta_usd)}</div>
          </div>
          <div className="rounded-xl border border-line px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Sổ cái</div>
            <div className="text-[22px] font-bold tabular-nums">{fmtUsd(r24.ledger_cost_usd)}</div>
          </div>
          <div className="rounded-xl border border-line px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Ước tính chưa ghi sổ</div>
            <div className={`text-[22px] font-bold tabular-nums ${r24.unrecorded_estimate_usd > 0 ? "text-brand-600" : ""}`}>{fmtUsd(r24.unrecorded_estimate_usd)}</div>
          </div>
        </div>
      )}
      {view && r24 && r24.status === "under" && (
        <p className="mt-2 text-[12px] text-ink-soft">
          Sổ thiếu so với nhà cung cấp. Nếu key này còn được dùng ngoài cell (site, thử tay, công cụ khác) thì phần đó cũng hiện ở đây - độ phủ chỉ đúng khi key dành riêng cho cell.
        </p>
      )}

      {view?.last_snapshot && (
        <p className="mt-2 text-[12px] text-ink-soft">
          Mốc cuối {formatTime(view.last_snapshot.taken_at)}
          {view.last_snapshot.key_label ? ` · key ${view.last_snapshot.key_label}` : ""}
          {view.last_snapshot.ok ? ` · tích luỹ ${fmtUsd(view.last_snapshot.usage_total_usd)}` : ` · lỗi: ${view.last_snapshot.error ?? "không rõ"}`}
          {view.last_snapshot.byok_usage_total_usd ? ` · BYOK ${fmtUsd(view.last_snapshot.byok_usage_total_usd)} (không tính)` : ""}
          {` · chụp mỗi ${view.interval_min} phút`}
        </p>
      )}

      {view && view.windows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                {["Từ", "Đến", "Nhà cung cấp", "Sổ cái", "Lệch", "Độ phủ", "Kết quả"].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.windows.slice(0, 48).map((w) => (
                <tr key={w.id} className={`border-b border-line/60 ${w.status === "under" ? "bg-brand-50" : ""}`}>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-soft">{formatTime(w.window_start)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-soft">{formatTime(w.window_end)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtUsd(w.provider_delta_usd)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtUsd(w.ledger_cost_usd)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtUsd(w.diff_usd)}</td>
                  <td className="px-3 py-2 tabular-nums">{pct(w.coverage_pct)}</td>
                  <td className="px-3 py-2" title={w.note}>
                    <Badge tone={STATUS[w.status].tone}>{STATUS[w.status].text}</Badge>
                    {w.note && <span className="ml-2 text-[12px] text-ink-soft">{w.note}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
