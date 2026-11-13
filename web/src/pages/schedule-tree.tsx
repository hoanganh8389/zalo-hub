import { Fragment, useEffect, useState } from "react";
import { ClientLabel, GroupLabel } from "../shared/client-tree";
import { formatBotTime } from "../shared/format-bot-time";
import { Badge, EmptyRow, TableShell } from "../shared/ui-bits";
import { treeApi, type ChannelGroup, type ScheduleChannelRow, type ScheduleTenantRow, type TreeJob, type TreeQuery } from "../tree-api-client";
import { scheduleLabel, statusBadge } from "./schedule-job-row";

/**
 * PHASE-0.91 doc 61 SP-D3/D4 - the Lịch hẹn table as a tree: client › platform group › channel › job (R-CLIENT-TREE).
 * A fanpage post series sits under Facebook (target channel) although it was set in the owner's Zalo chat. Lazy per
 * level; `version` reloads every open level after an action.
 */

export type JobActions = {
  toggle: (j: TreeJob) => Promise<void>;
  run: (j: TreeJob) => Promise<void>;
  history: (j: TreeJob) => void;
  edit: (j: TreeJob) => void;
  remove: (j: TreeJob) => Promise<void>;
  disableChannel: (accountId: string, label: string) => Promise<void>;
};

const WORST: Record<string, { tone: "red" | "amber" | "green"; text: string }> = {
  blocked: { tone: "red", text: "Bị chặn" },
  error: { tone: "red", text: "Có lỗi" },
  skipped: { tone: "amber", text: "Bỏ lượt" },
  ok: { tone: "green", text: "Ổn" },
};
const worst = (w: string) => {
  const b = WORST[w] ?? WORST.ok!;
  return <Badge tone={b.tone}>{b.text}</Badge>;
};
const surfaceOfJob = (j: TreeJob) =>
  j.targetPlatform === "fb" || j.targetPlatform === "messenger" ? "Fanpage" : j.threadId.startsWith("web:gpt:") ? "/gpt/" : j.threadId.startsWith("web:") ? "TwinChat" : j.threadType === 1 ? "Nhóm" : "1-1";

function JobRows({ query, channel, tz, version, actions }: { query: TreeQuery; channel: ScheduleChannelRow; tz: string; version: number; actions: JobActions }) {
  const [items, setItems] = useState<TreeJob[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const qKey = JSON.stringify(query);

  useEffect(() => setPage(0), [qKey, channel.channelRef]);
  useEffect(() => {
    let live = true;
    setBusy(true);
    treeApi.schedule
      .list({ ...query, channel: channel.channelRef, page })
      .then((r) => {
        if (!live) return;
        setItems((prev) => (page === 0 ? r.items : [...prev, ...r.items]));
        setHasMore(r.hasMore);
      })
      .catch(() => live && setItems([]))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey, channel.channelRef, page, version]);

  return (
    <>
      {items.map((j) => {
        const st = statusBadge(j.lastStatus);
        const finished = !j.enabled && j.nextRunAt === null;
        const tail = j.id.slice(-4);
        return (
          <tr key={j.id} className="border-b border-line/60 text-[13px] last:border-0">
            <td className="py-2.5 pl-[76px] pr-4">
              <span className="font-mono text-[12px] text-ink-soft">#{tail}</span>{" "}
              <span className="text-ink">{j.redacted ? "nội dung ẩn" : j.name}</span>
              {(j.lastStatus === "error" || j.lastStatus === "blocked") && j.lastError && (
                <div className="mt-0.5 text-[12px] text-red-600">{j.lastError}</div>
              )}
            </td>
            <td className="px-4 py-2.5 text-ink-soft">
              {j.kind === "agent" ? "Agent" : "Nhắn tin"} · {scheduleLabel(j)} · {surfaceOfJob(j)}
            </td>
            <td />
            <td className="px-4 py-2.5 tabular-nums">{j.enabled ? formatBotTime(j.nextRunAt, tz) : finished ? "không còn" : "-"}</td>
            <td className="px-4 py-2.5 tabular-nums text-ink-soft">{j.lastRunAt ? formatBotTime(j.lastRunAt, tz) : "—"}</td>
            <td className="px-4 py-2.5">
              <Badge tone={st.tone}>{finished ? "Đã xong" : st.text}</Badge>
            </td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right">
              <button
                onClick={() => actions.toggle(j)}
                disabled={!j.enabled && j.nextRunAt === null}
                title={j.enabled ? "Đang bật - bấm để tắt" : "Đang tắt - bấm để bật"}
                className={`relative mr-2 inline-block h-[18px] w-8 rounded-full align-middle ${j.enabled ? "bg-brand-500" : "bg-neutral-300"} disabled:opacity-40`}
              >
                <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${j.enabled ? "left-4" : "left-0.5"}`} />
              </button>
              <button onClick={() => actions.run(j)} className="mr-2 text-[12px] font-medium text-brand-600 hover:underline">Chạy thử</button>
              <button onClick={() => actions.history(j)} className="mr-2 text-[12px] font-medium text-brand-600 hover:underline">Lịch sử</button>
              <button onClick={() => actions.edit(j)} className="mr-2 text-[12px] font-medium text-brand-600 hover:underline">Sửa</button>
              <button onClick={() => actions.remove(j)} className="text-[12px] font-medium text-red-600 hover:underline">Xóa</button>
            </td>
          </tr>
        );
      })}
      {(busy || hasMore) && (
        <tr>
          <td colSpan={7} className="py-2 pl-[76px] text-[12px] text-ink-soft">
            {busy ? "Đang tải…" : <button onClick={() => setPage((p) => p + 1)} className="font-medium text-brand-600 hover:underline">Xem thêm 50 lịch</button>}
          </td>
        </tr>
      )}
    </>
  );
}

function TenantRows({ query, tenant, tz, version, defaultOpen, actions }: { query: TreeQuery; tenant: ScheduleTenantRow; tz: string; version: number; defaultOpen: boolean; actions: JobActions }) {
  const [open, setOpen] = useState(defaultOpen);
  const [groups, setGroups] = useState<ChannelGroup<ScheduleChannelRow>[] | null>(null);
  const [openRefs, setOpenRefs] = useState<Set<string>>(new Set());
  const qKey = JSON.stringify(query);

  useEffect(() => {
    if (!open) return;
    let live = true;
    treeApi.schedule
      .channels({ ...query, tenant: tenant.tenantId })
      .then((r) => live && setGroups(r.groups))
      .catch(() => live && setGroups([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, qKey, tenant.tenantId, version]);

  const flip = (ref: string) => setOpenRefs((p) => {
    const n = new Set(p);
    if (n.has(ref)) n.delete(ref);
    else n.add(ref);
    return n;
  });

  return (
    <>
      <tr className="cursor-pointer border-b border-line bg-tile/60 hover:bg-tile" onClick={() => setOpen((o) => !o)}>
        <td className="px-4 py-3">
          <span className={`mr-2 inline-block w-3 text-ink-soft transition-transform ${open ? "rotate-90" : ""}`}>›</span>
          <ClientLabel client={tenant.client} tenantId={tenant.tenantId} />
        </td>
        <td className="px-4 py-3 text-[12px] text-ink-soft">{tenant.channels} kênh</td>
        <td className="px-4 py-3 text-right tabular-nums">{tenant.enabled}</td>
        <td className="px-4 py-3 tabular-nums">{formatBotTime(tenant.nextAt, tz)}</td>
        <td className="px-4 py-3 tabular-nums text-ink-soft">{tenant.lastAt ? formatBotTime(tenant.lastAt, tz) : "—"}</td>
        <td className="px-4 py-3">{worst(tenant.worst)}</td>
        <td />
      </tr>
      {open && groups === null && (
        <tr><td colSpan={7} className="py-2 pl-12 text-[12px] text-ink-soft">Đang tải kênh…</td></tr>
      )}
      {open && groups?.map((g) => (
        <Fragment key={g.group}>
          <tr className="border-b border-line/60">
            <td colSpan={7} className="py-2 pl-8 pr-4">
              <GroupLabel group={g.group} label={g.label} />
              <span className="ml-2 text-[12px] text-ink-soft">{g.channels.length} {g.group === "facebook" ? "fanpage" : g.group === "web" ? "site" : "số"}</span>
            </td>
          </tr>
          {g.channels.map((c) => {
            const isOpen = openRefs.has(c.channelRef);
            const ownAccount = c.accountIds.length === 1 && c.accountIds[0] === c.channelRef ? c.accountIds[0] : c.group === "web" ? c.accountIds[0] : undefined;
            return (
              <Fragment key={c.channelRef}>
                <tr className="cursor-pointer border-b border-line/60 hover:bg-tile/50" onClick={() => flip(c.channelRef)}>
                  <td className="py-2.5 pl-12 pr-4">
                    <span className={`mr-2 inline-block w-3 text-ink-soft transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span>
                    <span className="tabular-nums text-ink">{c.label}</span>
                  </td>
                  <td className="px-4 py-2.5 text-[12px] text-ink-soft">{c.total} lịch</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{c.enabled}</td>
                  <td className="px-4 py-2.5 tabular-nums">{formatBotTime(c.nextAt, tz)}</td>
                  <td className="px-4 py-2.5 tabular-nums text-ink-soft">{c.lastAt ? formatBotTime(c.lastAt, tz) : "—"}</td>
                  <td className="px-4 py-2.5">{worst(c.worst)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {ownAccount && c.enabled > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void actions.disableChannel(ownAccount, c.label);
                        }}
                        className="text-[12px] font-medium text-brand-600 hover:underline"
                      >
                        Tắt lịch của kênh
                      </button>
                    )}
                  </td>
                </tr>
                {isOpen && <JobRows query={{ ...query, tenant: tenant.tenantId }} channel={c} tz={tz} version={version} actions={actions} />}
              </Fragment>
            );
          })}
        </Fragment>
      ))}
    </>
  );
}

export function ScheduleTree({ query, tenants, tz, version, actions }: { query: TreeQuery; tenants: ScheduleTenantRow[]; tz: string; version: number; actions: JobActions }) {
  return (
    <TableShell headers={["Client › nền tảng › tài khoản › lịch", "Bề mặt / kiểu", "Lịch bật", "Lần kế tiếp", "Lần gần nhất", "Tình trạng", "Thao tác"]} minWidth={1000}>
      {tenants.length === 0 && <EmptyRow colSpan={7} text='Không có lịch nào khớp bộ lọc - bấm "Thêm lịch hẹn" hoặc nhờ bot đặt lịch qua chat' />}
      {tenants.map((t, i) => (
        <TenantRows key={t.tenantId} query={query} tenant={t} tz={tz} version={version} defaultOpen={i === 0} actions={actions} />
      ))}
    </TableShell>
  );
}
