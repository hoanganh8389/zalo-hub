/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-12 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27 (doc 70 §3.1) — tab "Lượt gần đây": thẻ "MPR deep research" (việc da_… của số:
// chờ / xong / lỗi / huỷ / mất, quá 15 phút ⇒ có thể đã mất) + 20 lượt cuối với chuỗi tool → tham số → kết quả tóm tắt và các lần gọi MCP thật sang site.
import { useCallback, useEffect, useState } from "react";
import { clientMcpApi, type ClientMcpDeepJobs, type ClientMcpTurns } from "../../dashboard-api-client";
import { Badge, EmptyRow, TableShell } from "../../shared/ui-bits";

const VERTICAL: Record<string, string> = {
  notebooks: "sổ ghi chú", nutri: "dinh dưỡng", med: "y khoa", astro: "lá số", law: "pháp luật", tax: "thuế", gov: "chính sách", scholar: "học thuật",
  woo_bizops: "bán hàng", crm_customer: "khách hàng", products: "sản phẩm", quick: "web nhanh", deep: "web sâu", social: "mạng xã hội", company: "doanh nghiệp",
};
const STATUS: Record<string, { label: string; tone: "green" | "red" | "amber" | "gray" }> = {
  queued: { label: "đang chờ", tone: "amber" },
  done: { label: "xong", tone: "green" },
  failed: { label: "lỗi", tone: "red" },
  cancelled: { label: "chủ huỷ", tone: "gray" },
  lost: { label: "mất (≥ 30 phút)", tone: "red" },
};
const vn = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

function DeepJobsCard({ tenantId, accountId }: { tenantId: number; accountId: string }) {
  const [d, setD] = useState<ClientMcpDeepJobs | null>(null);
  const [loi, setLoi] = useState("");
  useEffect(() => {
    clientMcpApi.deepJobs(tenantId, accountId).then(setD).catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId]);
  return (
    <section className="mb-5 rounded-xl border border-line bg-surface p-4" data-client-mcp-deepjobs>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-ink">MPR deep research (việc nền trên website)</h3>
        {d && (
          <span className="text-[12px] text-ink-soft" data-client-mcp-deepjobs-summary>
            24 giờ: {d.summary.done} xong · {d.summary.failed} lỗi · {d.summary.queued} đang chờ{d.summary.overdue ? ` (${d.summary.overdue} quá 15 phút)` : ""} · {d.summary.cancelled} huỷ · {d.summary.lost} mất
          </span>
        )}
      </div>
      {loi && <div className="text-[13px] text-red-700">{loi}</div>}
      <TableShell headers={["Lúc", "Mảng", "Câu hỏi", "Sổ", "Luật", "Trạng thái", "Kết quả"]} minWidth={860}>
        {d && d.items.length === 0 && <EmptyRow colSpan={7} text="Chưa có việc MPR nào được ghi (sổ việc có từ bản 0.99 vòng 3)" />}
        {(d?.items ?? []).map((j) => (
          <tr key={j.jobId} className="border-b border-line/60 last:border-0" data-client-mcp-deepjob={j.jobId} data-status={j.status}>
            <td className="px-3 py-2 text-[12px] text-ink-soft">{vn(j.createdAt)}</td>
            <td className="px-3 py-2 text-[13px]">{VERTICAL[j.vertical] ?? j.vertical}</td>
            <td className="max-w-[320px] truncate px-3 py-2 text-[13px] text-ink" title={j.question}>
              {j.question}
            </td>
            <td className="px-3 py-2 text-[12px] text-ink-soft">{j.notebookIds.length ? `${j.notebookIds.length} sổ` : "TwinBrain tự chọn"}</td>
            <td className="px-3 py-2 font-mono text-[12px] text-ink-soft">{j.routeRule || "-"}</td>
            <td className="px-3 py-2">
              <Badge tone={j.overdue ? "red" : STATUS[j.status]?.tone ?? "gray"}>{j.overdue ? "có thể đã mất" : STATUS[j.status]?.label ?? j.status}</Badge>
            </td>
            <td className="px-3 py-2 text-[12px] text-ink-soft">
              {j.status === "queued" ? `chờ ${Math.round(j.waitingS / 60)} phút` : j.status === "done" || j.status === "cancelled" ? `${j.durationS} s · ${j.citations} nguồn · ${j.answerChars} ký tự` : j.errorCode || "-"}
            </td>
          </tr>
        ))}
      </TableShell>
    </section>
  );
}

export function TurnsTab({ tenantId, accountId }: { tenantId: number; accountId: string }) {
  const [d, setD] = useState<ClientMcpTurns | null>(null);
  const [loi, setLoi] = useState("");
  const tai = useCallback(() => {
    clientMcpApi.turns(tenantId, accountId, 20).then(setD).catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId]);
  useEffect(() => tai(), [tai]);
  return (
    <div data-client-mcp-tab="turns">
      <DeepJobsCard tenantId={tenantId} accountId={accountId} />
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[14px] font-semibold text-ink">20 lượt gần nhất</h3>
        <button type="button" onClick={tai} className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-tile">
          ↻ Tải lại
        </button>
      </div>
      {loi && <div className="mb-2 text-[13px] text-red-700">{loi}</div>}
      {d && d.items.length === 0 && <div className="text-[13px] text-ink-soft">Số này chưa có lượt nào.</div>}
      <div className="grid gap-3">
        {(d?.items ?? []).map((t) => (
          <article key={t.id} className="rounded-xl border border-line bg-surface p-3" data-client-mcp-turn={t.id}>
            <div className="mb-1.5 text-[12px] text-ink-soft">
              {vn(t.at)} · hội thoại {t.thread}
              {t.role ? ` · ${t.role === "owner" ? "chủ" : t.role === "staff" ? "nhân sự" : "khách"}` : ""} · {t.chain.length} tool · {t.mcp_calls.length} lần gọi site
            </div>
            {t.chain.length === 0 && <div className="text-[13px] text-ink-soft">Không gọi tool.</div>}
            <ol className="grid gap-1.5">
              {t.chain.map((c, i) => (
                <li key={i} className="text-[13px]" data-client-mcp-chain={c.tool}>
                  <span className="font-mono font-semibold text-ink">{c.tool}</span>
                  {c.hong && (
                    <span className="ml-1.5 align-middle">
                      <Badge tone="red" dot={false}>
                        hỏng
                      </Badge>
                    </span>
                  )}
                  <div className="font-mono text-[12px] text-ink-soft">→ {c.input}</div>
                  <div className="text-[12px] text-ink-soft">← {c.output}</div>
                </li>
              ))}
            </ol>
            {t.mcp_calls.length > 0 && (
              <div className="mt-2 border-t border-line/60 pt-2 text-[12px] text-ink-soft">
                Gọi site:{" "}
                {t.mcp_calls.map((m, i) => (
                  <span key={i} className="mr-3 inline-block" data-client-mcp-turn-call={m.tool}>
                    <span className="font-mono text-ink">{m.tool}</span> {m.ok ? "ok" : m.code ?? "lỗi"}
                    {m.items !== undefined ? ` · ${m.items} mục` : ""} · {m.ms} ms{m.args ? ` · ${JSON.stringify(m.args).slice(0, 160)}` : ""}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
