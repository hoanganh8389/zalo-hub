import { useEffect, useMemo, useState } from "react";
import type { AccountInfo, ScheduledJobItem } from "../dashboard-api-client";
import { api, ApiError } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { IconClock } from "../shared/dashboard-icons";
import { fmtNum, FilterChips, GroupDot, GROUP_LABEL, SummaryTile, useUrlFilters } from "../shared/client-tree";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { Pager } from "../shared/ui-bits";
import { treeApi, type ScheduleSummary, type ScheduleTenantRow, type TreeJob } from "../tree-api-client";
import { ScheduleEditDrawer } from "./schedule-edit-drawer";
import { ScheduleLoadChart } from "./schedule-load-chart";
import { ScheduleRunHistoryDrawer } from "./schedule-run-history-drawer";
import { ScheduleTree, type JobActions } from "./schedule-tree";

/**
 * Lịch hẹn (PHASE-0.91 doc 60/61, mockup schedule-page v3, R-CLIENT-TREE): client (domain + key) › platform group ›
 * number / fanpage / site › job. Opens on "Cần xử lý", or "Sắp chạy" when nothing needs attention (Q91-19). Tenant
 * content stays hidden (Q91-18). Times are pinned to the server's BOT_TIMEZONE.
 */

const STATUS_OPTIONS = [
  { value: "attention", label: "Cần xử lý" },
  { value: "soon", label: "Sắp chạy" },
  { value: "active", label: "Đang bật" },
  { value: "off", label: "Đã tắt" },
  { value: "done", label: "Đã xong" },
] as const;
type Status = (typeof STATUS_OPTIONS)[number]["value"];

export function SchedulePage({ accounts }: { accounts: AccountInfo[] }) {
  const f = useUrlFilters();
  const [summary, setSummary] = useState<ScheduleSummary | null>(null);
  const [tenants, setTenants] = useState<ScheduleTenantRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState(f.get("q"));
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<ScheduledJobItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [historyJob, setHistoryJob] = useState<ScheduledJobItem | null>(null);
  const [notice, setNotice] = useState<{ tone: "red" | "ok"; text: string } | null>(null);
  const { confirm, confirmDialog } = useConfirmDialog();
  const bump = () => setVersion((v) => v + 1);

  const attention = summary ? summary.attention.error + summary.attention.blocked : 0;
  const status = (f.get("status") || (summary && attention === 0 ? "soon" : "attention")) as Status;
  const hour = f.get("hour") === "" ? null : Number(f.get("hour"));
  const page = Number(f.get("page") || 0);
  const tz = summary?.timezone ?? "UTC";
  const query = useMemo(
    () => ({ status, q: f.get("q"), group: f.get("group"), kind: f.get("kind"), hour: hour ?? "" }),
    [status, f, hour],
  );
  const qKey = JSON.stringify(query);

  useEffect(() => {
    treeApi.schedule.summary().then(setSummary).catch(() => setNotice({ tone: "red", text: "Không tải được tổng quan lịch hẹn" }));
  }, [version]);

  useEffect(() => {
    treeApi.schedule
      .tenants({ ...query, page })
      .then((r) => {
        setTenants(r.items);
        setHasMore(r.hasMore);
      })
      .catch(() => setNotice({ tone: "red", text: "Không tải được danh sách lịch hẹn" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey, page, version]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== f.get("q")) f.set({ q: search });
    }, 350);
    return () => clearTimeout(t);
  }, [search, f]);

  const fail = (err: unknown, text: string) => setNotice({ tone: "red", text: err instanceof ApiError ? err.message : text });

  const actions: JobActions = {
    toggle: async (j) => {
      try {
        await api.schedule.update(j.id, j.accountId, j.threadId, { enabled: !j.enabled });
        bump();
      } catch (e) {
        fail(e, "Không đổi được trạng thái");
      }
    },
    run: async (j) => {
      try {
        const r = await api.schedule.run(j.id, j.accountId, j.threadId);
        setNotice({ tone: "ok", text: r.run ? `Chạy thử #${j.id.slice(-4)}: ${r.run.status} - ${r.run.detail || "(không có mô tả)"}` : "Không ghi nhận được kết quả" });
        bump();
      } catch (e) {
        fail(e, "Chạy thử thất bại - xem log để biết chi tiết");
      }
    },
    history: (j) => setHistoryJob(j),
    edit: (j) => setEditing(j),
    remove: async (j: TreeJob) => {
      const ok = await confirm({ title: `Xóa lịch #${j.id.slice(-4)}?`, message: "Lịch sử chạy của lịch hẹn này cũng sẽ bị xóa theo, không khôi phục được." });
      if (!ok) return;
      try {
        await api.schedule.remove(j.id, j.accountId, j.threadId);
        bump();
      } catch (e) {
        fail(e, "Xóa thất bại");
      }
    },
    disableChannel: async (accountId, label) => {
      const ok = await confirm({ title: `Tắt mọi lịch của ${label}?`, message: "Các lịch đang bật của kênh này sẽ dừng; bật lại từng lịch khi cần." });
      if (!ok) return;
      try {
        const r = await treeApi.schedule.disableChannel(accountId);
        setNotice({ tone: "ok", text: `Đã tắt ${r.disabled} lịch của ${label}` });
        bump();
      } catch (e) {
        fail(e, "Không tắt được lịch của kênh");
      }
    },
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={IconClock}
        title="Lịch hẹn"
        subtitle="Lịch bot tự nhắn của mọi client - gom theo client (domain + khoá) › nền tảng › số / fanpage / site. Nội dung lịch được ẩn, chủ xem trong Bot Studio."
        aside={
          <button onClick={() => setCreating(true)} className="rounded-lg bg-brand-500 px-4 py-2 text-[14px] font-medium text-white hover:bg-brand-600">
            Thêm lịch hẹn
          </button>
        }
      />

      {notice && <p className={`text-[13px] ${notice.tone === "red" ? "text-red-600" : "text-ink-soft"}`}>{notice.text}</p>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Tổng quan">
        <SummaryTile label="Đang hiệu lực" value={summary ? fmtNum(summary.active) : "…"} sub={summary ? `${fmtNum(summary.clients)} client · ${fmtNum(summary.channels)} kênh` : undefined} active={status === "active"} onClick={() => f.set({ status: "active" })} />
        <SummaryTile label="Chạy trong 60 phút" value={summary ? fmtNum(summary.dueIn60) : "…"} active={status === "soon"} onClick={() => f.set({ status: "soon" })} />
        <SummaryTile label="Cần xử lý" value={summary ? fmtNum(attention) : "…"} danger={attention > 0} sub={summary ? `${summary.attention.error} lỗi · ${summary.attention.blocked} bị chặn` : undefined} active={status === "attention"} onClick={() => f.set({ status: "attention" })} />
        <SummaryTile label="Đã xong 24 giờ qua" value={summary ? fmtNum(summary.done24h) : "…"} sub={summary?.okRate24h !== null && summary ? `${summary.okRate24h.toLocaleString("vi-VN")} % thành công` : undefined} active={status === "done"} onClick={() => f.set({ status: "done" })} />
      </section>

      {summary && <ScheduleLoadChart load={summary.load24h} hour={hour} onHour={(h) => f.set({ hour: h })} />}

      <section className="gc-card grid gap-3 px-4 py-3.5" aria-label="Bộ lọc">
        <div className="flex flex-wrap items-center gap-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm domain, khoá (k-37), số điện thoại hoặc mã lịch (#a1b2)" className="gc-input min-w-0 flex-1 basis-64" />
          <select value={f.get("kind")} onChange={(e) => f.set({ kind: e.target.value })} className="gc-input">
            <option value="">Mọi kiểu</option>
            <option value="message">Nhắn tin</option>
            <option value="agent">Agent</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <FilterChips label="Trạng thái" value={status} onChange={(v) => f.set({ status: v })} options={STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
          <FilterChips
            label="Nền tảng"
            value={f.get("group") as "zalo" | ""}
            onChange={(v) => f.set({ group: v })}
            options={[{ value: "", label: "Tất cả" }, ...(["zalo", "facebook", "web"] as const).map((g) => ({ value: g, label: <><GroupDot group={g} />{GROUP_LABEL[g]}</> }))]}
          />
        </div>
      </section>

      <ScheduleTree query={query} tenants={tenants} tz={tz} version={version} actions={actions} />

      <div className="flex justify-end">
        <Pager page={page} hasMore={hasMore} onPage={(p) => f.set({ page: p || null })} />
      </div>

      {(editing || creating) && (
        <ScheduleEditDrawer
          job={editing}
          accounts={accounts}
          timezone={tz}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={() => {
            setEditing(null);
            setCreating(false);
            bump();
          }}
        />
      )}
      {historyJob && <ScheduleRunHistoryDrawer job={historyJob} timezone={tz} onClose={() => setHistoryJob(null)} />}
      {confirmDialog}
    </div>
  );
}
