/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C7 — tab Nhật ký đồng bộ: chip loại · bảng · [Tải JSON] đúng bộ lọc đang chọn.
// Câu nhắn của khớp kịch bản đã cắt 60 + che SĐT/email ở cell, và ẩn hẳn với số của tenant (tenant-redact).
import { useCallback, useEffect, useState } from "react";
import { clientMcpApi, type ClientMcpLog, type ClientMcpLogKind, type ClientMcpLogRow } from "../../dashboard-api-client";
import { FilterChips } from "../../shared/client-tree";
import { taiXuongJson } from "../../shared/download-json-file";
import { Badge, EmptyRow, TableShell } from "../../shared/ui-bits";
import { clockOf, LOG_KIND_LABEL, logFileName, OUTCOME_LABEL } from "../client-mcp-labels";

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function chiTiet(r: ClientMcpLogRow): string {
  const d = r.detail;
  if (r.kind === "invalidate") return `kinds=[${arr(d.kinds).join(", ")}]${d.reason ? ` · lý do ${String(d.reason)}` : ""}`;
  if (r.kind === "pack_sync") {
    const errs = Array.isArray(d.errors) ? (d.errors as { kind: string; code: string }[]).map((e) => `${e.kind}:${e.code}`) : [];
    return [`mã ${String(d.code ?? "")}`, arr(d.pulled).length ? `kéo ${arr(d.pulled).join(", ")}` : "", arr(d.unchanged).length ? `${arr(d.unchanged).length} gói không đổi` : "", errs.length ? `lỗi ${errs.join(", ")}` : "", d.capped ? "vượt trần" : ""]
      .filter(Boolean)
      .join(" · ");
  }
  if (r.kind === "tools_list") return r.ok ? `${String(d.tools ?? 0)} tool` : `lỗi ${String(d.code ?? "")}`;
  // [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — thư Lịch của site: loại việc · trạng thái · đã giao chưa / lý do
  if (r.kind === "job_result" || r.kind === "job_due") {
    const giao = d.delivered === true ? " · đã giao" : d.skip ? ` · chưa giao (${String(d.skip)})` : "";
    return `${String(d.event_type ?? "")} · ${String(d.status ?? "")}${d.job_status ? ` · ${String(d.job_status)}` : ""}${d.code ? ` · ${String(d.code)}` : ""}${giao}`;
  }
  const top = Array.isArray(d.top) ? (d.top as { slug: string; score: number; strength: string }[]).map((t) => `${t.slug} ${t.score} (${t.strength})`).join(", ") : "";
  return `${String(d.role ?? "")} · "${String(d.text_preview ?? "")}" · ${top || "không khớp"} · would=${String(d.would ?? "")}`;
}

export function LogTab({ tenantId, accountId }: { tenantId: number; accountId: string }) {
  const [kind, setKind] = useState<ClientMcpLogKind | "">("");
  const [data, setData] = useState<ClientMcpLog | null>(null);
  const [loi, setLoi] = useState("");

  const tai = useCallback(() => {
    clientMcpApi
      .log(tenantId, accountId, kind, 200)
      .then((d) => {
        setData(d);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId, kind]);
  useEffect(tai, [tai]);

  return (
    <div data-client-mcp-tab="log">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <FilterChips<ClientMcpLogKind>
          label="Loại"
          value={kind}
          onChange={setKind}
          options={[{ value: "" as const, label: "Tất cả" }, ...(["invalidate", "pack_sync", "tools_list", "job_result", "job_due", "scenario_match"] as const).map((k) => ({ value: k, label: LOG_KIND_LABEL[k] }))]}
        />
        <button
          type="button"
          disabled={!data}
          onClick={() => data && void taiXuongJson(logFileName(tenantId), data)}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-tile disabled:opacity-50"
          data-client-mcp-action="download-log"
        >
          Tải JSON
        </button>
      </div>
      {loi && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}
      <TableShell headers={["Lúc", "Loại", "Chi tiết", "Kết quả"]} minWidth={860}>
        {data && data.items.length === 0 && <EmptyRow colSpan={4} text="Chưa có sự kiện nào (nhật ký đồng bộ giữ trong bộ nhớ, mất khi cell khởi động lại)" />}
        {(data?.items ?? []).map((r, i) => (
          <tr key={`${r.at}-${i}`} className="border-b border-line/60 last:border-0" data-client-mcp-log={r.kind}>
            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[12px] text-ink-soft">{clockOf(r.at)}</td>
            <td className="px-4 py-2.5 text-[13px] text-ink">{LOG_KIND_LABEL[r.kind] ?? r.kind}</td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft">{chiTiet(r)}</td>
            <td className="px-4 py-2.5">
              {r.kind === "scenario_match" ? (
                <Badge tone={r.ok ? "green" : "amber"}>{OUTCOME_LABEL[String(r.detail.outcome)] ?? String(r.detail.outcome)}</Badge>
              ) : (
                <Badge tone={r.ok ? "green" : "red"}>{r.ok ? "ok" : "lỗi"}</Badge>
              )}
            </td>
          </tr>
        ))}
      </TableShell>
      <p className="mt-3 text-[12px] text-ink-soft">
        Gộp sự kiện site báo đổi, kéo gói, tools/list (giữ trong bộ nhớ 7 ngày, ≤ 200 dòng/số) + nhật ký nhận diện kịch bản (7 ngày, ≤ 500 dòng/số). Câu nhắn cắt 60 ký tự và che số điện thoại/email.
      </p>
    </div>
  );
}
