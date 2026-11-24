import { fmtUsd } from "../ledger-api-client"; // [2026-10-13 03:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2
import { Fragment, useEffect, useState } from "react";
import { api } from "../dashboard-api-client";
import { ClientLabel, fmtCompact, fmtNum, GroupLabel } from "../shared/client-tree";
import { Badge, EmptyRow, formatTime, TableShell } from "../shared/ui-bits";
import { treeApi, type ChannelGroup, type SessionChannelRow, type SessionItem, type SessionTenantRow, type TreeQuery } from "../tree-api-client";

/**
 * PHASE-0.91 doc 81 SS-D3 - the Sessions table as a tree: client › platform group › channel › session (R-CLIENT-TREE).
 * Lazy: a client's channels load when it is opened, a channel's sessions when the channel is opened (50 per page).
 */

export const SURFACE_LABEL: Record<string, string> = {
  direct: "1-1",
  group: "Nhóm",
  messenger: "Messenger",
  comment: "Bình luận",
  gpt: "/gpt/",
  twinchat: "TwinChat",
  web: "Web",
};

const ROLE_BADGE: Record<string, { text: string; cls: string }> = {
  owner: { text: "CHỦ", cls: "bg-brand-500 text-white" },
  staff: { text: "PHỤ TRÁCH", cls: "bg-brand-50 text-brand-700" },
  customer: { text: "KHÁCH", cls: "bg-tile text-ink-soft" },
};

function botBadge(s: { botEnabled: boolean; pausedUntil: string | null; lastTurnStatus: string | null }) {
  if (s.lastTurnStatus === "error" || s.lastTurnStatus === "blocked") return <Badge tone="red">Lỗi lượt cuối</Badge>;
  if (!s.botEnabled) return <Badge tone="gray">Tắt</Badge>;
  if (s.pausedUntil && Date.parse(s.pausedUntil) > Date.now()) return <Badge tone="amber">Tạm dừng đến {formatTime(s.pausedUntil)}</Badge>;
  return <Badge tone="green">Bật</Badge>;
}

function channelBot(c: SessionChannelRow) {
  if (c.attention > 0) return <Badge tone="red">{c.attention} lỗi</Badge>;
  if (c.bot && (!c.bot.aiEnabled || c.bot.mode === "manual")) return <Badge tone="gray">{c.bot.aiEnabled ? "Thủ công" : "Hết hạn mức"}</Badge>;
  return <Badge tone="green">Bật</Badge>;
}

const SURFACES_OF: Record<string, string> = { zalo: "1-1 · Nhóm", facebook: "Messenger · Bình luận", web: "TwinChat · /gpt/" };

function SessionRows({ query, channel, onOpen }: { query: TreeQuery; channel: SessionChannelRow; onOpen: (s: SessionItem) => void }) {
  const [items, setItems] = useState<SessionItem[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  // a stable key: the parent rebuilds the query object on every render
  const qKey = JSON.stringify(query);

  useEffect(() => setPage(0), [qKey, channel.channelRef]);

  useEffect(() => {
    let live = true;
    setBusy(true);
    treeApi.sessions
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
  }, [qKey, channel.channelRef, page]);

  async function toggle(s: SessionItem) {
    await api.setBotEnabled(s.accountId, s.threadId, !s.botEnabled);
    setItems((prev) => prev.map((x) => (x === s ? { ...x, botEnabled: !x.botEnabled } : x)));
  }

  const max = Math.max(1, ...items.map((i) => i.tokens));
  return (
    <>
      {items.map((s) => {
        const role = ROLE_BADGE[s.role] ?? ROLE_BADGE.customer!;
        return (
          <tr key={`${s.accountId}:${s.threadId}`} className="border-b border-line/60 text-[13px] last:border-0">
            <td className="py-2.5 pl-[76px] pr-4">
              <span className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${role.cls}`}>{role.text}</span>
              <span className="text-ink">{s.displayName}</span>
            </td>
            <td className="px-4 py-2.5 text-ink-soft">{SURFACE_LABEL[s.surface] ?? s.surface}</td>
            <td />
            <td className="px-4 py-2.5 text-right tabular-nums">{fmtNum(s.messageCount)}</td>
            <td className="px-4 py-2.5">
              <div className="grid min-w-[110px] gap-1">
                <span className="tabular-nums">{fmtNum(s.tokens)}</span>
                <span className="h-1 overflow-hidden rounded-full bg-tile">
                  <span className="block h-full bg-brand-500" style={{ width: `${Math.max(2, Math.round((s.tokens / max) * 100))}%` }} />
                </span>
              </div>
            </td>
            <td className="px-4 py-2.5 tabular-nums text-ink-soft">{formatTime(s.lastMessageAt)}</td>
            <td className="px-4 py-2.5">{botBadge(s)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right">
              <button onClick={() => toggle(s)} className="mr-2 text-[12px] text-ink-soft hover:underline">
                {s.botEnabled ? "Tắt bot" : "Bật bot"}
              </button>
              <button onClick={() => onOpen(s)} className="text-[12px] font-medium text-brand-600 hover:underline">
                Xem
              </button>
            </td>
          </tr>
        );
      })}
      {(busy || hasMore) && (
        <tr>
          <td colSpan={8} className="py-2 pl-[76px] text-[12px] text-ink-soft">
            {busy ? "Đang tải…" : (
              <button onClick={() => setPage((p) => p + 1)} className="font-medium text-brand-600 hover:underline">
                Xem thêm 50 session
              </button>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function TenantRows({ query, tenant, defaultOpen, onOpen }: { query: TreeQuery; tenant: SessionTenantRow; defaultOpen: boolean; onOpen: (s: SessionItem) => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const [groups, setGroups] = useState<ChannelGroup<SessionChannelRow>[] | null>(null);
  const [openChannels, setOpenChannels] = useState<Set<string>>(new Set());
  const qKey = JSON.stringify(query);

  useEffect(() => {
    if (!open) return;
    let live = true;
    treeApi.sessions
      .channels({ ...query, tenant: tenant.tenantId })
      .then((r) => live && setGroups(r.groups))
      .catch(() => live && setGroups([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, qKey, tenant.tenantId]);

  const flip = (ref: string) =>
    setOpenChannels((prev) => {
      const next = new Set(prev);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });

  return (
    <>
      <tr className="cursor-pointer border-b border-line bg-tile/60 hover:bg-tile" onClick={() => setOpen((o) => !o)}>
        <td className="px-4 py-3">
          <span className={`mr-2 inline-block w-3 text-ink-soft transition-transform ${open ? "rotate-90" : ""}`}>›</span>
          <ClientLabel client={tenant.client} tenantId={tenant.tenantId} />
        </td>
        <td className="px-4 py-3 text-[12px] text-ink-soft">{tenant.channels} kênh</td>
        <td className="px-4 py-3 text-right tabular-nums">{fmtNum(tenant.sessions)}</td>
        <td className="px-4 py-3 text-right tabular-nums">{fmtNum(tenant.messages)}</td>
        <td className="px-4 py-3 tabular-nums">
          {fmtCompact(tenant.tokens)}
          {/* [2026-10-13 03:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2 — sổ cái của client trong cửa sổ: tính phí · giá vốn → doanh thu (dòng phụ, giữ 8 cột của cây) */}
          {tenant.ledger && (
            <span className="block text-[11px] text-ink-soft" data-session-ledger={tenant.tenantId}>
              tính phí {fmtCompact(tenant.ledger.billedTokens)} · {fmtUsd(tenant.ledger.costUsd)} → {fmtUsd(tenant.ledger.revenueUsd)}
            </span>
          )}
        </td>
        <td className="px-4 py-3 tabular-nums text-ink-soft">{formatTime(tenant.lastAt)}</td>
        <td className="px-4 py-3">{tenant.attention > 0 ? <Badge tone="red">{tenant.attention} cần chú ý</Badge> : null}</td>
        <td />
      </tr>
      {open && groups === null && (
        <tr>
          <td colSpan={8} className="py-2 pl-12 text-[12px] text-ink-soft">Đang tải kênh…</td>
        </tr>
      )}
      {open &&
        groups?.map((g) => (
          <Fragment key={g.group}>
            <tr className="border-b border-line/60">
              <td className="py-2 pl-8 pr-4" colSpan={8}>
                <GroupLabel group={g.group} label={g.label} />
                <span className="ml-2 text-[12px] text-ink-soft">{g.channels.length} {g.group === "facebook" ? "fanpage" : g.group === "web" ? "site" : "tài khoản"}</span>
              </td>
            </tr>
            {g.channels.map((c) => {
              const isOpen = openChannels.has(c.channelRef);
              return (
                <Fragment key={c.channelRef}>
                  <tr className="cursor-pointer border-b border-line/60 hover:bg-tile/50" onClick={() => flip(c.channelRef)}>
                    <td className="py-2.5 pl-12 pr-4">
                      <span className={`mr-2 inline-block w-3 text-ink-soft transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span>
                      <span className="tabular-nums text-ink">{c.label}</span>
                      {c.label !== c.channelRef && g.group !== "zalo" && <span className="ml-2 font-mono text-[11px] text-ink-soft">{c.channelRef.slice(-8)}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-[12px] text-ink-soft">{SURFACES_OF[g.group] ?? ""}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmtNum(c.sessions)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmtNum(c.messages)}</td>
                    <td />
                    <td className="px-4 py-2.5 tabular-nums text-ink-soft">{formatTime(c.lastAt)}</td>
                    <td className="px-4 py-2.5">{channelBot(c)}</td>
                    <td />
                  </tr>
                  {isOpen && <SessionRows query={{ ...query, tenant: tenant.tenantId }} channel={c} onOpen={onOpen} />}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
    </>
  );
}

export function SessionsTree({ query, tenants, onOpen }: { query: TreeQuery; tenants: SessionTenantRow[]; onOpen: (s: SessionItem) => void }) {
  return (
    <TableShell headers={["Client › nền tảng › tài khoản › session", "Bề mặt", "Session", "Tin", "Token", "Tin cuối", "Bot", ""]} minWidth={980}>
      {tenants.length === 0 && <EmptyRow colSpan={8} text="Không có session nào khớp bộ lọc" />}
      {tenants.map((t, i) => (
        <TenantRows key={t.tenantId} query={query} tenant={t} defaultOpen={i === 0} onOpen={onOpen} />
      ))}
    </TableShell>
  );
}
