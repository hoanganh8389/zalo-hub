/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:41 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1 — khung A "Client & MCP": 5 ô tổng · chip (Tất cả · Cần xem · Lệch bản · Lỗi MCP) ·
// bảng client (R-CLIENT-TREE: Client › số/kênh). Bộ lọc nằm trên URL (?chip=) để gửi link mở đúng chỗ. Xem thì không gọi site.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { clientMcpApi, type ClientMcpList, type ClientMcpRow } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { ClientLabel, FilterChips, fmtNum, GroupDot, SummaryTile, useUrlFilters } from "../shared/client-tree";
import { IconPlug } from "../shared/dashboard-icons";
import { Badge, EmptyRow, TableShell } from "../shared/ui-bits";
import type { PlatformGroupKey } from "../tree-api-client";
import { ATTENTION_LABEL, clientMatchesChip, clockOf, fmtBytes, type ClientChip } from "./client-mcp-labels";

function McpCell({ r }: { r: ClientMcpRow }) {
  if (r.mcp.ok === null) return <span className="text-[12px] text-ink-soft">chưa gọi tools/list</span>;
  if (r.mcp.ok)
    return (
      <span className="text-[13px] text-ink">
        <Badge tone="green">{fmtNum(r.mcp.tools ?? 0)} tool</Badge>
        <span className="ml-1.5 text-[11px] text-ink-soft">lúc {clockOf(r.mcp.last_list_at)}</span>
      </span>
    );
  return (
    <span className="grid gap-0.5">
      <Badge tone="red">{r.mcp.last_error_code ?? "lỗi"}</Badge>
      <span className="text-[11px] text-ink-soft">
        {r.mcp.failures_5m} lần lỗi / 5 phút · trả lời bằng gói (giảm cấp)
      </span>
    </span>
  );
}

export function ClientMcpListPage() {
  const f = useUrlFilters();
  const chip = (f.get("chip") as ClientChip) || "";
  const [data, setData] = useState<ClientMcpList | null>(null);
  const [loi, setLoi] = useState("");
  const [dangTai, setDangTai] = useState(false);

  const tai = useCallback(() => {
    setDangTai(true);
    clientMcpApi
      .list()
      .then((d) => {
        setData(d);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message))
      .finally(() => setDangTai(false));
  }, []);
  useEffect(tai, [tai]);

  const rows = (data?.clients ?? []).filter((r) => clientMatchesChip(r.attention, chip));
  const t = data?.totals;
  const dem = (c: ClientChip) => (data?.clients ?? []).filter((r) => clientMatchesChip(r.attention, c)).length;

  return (
    <div data-client-mcp-page="list">
      <PageHeader
        icon={IconPlug}
        title="Client & MCP"
        subtitle="Mỗi client (domain + khoá) đã đưa gì cho cell: công cụ MCP của website, các gói dữ liệu, kịch bản Automation - đã đồng bộ chưa, có lỗi gì. Chỉ xem và tải lại; sửa ở website của client."
        aside={
          <button type="button" onClick={tai} disabled={dangTai} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-tile disabled:opacity-50">
            {dangTai ? "Đang tải..." : "↻ Làm mới"}
          </button>
        }
      />

      {loi && <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5" data-client-mcp-tiles="list">
        <span data-client-mcp-tile="clients">
          <SummaryTile label="Client" value={fmtNum(t?.clients ?? 0)} sub={`${fmtNum(t?.numbers ?? 0)} số`} />
        </span>
        <span data-client-mcp-tile="mcp">
          <SummaryTile label="MCP 5 phút" value={fmtNum(t?.mcp_5m ?? 0)} sub={`${fmtNum(t?.failures_5m ?? 0)} lỗi · ${fmtNum(t?.timeouts_5m ?? 0)} quá giờ`} danger={(t?.failures_5m ?? 0) > 0} />
        </span>
        <span data-client-mcp-tile="packs">
          <SummaryTile label="Gói đang giữ" value={fmtNum(t?.packs ?? 0)} sub={`${fmtBytes(t?.pack_bytes)} / ${fmtBytes(t?.pack_cap)}`} />
        </span>
        <span data-client-mcp-tile="scenarios">
          <SummaryTile label="Kịch bản" value={fmtNum(t?.scenarios ?? 0)} sub={`${fmtNum(t?.not_configured ?? 0)} chưa dùng được`} />
        </span>
        <span data-client-mcp-tile="attention">
          <SummaryTile label="Cần xem" value={fmtNum(t?.attention ?? 0)} sub="lệch bản · lỗi tools/list · vượt trần" danger={(t?.attention ?? 0) > 0} active={chip === "attention"} onClick={() => f.set({ chip: chip === "attention" ? "" : "attention" })} />
        </span>
      </div>

      <div className="mb-3" data-client-mcp-chips="list">
        <FilterChips<Exclude<ClientChip, "">>
          label="Lọc"
          value={chip}
          onChange={(v) => f.set({ chip: v })}
          options={[
            { value: "", label: "Tất cả", count: data?.clients.length ?? 0 },
            { value: "attention", label: "Cần xem", count: dem("attention") },
            { value: "drift", label: "Lệch bản", count: dem("drift") },
            { value: "mcp", label: "Lỗi MCP", count: dem("mcp") },
          ]}
        />
      </div>

      <TableShell headers={["Client", "Số / kênh", "MCP (tools/list)", "Gói dữ liệu", "Kịch bản", "Đồng bộ gần nhất", ""]} minWidth={980}>
        {rows.length === 0 && <EmptyRow colSpan={7} text={data ? "Không có client nào khớp bộ lọc" : "Đang tải..."} />}
        {rows.map((r) => (
          <tr key={r.tenant_id} className="border-b border-line/60 align-top last:border-0 hover:bg-tile/40" data-client-mcp-row={r.tenant_id} data-client-mcp-attention={r.attention.join(",")}>
            <td className="px-4 py-3">
              <ClientLabel tenantId={r.tenant_id} client={{ tenantId: r.tenant_id, key: r.client.key, domain: r.client.domain, label: r.client.domain || r.client.key }} />
              {r.client.plan && <div className="mt-0.5 text-[11px] text-ink-soft">gói {r.client.plan}</div>}
            </td>
            <td className="px-4 py-3">
              <div className="grid gap-1">
                {r.numbers.map((n) => (
                  <span key={n.account_id} className="inline-flex items-center gap-1.5 text-[13px] text-ink">
                    <GroupDot group={n.group as PlatformGroupKey} />
                    {n.label}
                  </span>
                ))}
                {r.numbers.length === 0 && <span className="text-[12px] text-ink-soft">chưa có số</span>}
              </div>
            </td>
            <td className="px-4 py-3">
              <McpCell r={r} />
            </td>
            <td className="px-4 py-3 text-[13px]">
              <div className="text-ink">
                {fmtNum(r.packs.total)} gói · {fmtBytes(r.packs.bytes)}
              </div>
              {r.packs.capped && <Badge tone="red">vượt trần, giữ bản cũ</Badge>}
              {r.packs.ok === false && !r.packs.capped && <Badge tone="red">lần kéo gần nhất lỗi</Badge>}
            </td>
            <td className="px-4 py-3 text-[13px]">
              {r.scenarios.compare === "none" ? (
                <span className="text-ink-soft">chưa có Automation</span>
              ) : (
                <div className="grid gap-1">
                  {r.scenarios.compare === "site_newer" ? <Badge tone="amber">lệch: site báo bản mới</Badge> : <Badge tone="green">{fmtNum(r.scenarios.count)} kịch bản</Badge>}
                  {r.scenarios.not_configured > 0 && <span className="text-[11px] text-amber-700">{r.scenarios.not_configured} chưa dùng được</span>}
                </div>
              )}
            </td>
            <td className="px-4 py-3 text-[12px] text-ink-soft">
              {clockOf(r.last_sync_at)}
              {r.attention.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {r.attention.map((a) => (
                    <span key={a} className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800">
                      {ATTENTION_LABEL[a] ?? a}
                    </span>
                  ))}
                </div>
              )}
            </td>
            <td className="px-4 py-3 text-right">
              <Link to={`/client-mcp/${r.tenant_id}`} className="rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-brand-700 hover:bg-brand-50" data-client-mcp-open={r.tenant_id}>
                Mở
              </Link>
            </td>
          </tr>
        ))}
      </TableShell>

      <p className="mt-3 text-[12px] text-ink-soft">
        Cây theo R-CLIENT-TREE: Client (domain + khoá) › số / kênh › mục. Nguồn: bảng gói + bộ đếm MCP + cache tools/list của cell - không gọi site khi chỉ xem.
      </p>
    </div>
  );
}
