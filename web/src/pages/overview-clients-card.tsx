/**
 * Bizcity Central Brain - Overview "Theo client": today's numbers of every client (domain + k-key), one row each.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — per-client tracking on the Overview page; the table scrolls inside the card, never the page
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClientLabel, fmtCompact, fmtNum } from "../shared/client-tree";
import { IconUsers } from "../shared/dashboard-icons";
import { Badge, formatTime, SectionCard } from "../shared/ui-bits";
import { treeApi, type OverviewClientRow } from "../tree-api-client";
import { bizcitySessionsLinkOf } from "./overview-clients-link";
import { fmtUsd } from "../ledger-api-client"; // [2026-10-13 03:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2

// [2026-10-13 03:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — + 3 cột sổ cái (tính phí, giá vốn, doanh thu hôm nay); thứ tự giữ theo token thật
const HEADERS = ["Client", "Kênh", "Tin nhắn hôm nay", "Lượt agent", "Token hôm nay", "Tính phí", "Giá vốn", "Doanh thu", "Session đang mở", "Lỗi hôm nay", "Hoạt động gần nhất"];

export function OverviewClientsCard() {
  const [rows, setRows] = useState<OverviewClientRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    treeApi
      .overviewClients()
      .then((r) => setRows(r.items))
      .catch(() => setFailed(true));
  }, []);

  return (
    <SectionCard icon={IconUsers} title="Theo client" subtitle="Mức dùng hôm nay của từng site - bấm một dòng để xem Sessions của client đó">
      {failed ? (
        <p className="text-[13px] text-ink-soft">Không tải được số liệu theo client.</p>
      ) : rows === null ? (
        <p className="text-[13px] text-ink-soft">Đang tải...</p>
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-ink-soft">Chưa có client nào.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[1120px] text-left text-[14px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                {HEADERS.map((h, i) => (
                  <th key={h} className={`whitespace-nowrap px-3 py-2.5 font-semibold ${i >= 2 && i <= 9 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const link = bizcitySessionsLinkOf(r.client.tenantId);
                return (
                  <tr
                    key={r.client.tenantId}
                    role="link"
                    tabIndex={0}
                    onClick={() => navigate(link)}
                    onKeyDown={(e) => (e.key === "Enter" ? navigate(link) : undefined)}
                    className="cursor-pointer border-b border-line last:border-b-0 hover:bg-tile"
                  >
                    <td className="max-w-[260px] px-3 py-2.5">
                      <ClientLabel client={r.client} tenantId={r.client.tenantId} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                      <Badge tone={r.channels.total === 0 ? "gray" : r.channels.online === r.channels.total ? "green" : r.channels.online > 0 ? "amber" : "red"}>
                        {r.channels.online}/{r.channels.total}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtNum(r.messagesToday)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtNum(r.agentTurnsToday)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums" title={`${fmtNum(r.tokensToday.in)} vào / ${fmtNum(r.tokensToday.out)} ra`}>
                      {fmtCompact(r.tokensToday.in + r.tokensToday.out)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.ledgerToday ? fmtCompact(r.ledgerToday.billedTokens) : "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.ledgerToday ? fmtUsd(r.ledgerToday.costUsd) : "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.ledgerToday ? fmtUsd(r.ledgerToday.revenueUsd) : "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtNum(r.sessionsActive)}</td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${r.errorsToday > 0 ? "font-semibold text-red-600" : ""}`}>
                      {fmtNum(r.errorsToday)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">{formatTime(r.lastActivityAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}
