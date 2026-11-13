/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — khối "Thiếu giá": hàng llm có token mà giá vốn = 0 vì không có giá.
// Không bao giờ để giá 0 im lặng: số hàng nằm ngay trên trang; bấm để xem model nào và các hàng mới nhất. Bù giá sau là việc làm tay (hàng `adjust`, xem
// ledger-missing-price.ts) - khối này chỉ NHÌN, không có nút ghi.
import { useEffect, useState } from "react";
import { ledgerApi, type LedgerRange, type MissingPriceResponse } from "../ledger-api-client";
import { fmtNum } from "../shared/client-tree";
import { Badge, formatTime } from "../shared/ui-bits";

export function LedgerMissingPriceBlock({ range, count }: { range: LedgerRange; count: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<MissingPriceResponse | null>(null);
  const [loi, setLoi] = useState("");

  useEffect(() => {
    if (!open) return;
    ledgerApi
      .missingPrice(range)
      .then((r) => {
        setData(r);
        setLoi("");
      })
      .catch((e: unknown) => setLoi(e instanceof Error ? e.message : "Không tải được danh sách"));
  }, [open, range]);

  if (count <= 0) return null;
  return (
    <div className="gc-card mb-4 border-l-4 border-l-amber-500 px-4 py-3" data-ledger-missing-price="1">
      <button type="button" className="flex w-full items-center justify-between text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="text-[13px] font-semibold text-ink">
          Thiếu giá: {fmtNum(count)} hàng có token nhưng giá vốn = 0 (provider không báo cost, model chưa có trong bảng giá)
        </span>
        <span className="text-[12px] text-ink-soft">{open ? "Ẩn" : "Xem"}</span>
      </button>
      {open && (
        <div className="mt-3 grid gap-3 text-[12px]">
          {loi && <p className="text-red-600">{loi}</p>}
          {data && (
            <>
              <div className="flex flex-wrap gap-2">
                {data.by_model.map((m) => (
                  <Badge key={m.model} tone="amber">
                    {m.model} · {fmtNum(m.rows)} hàng · {fmtNum(m.real_tokens)} token
                  </Badge>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-ink-soft">
                      <th className="px-2 py-1">Giờ</th>
                      <th className="px-2 py-1">Kênh</th>
                      <th className="px-2 py-1">Số</th>
                      <th className="px-2 py-1">Model</th>
                      <th className="px-2 py-1 text-right">Token</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.list.map((r) => (
                      <tr key={`${r.account_id}-${r.seq}-${r.occurred_at}`} className="border-t border-line/60">
                        <td className="whitespace-nowrap px-2 py-1">{formatTime(r.occurred_at)}</td>
                        <td className="px-2 py-1">{r.channel_ref}</td>
                        <td className="px-2 py-1">{r.account_id}</td>
                        <td className="px-2 py-1">{r.model || "—"}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtNum(r.real_tokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-ink-soft">Bù giá sau bằng hàng adjust (chỉ thêm, không sửa hàng gốc): xem ledger-missing-price.ts. Không chạy tự động.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
