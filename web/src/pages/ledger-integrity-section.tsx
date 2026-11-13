/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C6 — khối "Toàn vẹn": chốt ngày theo tenant, Hub ack / lệch đối soát, tenant chưa chốt,
// kiểm chuỗi băm theo yêu cầu (một tenant, ≤ 31 ngày - không chạy tự động trên cả sổ). Ngày quá 400 ngày còn giữ vì chưa đủ hai phía ack (B15).
import { useEffect, useState } from "react";
import { LedgerProviderCoverageBlock } from "./ledger-provider-coverage-block"; // [2026-10-13 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
import { fmtUsd, ledgerApi, type CloseView, type VerifyResult } from "../ledger-api-client";
import { ClientLabel, fmtNum, useUrlFilters } from "../shared/client-tree";
import { Badge, formatTime } from "../shared/ui-bits";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function hubTone(s: string | null): "green" | "red" | "amber" | "gray" {
  return s === "match" ? "green" : s === "gap" || s === "mismatch" ? "red" : s ? "amber" : "gray";
}

const REASON: Record<string, string> = {
  seq_gap: "thiếu seq (hàng bị xoá)",
  prev_hash: "prev_hash lệch",
  row_hash: "băm tính lại khác (hàng bị sửa)",
  anchor_missing: "mất mỏ neo trước khoảng",
  head_mismatch: "đầu sổ không trỏ hàng cuối",
};

export function LedgerIntegritySection() {
  const f = useUrlFilters();
  const yesterday = isoDay(new Date(Date.now() - 86_400_000));
  const fromDay = f.get("from_day") || isoDay(new Date(Date.now() - 7 * 86_400_000));
  const toDay = f.get("to_day") || yesterday;
  const [data, setData] = useState<{ rows: CloseView[]; missing: { tenant_id: number; client?: CloseView["client"] }[]; held_past_retention: number } | null>(null);
  const [loi, setLoi] = useState("");
  const [checks, setChecks] = useState<Record<number, VerifyResult | "running" | string>>({});

  useEffect(() => {
    ledgerApi
      .closes(fromDay, toDay)
      .then((r) => {
        setData(r);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, [fromDay, toDay]);

  const run = (tenant: number) => {
    setChecks((c) => ({ ...c, [tenant]: "running" }));
    ledgerApi
      .verify(tenant, fromDay, toDay)
      .then((r) => setChecks((c) => ({ ...c, [tenant]: r })))
      .catch((e: Error) => setChecks((c) => ({ ...c, [tenant]: e.message })));
  };

  const tenants = data ? [...new Map([...data.rows.map((r) => [r.tenant_id, r.client] as const), ...data.missing.map((m) => [m.tenant_id, m.client] as const)]).entries()] : [];
  const bad = data?.rows.filter((r) => r.hub_status === "gap" || r.hub_status === "mismatch") ?? [];

  return (
    <div className="grid gap-4" data-ledger-integrity="1">
      <LedgerProviderCoverageBlock /> {/* [2026-10-13 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 */}
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <label className="flex items-center gap-1 text-ink-soft">
          Từ
          <input type="date" className="gc-input w-auto py-1" value={fromDay} max={toDay} onChange={(e) => f.set({ from_day: e.target.value })} />
        </label>
        <label className="flex items-center gap-1 text-ink-soft">
          đến
          <input type="date" className="gc-input w-auto py-1" value={toDay} min={fromDay} onChange={(e) => f.set({ to_day: e.target.value })} />
        </label>
        <span className="text-[12px] text-ink-soft">tối đa 31 ngày mỗi lần kiểm</span>
      </div>
      {loi && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {data && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="gc-card px-4 py-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Ngày đã chốt</div>
            <div className="text-[22px] font-bold tabular-nums">{fmtNum(data.rows.length)}</div>
          </div>
          <div className="gc-card px-4 py-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Hub chưa ack</div>
            <div className="text-[22px] font-bold tabular-nums">{fmtNum(data.rows.filter((r) => r.tenant_id > 0 && !r.hub_ack_at).length)}</div>
          </div>
          <div className="gc-card px-4 py-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Lệch đối soát</div>
            <div className={`text-[22px] font-bold tabular-nums ${bad.length ? "text-brand-600" : ""}`}>{fmtNum(bad.length)}</div>
          </div>
          <div className="gc-card px-4 py-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Quá 400 ngày còn giữ</div>
            <div className="text-[22px] font-bold tabular-nums">{fmtNum(data.held_past_retention)}</div>
            <div className="text-[12px] text-ink-soft">chờ Hub + site ack đủ</div>
          </div>
        </div>
      )}

      {data && (
        <div className="gc-card overflow-x-auto p-0">
          <div className="px-4 pt-4 text-[15px] font-semibold text-ink">Kiểm chuỗi băm theo tenant</div>
          <table className="mt-2 w-full min-w-[760px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                {["Client", "Chốt ngày cuối", "Kết quả", ""].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tenants.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-3 text-ink-soft">
                    Chưa có tenant nào có sổ.
                  </td>
                </tr>
              )}
              {tenants.map(([id, client]) => {
                const c = checks[id];
                const missing = data.missing.some((m) => m.tenant_id === id);
                return (
                  <tr key={id} className="border-b border-line/60" data-ledger-verify-tenant={id}>
                    <td className="px-3 py-2">
                      <ClientLabel client={client} tenantId={id} />
                    </td>
                    <td className="px-3 py-2">{missing ? <Badge tone="amber">chưa chốt {toDay}</Badge> : <Badge tone="green">đã chốt</Badge>}</td>
                    <td className="px-3 py-2">
                      {c === undefined ? (
                        <span className="text-ink-soft">—</span>
                      ) : c === "running" ? (
                        <span className="text-ink-soft">Đang kiểm…</span>
                      ) : typeof c === "string" ? (
                        <span className="text-red-700">{c}</span>
                      ) : c.ok ? (
                        <Badge tone="green">ok · {fmtNum(c.checked)} hàng</Badge>
                      ) : (
                        <Badge tone="red">
                          hỏng từ seq {c.first_bad_seq} · {REASON[c.reason ?? ""] ?? c.reason}
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" disabled={c === "running"} className="rounded-lg border border-line px-2.5 py-1 text-[12px] hover:bg-tile disabled:opacity-50" onClick={() => run(id)}>
                        Kiểm băm
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="gc-card overflow-x-auto p-0">
          <div className="px-4 pt-4 text-[15px] font-semibold text-ink">Chốt ngày (ledger-close@1)</div>
          <table className="mt-2 w-full min-w-[1000px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                {["Ngày", "Client", "Seq", "Hàng", "Tool", "Token tính phí", "Giá vốn", "Doanh thu", "Chốt lúc", "Hub"].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-3 py-3 text-ink-soft">
                    Chưa có ngày nào được chốt trong khoảng (chốt chạy sau 00:10 mỗi ngày).
                  </td>
                </tr>
              )}
              {data.rows.map((r) => (
                <tr key={`${r.tenant_id}-${r.day}`} className={`border-b border-line/60 ${r.hub_status === "gap" || r.hub_status === "mismatch" ? "bg-brand-50" : ""}`}>
                  <td className="whitespace-nowrap px-3 py-2">{r.day}</td>
                  <td className="px-3 py-2">
                    <ClientLabel client={r.client} tenantId={r.tenant_id} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-ink-soft">{r.rows ? `${r.first_seq}…${r.last_seq}` : "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(r.rows)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(r.tool_calls)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(r.sum_billed_tokens)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtUsd(r.sum_cost_usd)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtUsd(r.sum_revenue_usd)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-soft">{formatTime(r.closed_at)}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.tenant_id <= 0 ? (
                      <span className="text-ink-soft">nội bộ</span>
                    ) : (
                      <Badge tone={hubTone(r.hub_status)}>{r.hub_status ? `${r.hub_status}${r.hub_ack_at ? ` · ${formatTime(r.hub_ack_at)}` : ""}` : "chờ Hub ack"}</Badge>
                    )}
                    {r.purged_at && <span className="ml-2 text-[12px] text-ink-soft">đã xoá hàng (giữ dòng chốt)</span>}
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
