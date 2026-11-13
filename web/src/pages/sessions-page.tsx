import { useEffect, useMemo, useState } from "react";
import type { AccountInfo, ThreadItem } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { IconChat } from "../shared/dashboard-icons";
import { fmtCompact, fmtNum, FilterChips, GroupDot, GROUP_LABEL, SummaryTile, useUrlFilters } from "../shared/client-tree";
import { Pager } from "../shared/ui-bits";
import { treeApi, type PlatformGroupKey, type SessionItem, type SessionsSummary, type SessionTenantRow } from "../tree-api-client";
import { SessionDetailDrawer } from "./session-detail-drawer";
import { SessionsTree } from "./sessions-tree";

/**
 * Sessions (PHASE-0.91 doc 80/81, mockup sessions-page v3, R-CLIENT-TREE): client (domain + key) › platform group ›
 * number / fanpage / site › session. Filters live in the URL. Opens on "Cần chú ý" (falls back to all when nothing needs
 * attention). Tenant content stays hidden - rows show role + the last 4 characters of the id.
 */

const RANGES = [
  { value: "today", label: "24 giờ" },
  { value: "7d", label: "7 ngày" },
  { value: "30d", label: "30 ngày" },
] as const;
const MIX: PlatformGroupKey[] = ["zalo", "facebook", "web"];

export function SessionsPage(_props: { accounts: AccountInfo[] }) {
  const f = useUrlFilters();
  const range = f.get("range") || "7d";
  const [summary, setSummary] = useState<SessionsSummary | null>(null);
  const [tenants, setTenants] = useState<SessionTenantRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState(f.get("q"));
  const [open, setOpen] = useState<SessionItem | null>(null);
  const [notice, setNotice] = useState("");

  // "Cần chú ý" by default, unless the user chose a view or nothing needs attention
  const view = f.get("view") || (summary && summary.attention.failedTurns === 0 ? "all" : "attention");
  const page = Number(f.get("page") || 0);
  const query = useMemo(
    () => ({ range, q: f.get("q"), group: f.get("group"), role: f.get("role"), type: f.get("type"), bot: f.get("bot"), attention: view === "attention" ? 1 : "" }),
    [range, f, view],
  );
  const qKey = JSON.stringify(query);

  useEffect(() => {
    treeApi.sessions.summary({ range }).then(setSummary).catch(() => setNotice("Không tải được tổng quan"));
  }, [range]);

  useEffect(() => {
    treeApi.sessions
      .tenants({ ...query, sort: f.get("sort"), page })
      .then((r) => {
        setTenants(r.items);
        setHasMore(r.hasMore);
        setNotice("");
      })
      .catch(() => setNotice("Không tải được danh sách session"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey, page]);

  // search writes to the URL after the user stops typing
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== f.get("q")) f.set({ q: search });
    }, 350);
    return () => clearTimeout(t);
  }, [search, f]);

  const attentionTotal = summary ? summary.attention.failedTurns + summary.attention.paused + summary.attention.aiDisabledAccounts : 0;
  const mixTotal = summary ? MIX.reduce((s, g) => s + (summary.byGroup[g] ?? 0), 0) : 0;

  const asThread = (s: SessionItem): ThreadItem => ({
    accountId: s.accountId,
    threadId: s.threadId,
    threadType: s.threadType,
    displayName: s.displayName,
    botEnabled: s.botEnabled,
    messageCount: s.messageCount,
    lastMessageAt: s.lastMessageAt,
    lastSenderName: null,
    usage: { turns: s.turns, totalTokens: s.tokens },
    summary: "",
    agentId: null,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        icon={IconChat}
        title="Sessions"
        subtitle="Mỗi cuộc trò chuyện là một session - gom theo client (domain + khoá) › nền tảng › số / fanpage / site. Nội dung của client được ẩn, vai và số liệu thì hiện."
        aside={<FilterChips label="Khoảng" value={range as "today"} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} onChange={(v) => f.set({ range: v || "7d" })} />}
      />

      {notice && <p className="text-[13px] text-red-600">{notice}</p>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Tổng quan">
        <SummaryTile label="Session hoạt động" value={summary ? fmtNum(summary.active) : "…"} sub={summary ? `${fmtNum(summary.clients)} client · ${fmtNum(summary.channels)} kênh` : undefined} active={view === "all"} onClick={() => f.set({ view: "all" })} />
        <SummaryTile label="Lượt bot trả lời" value={summary ? fmtNum(summary.turns) : "…"} sub={summary ? `${fmtNum(summary.errorTurns)} session có lượt lỗi` : undefined} onClick={() => f.set({ view: "all", bot: "" })} />
        <SummaryTile label="Token" value={summary ? fmtCompact(summary.tokens) : "…"} sub={summary ? `top 10 client dùng ${summary.topTenTokenShare.toLocaleString("vi-VN")} %` : undefined} onClick={() => f.set({ view: "all", sort: "messages" })} />
        <SummaryTile label="Cần chú ý" value={summary ? fmtNum(attentionTotal) : "…"} danger={attentionTotal > 0} sub="lượt lỗi · tạm dừng · hết hạn mức" active={view === "attention"} onClick={() => f.set({ view: "attention" })} />
      </section>

      <section className="gc-card grid gap-3 px-4 py-3.5" aria-label="Theo nền tảng">
        <div className="text-[13px]">
          <b className="font-semibold">Session theo nền tảng</b> <span className="text-ink-soft">· bấm để lọc</span>
        </div>
        <div className="flex h-3 overflow-hidden rounded-full bg-tile" aria-hidden>
          {summary &&
            MIX.map((g) => {
              const n = summary.byGroup[g] ?? 0;
              return n > 0 ? <span key={g} className={g === "zalo" ? "bg-ch-zalo" : g === "facebook" ? "bg-ch-facebook" : "bg-ch-web"} style={{ width: `${(n / Math.max(1, mixTotal)) * 100}%` }} /> : null;
            })}
        </div>
        <FilterChips
          label="Nền tảng"
          value={f.get("group") as PlatformGroupKey | ""}
          onChange={(v) => f.set({ group: v })}
          options={[
            { value: "", label: "Mọi nền tảng", count: summary?.active },
            ...MIX.map((g) => ({ value: g, label: <><GroupDot group={g} />{GROUP_LABEL[g]}</>, count: summary?.byGroup[g] ?? 0 })),
          ]}
        />
      </section>

      <section className="gc-card grid gap-3 px-4 py-3.5" aria-label="Bộ lọc">
        <div className="flex flex-wrap items-center gap-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm domain, khoá (k-37), số / page, mã thread" className="gc-input min-w-0 flex-1 basis-64" />
          <select value={f.get("sort") || "last"} onChange={(e) => f.set({ sort: e.target.value === "last" ? "" : e.target.value })} className="gc-input">
            <option value="last">Tin cuối mới nhất</option>
            <option value="messages">Nhiều tin nhất</option>
            <option value="sessions">Nhiều session nhất</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <FilterChips label="Vai" value={f.get("role") as "owner_agent" | ""} onChange={(v) => f.set({ role: v })} options={[{ value: "", label: "Tất cả" }, { value: "owner_agent", label: "Chủ · người phụ trách" }, { value: "customer", label: "Khách" }]} />
          <FilterChips label="Loại" value={f.get("type") as "direct" | ""} onChange={(v) => f.set({ type: v })} options={[{ value: "", label: "Tất cả" }, { value: "direct", label: "1-1" }, { value: "group", label: "Nhóm" }]} />
          <FilterChips label="Bot" value={f.get("bot") as "on" | ""} onChange={(v) => f.set({ bot: v })} options={[{ value: "", label: "Tất cả" }, { value: "on", label: "Đang bật" }, { value: "paused", label: "Tạm dừng" }, { value: "off", label: "Tắt" }, { value: "error", label: "Có lỗi" }]} />
        </div>
      </section>

      <SessionsTree query={query} tenants={tenants} onOpen={setOpen} />

      <div className="flex justify-end">
        <Pager page={page} hasMore={hasMore} onPage={(p) => f.set({ page: p || null })} />
      </div>

      {open && <SessionDetailDrawer thread={asThread(open)} onClose={() => setOpen(null)} onDoiDuLieu={() => f.set({})} />}
    </div>
  );
}
