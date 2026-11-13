/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — khối "Giá sàn gói số Zalo" (Cấu hình › Chính sách token): hai số chủ đặt — phí duy trì sàn / số / tháng và đơn giá sàn / 1 triệu token tính phí.
// Cell đẩy lên Hub (plan-floor@1), Hub chuyển cho từng site; site chặn lưu / tạo đơn gói thấp hơn sàn. Cell KHÔNG biết site bán bao nhiêu. Mỗi lần lưu = một bản mới (version tăng), bản cũ ở Hub bị thay.
// Ô "Ví dụ" tính sàn ngay khi gõ bằng đúng công thức của site để chủ thấy hệ quả trước khi lưu.
import { useCallback, useEffect, useState } from "react";
import { ledgerApi, type PlanFloorResponse } from "../ledger-api-client";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { Badge, formatTime } from "../shared/ui-bits";

const PUSH_TEXT: Record<string, { text: string; tone: "green" | "amber" | "gray" | "red" }> = {
  sent: { text: "Hub đã nhận", tone: "green" },
  not_yet: { text: "Chưa tới giờ hiệu lực — Hub vẫn giữ giá sàn cũ", tone: "amber" },
  not_set: { text: "Chưa đặt", tone: "gray" },
  no_hub: { text: "Cell này không nối Hub (CELL_SECRET trống)", tone: "gray" },
  failed: { text: "Chưa đẩy được — nhịp sau (30 phút) tự thử lại", tone: "amber" },
  rejected: { text: "Hub từ chối bản này — xem log cell", tone: "red" },
};

const money = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
const num = (s: string) => Number(s.replace(/[.\s]/g, "").replace(",", "."));
/** Cùng công thức BizCity_Usage_Plan_Floor::floor_for ở site (làm tròn LÊN 1.000 ₫) */
const floorFor = (months: number, allowance: number, fee: number, rate: number, unlimitedRef: number) =>
  Math.ceil(Math.round(months * (fee + (allowance > 0 ? allowance / 1_000_000 : unlimitedRef) * rate) * 100) / 100 / 1000) * 1000;

export function PlanFloorSection() {
  const [data, setData] = useState<PlanFloorResponse | null>(null);
  const [fee, setFee] = useState("");
  const [rate, setRate] = useState("");
  const [ref, setRef] = useState("");
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [loi, setLoi] = useState("");
  const [ok, setOk] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();

  const load = useCallback(() => {
    ledgerApi
      .planFloor()
      .then((r) => {
        setData(r);
        setFee(String(r.config?.fee_per_number_month ?? 20000));
        setRate(String(r.config?.vnd_per_mtok_billed ?? r.suggestion.vnd_per_mtok_billed ?? 32000));
        setRef(String(r.config?.unlimited_reference_mtok ?? r.defaults.unlimited_reference_mtok));
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, []);
  useEffect(load, [load]);

  const feeN = num(fee);
  const rateN = num(rate);
  const refN = num(ref || "0");
  const valid = Number.isInteger(feeN) && Number.isInteger(rateN) && feeN >= 0 && rateN >= 0 && feeN + rateN > 0 && Number.isFinite(refN) && refN >= 0;

  const submit = async () => {
    if (!valid || busy) return;
    const yes = await confirm({
      title: "Đặt giá sàn gói số Zalo",
      message: `Phí duy trì sàn ${money(feeN)} / số / tháng và đơn giá sàn ${money(rateN)} / 1 triệu token. Mọi site khách sẽ không bán được gói thấp hơn mức này (chặn mềm ở site). Gói đang chạy và đơn đã bán giữ nguyên giá.`,
      confirmLabel: "Lưu và gửi Hub",
      tone: "normal",
    });
    if (!yes) return;
    setBusy(true);
    setOk("");
    try {
      const r = await ledgerApi.setPlanFloor({ fee_per_number_month: feeN, vnd_per_mtok_billed: rateN, unlimited_reference_mtok: refN, ...(from ? { effective_from: new Date(from).toISOString() } : {}) });
      setOk(`Đã lưu bản ${r.config.version}. ${PUSH_TEXT[r.push]?.text ?? r.push}.`);
      setLoi("");
      load();
    } catch (e) {
      setLoi((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return loi ? <p className="text-[13px] text-red-700">{loi}</p> : <p className="text-[13px] text-ink-soft">Đang tải…</p>;
  const cfg = data.config;
  const sugg = data.suggestion;
  const lastPush = data.push ? PUSH_TEXT[data.push.result] : null;

  return (
    <div className="gc-card grid gap-3 p-4" data-plan-floor="1">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[15px] font-semibold text-ink">Giá sàn gói số Zalo</div>
          <p className="mt-0.5 max-w-[70ch] text-[12px] text-ink-soft">
            Giá thấp nhất mà một site khách được bán gói cho một số. Sàn của gói = số tháng × (phí duy trì + hạn mức token theo triệu × đơn giá), làm tròn lên 1.000 ₫. Cell chỉ phát đơn giá; không biết site bán giá bao nhiêu.
          </p>
        </div>
        <div className="text-right text-[12px] text-ink-soft">
          {cfg ? (
            <>
              <div>
                Bản đang đặt: <b className="text-ink">{cfg.version}</b> · hiệu lực từ {formatTime(cfg.effective_from)}
              </div>
              {lastPush && data.push && (
                <div className="mt-1">
                  <Badge tone={lastPush.tone} dot={false}>
                    {lastPush.text}
                  </Badge>{" "}
                  <span>{formatTime(data.push.at)}</span>
                </div>
              )}
            </>
          ) : (
            <Badge tone="gray" dot={false}>
              Chưa đặt — site vẫn bán được, hiện cảnh báo "chưa có giá sàn"
            </Badge>
          )}
        </div>
      </div>

      {loi && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {ok && <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-700">{ok}</div>}

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Phí duy trì sàn / số / tháng (₫)
          <input className="gc-input w-44" inputMode="numeric" value={fee} onChange={(e) => setFee(e.target.value)} aria-label="Phí duy trì sàn mỗi số mỗi tháng" />
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Đơn giá sàn / 1 triệu token tính phí (₫)
          <input className="gc-input w-44" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="Đơn giá sàn mỗi triệu token" />
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Gói không giới hạn tính như (triệu token)
          <input className="gc-input w-32" inputMode="decimal" value={ref} onChange={(e) => setRef(e.target.value)} aria-label="Số triệu token quy chiếu cho gói không giới hạn" />
        </label>
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Hiệu lực từ (để trống = ngay)
          <input className="gc-input w-52" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Hiệu lực từ" />
        </label>
        <button type="button" disabled={!valid || busy} className="rounded-lg bg-brand-500 px-4 py-2 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50" onClick={() => void submit()}>
          {busy ? "Đang lưu…" : "Lưu và gửi Hub"}
        </button>
      </div>

      <div className="text-[12px] text-ink-soft">
        {sugg.vnd_per_mtok_billed !== null && sugg.usd_vnd_rate !== null ? (
          <>
            Gợi ý đơn giá: giá vốn tham chiếu {sugg.ref_usd_per_mtok.toLocaleString("vi-VN")} USD / triệu token × tỷ giá cell {sugg.usd_vnd_rate.toLocaleString("vi-VN")} = <b className="text-ink">{money(sugg.vnd_per_mtok_billed)}</b>{" "}
            <button type="button" className="text-brand-600 underline-offset-2 hover:underline" onClick={() => setRate(String(sugg.vnd_per_mtok_billed))}>
              dùng gợi ý
            </button>
          </>
        ) : (
          <>Chưa có tỷ giá ở mốc chung nên chưa gợi ý được đơn giá — nhập tay.</>
        )}
      </div>

      {valid && (
        <div className="rounded-xl border border-line bg-tile px-3 py-2 text-[12px] text-ink-soft" data-plan-floor-example="1">
          <span className="font-semibold text-ink">Ví dụ với 4 triệu token / tháng:</span>{" "}
          {[1, 3, 6, 12].map((m) => (
            <span key={m} className="mr-3 whitespace-nowrap">
              {m} tháng ≥ <b className="text-ink tabular-nums">{money(floorFor(m, 4_000_000, feeN, rateN, refN))}</b>
            </span>
          ))}
          <span className="whitespace-nowrap">· không giới hạn 1 tháng ≥ <b className="text-ink tabular-nums">{money(floorFor(1, 0, feeN, rateN, refN))}</b></span>
        </div>
      )}
    </div>
  );
}
