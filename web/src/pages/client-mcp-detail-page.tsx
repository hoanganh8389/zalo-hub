/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C2 — khung B: crumb · chọn số · [Tải lại tất cả từ site] · 5 ô tổng · 5 tab
// (Tools MCP / Gói dữ liệu / Kịch bản / Thử câu / Nhật ký đồng bộ). Số + tab nằm trên URL (?account_id=&tab=) để gửi link mở đúng chỗ.
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { clientMcpApi, type ClientMcpDetail } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { fmtNum, GroupDot, SummaryTile, useUrlFilters } from "../shared/client-tree";
import { IconPlug } from "../shared/dashboard-icons";
import type { PlatformGroupKey } from "../tree-api-client";
import { clockOf, fmtBytes } from "./client-mcp-labels";
import { LogTab } from "./client-mcp-tabs/log-tab";
import { PacksTab } from "./client-mcp-tabs/packs-tab";
import { ScenariosTab } from "./client-mcp-tabs/scenarios-tab";
import { ToolsTab } from "./client-mcp-tabs/tools-tab";
import { TryTab } from "./client-mcp-tabs/try-tab";
import { TurnsTab } from "./client-mcp-tabs/turns-tab"; // [2026-10-12 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27

const TABS = [
  { id: "tools", label: "Tools MCP" },
  { id: "packs", label: "Gói dữ liệu" },
  { id: "scenarios", label: "Kịch bản" },
  { id: "try", label: "Thử câu" },
  { id: "turns", label: "Lượt gần đây" },
  { id: "log", label: "Nhật ký đồng bộ" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export function ClientMcpDetailPage() {
  const tenantId = Number(useParams().tenantId);
  const f = useUrlFilters();
  const accountParam = f.get("account_id");
  const tab = (TABS.some((t) => t.id === f.get("tab")) ? f.get("tab") : "tools") as TabId;
  const [d, setD] = useState<ClientMcpDetail | null>(null);
  const [loi, setLoi] = useState("");
  const [keo, setKeo] = useState("");
  const [counts, setCounts] = useState<Partial<Record<TabId, number>>>({});
  const [ver, setVer] = useState(0);

  const tai = useCallback(() => {
    clientMcpApi
      .detail(tenantId, accountParam || undefined)
      .then((r) => {
        setD(r);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountParam]);
  useEffect(tai, [tai]);

  const accountId = d?.account.account_id ?? "";

  const pull = useCallback(async () => {
    if (!accountId) return;
    setKeo("Đang kéo…");
    try {
      const r = await clientMcpApi.pull(tenantId, accountId);
      const rep = r.report;
      setKeo(
        r.ok
          ? `✓ ${rep.pulled.length ? `đã kéo ${rep.pulled.join(", ")}` : "không có gói đổi"} · bỏ cache tools/list (${r.tools_invalidated})`
          : `✗ ${rep.code}${rep.errors.length ? ` · ${rep.errors.map((e) => `${e.kind}:${e.code}`).join(", ")}` : ""} - giữ bản cũ`,
      );
    } catch (e) {
      setKeo(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
    tai();
    setVer((v) => v + 1);
  }, [tenantId, accountId, tai]);

  const setCount = useCallback((id: TabId) => (n: number) => setCounts((c) => (c[id] === n ? c : { ...c, [id]: n })), []);
  const [onTools] = useState(() => setCount("tools"));
  const [onPacks] = useState(() => setCount("packs"));
  const [onScen] = useState(() => setCount("scenarios"));

  const t = d?.totals;
  const domain = d?.client.domain || d?.client.key || `k-${tenantId}`;

  return (
    <div data-client-mcp-page="detail" data-client-mcp-tenant={tenantId}>
      <div className="mb-2 text-[13px] text-ink-soft" data-client-mcp-crumb="1">
        <Link to="/client-mcp" className="text-brand-700 hover:underline">
          Client &amp; MCP
        </Link>{" "}
        › <span className="text-ink">{domain}</span>
        {d && (
          <>
            {" "}
            › <span className="text-ink">{d.account.label}</span>
          </>
        )}
      </div>
      <PageHeader
        icon={IconPlug}
        title={domain}
        subtitle={`${d?.client.key ?? ""}${d?.client.plan ? ` · gói ${d.client.plan}` : ""}${d ? ` · ${d.owner.has_principal ? "có chủ tài khoản" : "chưa có chủ tài khoản"}${d.owner.staff ? ` · ${d.owner.staff} nhân sự` : ""}` : ""}`}
        aside={
          <div className="flex flex-col items-end gap-1">
            <button type="button" onClick={() => void pull()} disabled={!accountId} className="rounded-lg bg-brand-500 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50" data-client-mcp-action="pull">
              ⇣ Tải lại tất cả từ site
            </button>
            {keo && <span className="text-[12px] text-ink-soft" data-client-mcp-pull-result="1">{keo}</span>}
          </div>
        }
      />

      {loi && <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}

      {d && d.numbers.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Chọn số">
          {d.numbers.map((n) => (
            <button
              key={n.account_id}
              type="button"
              aria-pressed={n.account_id === accountId}
              onClick={() => f.set({ account_id: n.account_id, tab })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] ${n.account_id === accountId ? "border-transparent bg-brand-50 font-semibold text-brand-700" : "border-line bg-surface text-ink-soft hover:bg-tile"}`}
              data-client-mcp-number={n.account_id === accountId ? "active" : "other"}
            >
              <GroupDot group={n.group as PlatformGroupKey} />
              {n.label}
            </button>
          ))}
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5" data-client-mcp-tiles="detail">
        <span data-client-mcp-tile="mcp">
          {/* [2026-10-08 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — số liệu của CHÍNH số này (mcp-health theo key + số); toàn cell để ở dòng phụ */}
          <SummaryTile label="MCP pipe (5 phút)" value={fmtNum(t?.mcp.number?.calls_5m ?? t?.mcp.calls_5m ?? 0)} sub={t?.mcp.number ? `${fmtNum(t.mcp.number.failures_5m)} lỗi · ${fmtNum(t.mcp.number.timeouts_5m)} quá giờ${t.mcp.number.last_error_code ? ` · ${t.mcp.number.last_error_code}` : ""} · toàn cell ${fmtNum(t.mcp.calls_5m)}` : `${fmtNum(t?.mcp.failures_5m ?? 0)} lỗi · ${fmtNum(t?.mcp.timeouts_5m ?? 0)} quá giờ (toàn cell)`} danger={(t?.mcp.number?.failures_5m ?? t?.mcp.failures_5m ?? 0) > 0} />
        </span>
        <span data-client-mcp-tile="tools">
          <SummaryTile
            label="Tools site (chủ)"
            value={t?.tools.owner === null || t?.tools.owner === undefined ? "-" : fmtNum(t.tools.owner)}
            sub={t?.tools.reachable === false ? `lỗi ${t.tools.last_error_code ?? ""}` : `${fmtNum(t?.tools.system ?? 0)} chỉ hệ thống · khách thấy ${fmtNum(t?.tools.guest ?? 0)}`}
            danger={t?.tools.reachable === false}
          />
        </span>
        <span data-client-mcp-tile="packs">
          <SummaryTile label="Gói dữ liệu" value={fmtNum(t?.packs.count ?? 0)} sub={`${fmtBytes(t?.packs.bytes)} / ${fmtBytes(t?.packs.cap)}`} />
        </span>
        <span data-client-mcp-tile="scenarios">
          <SummaryTile
            label="Kịch bản"
            value={fmtNum(t?.scenarios.count ?? 0)}
            sub={t?.scenarios.site_newer ? "site đã báo bản mới" : `${fmtNum(t?.scenarios.not_configured ?? 0)} chưa dùng được${t?.scenarios.version ? ` · ${t.scenarios.version}` : ""}`}
            danger={!!t?.scenarios.site_newer}
          />
        </span>
        <span data-client-mcp-tile="matches">
          <SummaryTile label="Khớp kịch bản 24h" value={fmtNum(t?.matches_24h.total ?? 0)} sub={`${fmtNum(t?.matches_24h.ran ?? 0)} chạy · ${fmtNum(t?.matches_24h.ignored ?? 0)} model bỏ qua`} />
        </span>
      </div>

      <div className="mb-4 flex flex-wrap gap-1 border-b border-line" role="tablist" data-client-mcp-tabs="1">
        {TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => f.set({ tab: x.id })}
            className={`-mb-px border-b-2 px-3 py-2 text-[14px] ${tab === x.id ? "border-brand-500 font-semibold text-brand-700" : "border-transparent text-ink-soft hover:text-ink"}`}
            data-client-mcp-tabbtn={x.id}
          >
            {x.label}
            {counts[x.id] !== undefined && <span className="ml-1.5 rounded-full bg-tile px-1.5 text-[11px] tabular-nums text-ink-soft">{counts[x.id]}</span>}
          </button>
        ))}
        {d && <span className="ml-auto self-center text-[11px] text-ink-soft">site báo đổi {clockOf(d.last.invalidate)} · kéo gói {clockOf(d.last.pack_sync)} · tools/list {clockOf(d.last.tools_list)}</span>}
      </div>

      {accountId && (
        <div key={`${accountId}-${ver}`}>
          {tab === "tools" && <ToolsTab tenantId={tenantId} accountId={accountId} onCount={onTools} />}
          {tab === "packs" && <PacksTab tenantId={tenantId} accountId={accountId} onPull={pull} onCount={onPacks} />}
          {tab === "scenarios" && <ScenariosTab tenantId={tenantId} accountId={accountId} domain={domain} onPull={pull} onCount={onScen} />}
          {tab === "try" && <TryTab tenantId={tenantId} accountId={accountId} />}
          {tab === "turns" && <TurnsTab tenantId={tenantId} accountId={accountId} />}
          {tab === "log" && <LogTab tenantId={tenantId} accountId={accountId} />}
        </div>
      )}
      {d && !accountId && <p className="text-[13px] text-ink-soft">Client chưa có số nào trên cell.</p>}
    </div>
  );
}
