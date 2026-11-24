/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 (doc 30 ②-d, A5) — sheet chi tiết của một tool trong nhóm "Sổ ghi chép": mô tả · cửa
// website cần · trạng thái cửa · 7 ngày lời gọi theo chức năng (đếm từ trace của lượt, không gọi website) · lỗi gần nhất (chỉ mã) · sửa ở đâu. Chỉ xem.
import { useEffect, useState } from "react";
import { api, type JournalDoorView, type JournalUsageView, type ToolCatalogItem } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";
import { modalButton, ToolModalShell } from "./tool-settings-modal-shell";

const DOOR_OF_ROLE: Record<string, string> = {
  find: "journal.find (+ gói doc_index khi website chậm)",
  get: "journal.get",
  record: "journal.record · journal.void",
  link: "khoá nối job-link@1 trong mọi lần ghi",
};
const FN_LABEL: Record<string, string> = { find: "Tìm", get: "Đọc", record: "Ghi", derive: "Ghi sản phẩm", void: "Hủy dòng", file: "Sửa dòng", mirror: "Gương", purge: "Xoá hẳn", summarize: "Tổng", deliver: "Giao" };

export function JournalToolSheet({ tool, accountId, door, onClose }: { tool: ToolCatalogItem; accountId: string; door: JournalDoorView | null; onClose: () => void }) {
  const [usage, setUsage] = useState<JournalUsageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    setBusy(true);
    api
      .journalUsage(accountId)
      .then((r) => live && setUsage(r.usage))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [accountId]);
  const role = tool.journalRole ?? "record";
  const fns = usage ? Object.entries(usage.by_fn).sort((a, b) => b[1].calls - a[1].calls) : [];
  return (
    <ToolModalShell
      title={`${tool.label} — chi tiết`}
      subtitle={tool.description}
      onClose={onClose}
      footer={
        <button type="button" className={modalButton.cancel} onClick={onClose}>
          Đóng
        </button>
      }
    >
      <div className="rounded-xl bg-tile px-4 py-3 text-[13px] leading-[1.6]" data-testid="journal-sheet">
        <div>
          <span className="font-medium text-ink">Cửa website cần:</span> <span className="text-ink-soft">{DOOR_OF_ROLE[role]}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="font-medium text-ink">Trạng thái cửa:</span>
          {door ? <Badge tone={door.door.state === "ready" ? "green" : door.door.state === "missing" ? "red" : door.door.state === "old" ? "amber" : "gray"}>{door.door.state}</Badge> : <Badge tone="gray" dot={false}>chưa đọc</Badge>}
          {door?.door.reason && <span className="text-[12px] text-ink-soft">lý do: {door.door.reason}</span>}
        </div>
        {door && door.door.state !== "ready" && (
          <p className="mt-1 text-[12px] text-amber-700">Sửa ở đâu: website › Channel Gateway › MCP (kiểm plugin Zalo Brain), rồi bấm "Đọc lại" trên trang Tools.</p>
        )}
      </div>

      <div className="rounded-xl bg-tile px-4 py-3 text-[13px]">
        <div className="mb-2 font-medium text-ink">7 ngày qua của số này</div>
        {busy ? (
          <p className="text-ink-soft">Đang đọc…</p>
        ) : error ? (
          <p className="text-red-600">{error}</p>
        ) : !usage || fns.length === 0 ? (
          <p className="text-ink-soft">Chưa có lời gọi nào được ghi lại (trace bắt đầu từ bản 0.131).</p>
        ) : (
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-ink-soft">
                <th className="py-1 font-medium">Chức năng</th>
                <th className="py-1 text-right font-medium">Lời gọi</th>
                <th className="py-1 text-right font-medium">Bị chặn</th>
                <th className="py-1 text-right font-medium">Từ gói</th>
                <th className="py-1 text-right font-medium">TB ms</th>
              </tr>
            </thead>
            <tbody>
              {fns.map(([fn, u]) => (
                <tr key={fn} className="border-t border-line">
                  <td className="py-1 text-ink">{FN_LABEL[fn] ?? fn}</td>
                  <td className="py-1 text-right">{u.calls}</td>
                  <td className={`py-1 text-right ${u.refused ? "text-red-600" : ""}`}>{u.refused}</td>
                  <td className="py-1 text-right">{u.from_pack}</td>
                  <td className="py-1 text-right">{u.avg_ms}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {usage?.last_error && (
          <p className="mt-2 text-[12px] text-ink-soft">
            Lỗi gần nhất: <code className="rounded bg-surface px-1">{usage.last_error.code ?? "không rõ mã"}</code> · {FN_LABEL[usage.last_error.fn] ?? usage.last_error.fn} · cửa {usage.last_error.door} · {usage.last_error.at.slice(0, 16).replace("T", " ")}
          </p>
        )}
        {usage?.truncated && <p className="mt-1 text-[12px] text-ink-soft">Chỉ tính 2.000 lượt gần nhất.</p>}
      </div>
    </ToolModalShell>
  );
}
