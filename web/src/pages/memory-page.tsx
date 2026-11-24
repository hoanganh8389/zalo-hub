import { useCallback, useEffect, useState } from "react";
import type { AccountInfo, MemoryAllocation, MemoryChannelRow, MemoryFactItem, MemoryLadderItem, MemoryScopeKey, MemorySiteStatus, MemorySummaryTiles, MemoryTenantRow } from "../dashboard-api-client";
import { api, memoryTreeApi } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { IconBrain } from "../shared/dashboard-icons";
import { AccountFilter, accountLabel } from "../shared/account-filter";
import { ClientLabel, fmtNum, GroupLabel, SummaryTile, useUrlFilters } from "../shared/client-tree";
import { Badge, EmptyRow, formatTime, ListToolbar, Pager, TableShell } from "../shared/ui-bits";
import type { PlatformGroupKey } from "../tree-api-client";
import { fmtBytes, pctOf } from "./client-mcp-labels";

// [2026-10-08 11:48 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — trang Memory theo cây client › kênh › tầng (doc 90 §3, doc 20 §3):
// tab "Theo cây" (mặc định) đọc thang tóm tắt L0…L4 + ước lượng 5/95; tab "Fact đã ghi nhớ" giữ nguyên bảng fact cũ để không mất gì.
// Nội dung tóm tắt của tenant bị che (S81-X1a), khoá tầng chỉ còn 4 ký tự cuối - không UID, không person id.

const LEVELS: { scope: MemoryScopeKey; code: string; label: string }[] = [
  { scope: "client", code: "L0", label: "Client" },
  { scope: "channel", code: "L1", label: "Kênh" },
  { scope: "group", code: "L2", label: "Nhóm" },
  { scope: "thread", code: "L3", label: "Chat 1-1" },
  { scope: "person", code: "L4", label: "Người" },
];

/** Thanh ngân sách: vạch đứng ở mốc 5 % (trục 0…10 %), vượt thì đỏ. `percent` null ⇒ chưa có số của site. */
function BudgetBar({ percent, guide }: { percent: number | null | undefined; guide: number }) {
  const axis = guide * 2;
  const w = percent === null || percent === undefined ? 0 : Math.min(100, (percent / axis) * 100);
  const over = (percent ?? 0) > guide;
  return (
    <div className="grid gap-0.5" data-memory-budget={percent ?? ""}>
      <div className="relative h-2 w-40 overflow-hidden rounded-full bg-tile">
        <div className={`h-full ${over ? "bg-red-500" : "bg-brand-500"}`} style={{ width: `${w}%` }} />
        <span className="absolute inset-y-0 w-px bg-ink" style={{ left: "50%" }} title={`mốc ${guide} %`} />
      </div>
      <span className="text-[11px] text-ink-soft">
        {percent === null || percent === undefined ? "chưa có số của site" : `${percent.toLocaleString("vi-VN")} % · ước lượng`} · mốc {guide} %
      </span>
    </div>
  );
}

function LevelChips({ levels }: { levels: Record<MemoryScopeKey, { rows: number; bytes: number }> }) {
  return (
    <div className="flex flex-wrap gap-1">
      {LEVELS.map((l) => {
        const v = levels[l.scope] ?? { rows: 0, bytes: 0 };
        return (
          <span key={l.scope} className={`rounded px-1.5 py-0.5 text-[11px] ${v.rows ? "bg-brand-50 text-brand-700" : "bg-tile text-ink-soft"}`} title={`${l.label}: ${v.rows} mục · ${fmtBytes(v.bytes)}`}>
            {l.code} {l.label} {v.rows ? fmtNum(v.rows) : "-"}
          </span>
        );
      })}
    </div>
  );
}

function LadderList({ accountId }: { accountId: string }) {
  const [items, setItems] = useState<MemoryLadderItem[] | null>(null);
  useEffect(() => {
    memoryTreeApi
      .ladder(accountId)
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, [accountId]);
  if (!items) return <p className="px-4 py-2 text-[12px] text-ink-soft">Đang tải...</p>;
  if (items.length === 0) return <p className="px-4 py-2 text-[12px] text-ink-soft">Kênh này chưa có tóm tắt theo tầng nào (thang cuộn lên hằng ngày).</p>;
  return (
    <div className="grid gap-1.5 px-4 py-2">
      {LEVELS.flatMap((l) =>
        items
          .filter((i) => i.scope === l.scope)
          .map((i, n) => (
            <div key={`${l.scope}-${n}`} className="rounded-lg border border-line bg-surface px-3 py-2" data-memory-level={l.scope}>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="rounded bg-brand-50 px-1.5 py-0.5 font-semibold text-brand-700">
                  {l.code} {l.label}
                </span>
                {i.scopeLabel && <span className="text-ink-soft">{i.scopeLabel}</span>}
                <span className="ml-auto tabular-nums text-ink-soft">
                  {fmtNum(i.chars)} / {fmtNum(i.cap)} ký tự · tính đến {formatTime(i.asOf || i.updatedAt)}
                </span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-tile">
                <div className="h-full bg-brand-500" style={{ width: `${pctOf(i.chars, i.cap)}%` }} />
              </div>
              <p className="mt-1.5 whitespace-pre-wrap text-[12px] text-ink-soft">{i.redacted ? "[ẩn - dữ liệu riêng của tenant, xem qua Bot Studio]" : i.summary}</p>
            </div>
          )),
      )}
    </div>
  );
}

function ChannelTree({ tenantId, openChannel, onChannel }: { tenantId: number; openChannel: string; onChannel: (id: string) => void }) {
  const [groups, setGroups] = useState<{ group: string; label: string; channels: MemoryChannelRow[] }[] | null>(null);
  useEffect(() => {
    memoryTreeApi
      .channels(tenantId)
      .then((r) => setGroups(r.groups))
      .catch(() => setGroups([]));
  }, [tenantId]);
  if (!groups) return <p className="px-4 py-2 text-[12px] text-ink-soft">Đang tải kênh...</p>;
  return (
    <div className="grid gap-3 px-4 py-3">
      {groups.map((g) => (
        <div key={g.group}>
          <GroupLabel group={g.group as PlatformGroupKey} label={g.label} />
          <div className="mt-1.5 grid gap-1.5">
            {g.channels.map((ch) => (
              <div key={ch.accountId} className="rounded-xl border border-line bg-tile/40" data-memory-channel={ch.accountId === openChannel ? "open" : "closed"}>
                <button type="button" onClick={() => onChannel(ch.accountId === openChannel ? "" : ch.accountId)} className="flex w-full flex-wrap items-center gap-3 px-3 py-2 text-left">
                  <span className="text-[13px] font-semibold text-ink">{ch.label}</span>
                  <LevelChips levels={ch.levels} />
                  <span className="ml-auto text-[11px] text-ink-soft">
                    {fmtNum(ch.threads.summarized)}/{fmtNum(ch.threads.total)} chat có tóm tắt · {fmtNum(ch.facts)} fact cũ
                  </span>
                </button>
                {ch.accountId === openChannel && <LadderList accountId={ch.accountId} />}
              </div>
            ))}
          </div>
        </div>
      ))}
      {groups.length === 0 && <p className="text-[12px] text-ink-soft">Client chưa có kênh nào trên cell.</p>}
    </div>
  );
}

function TenantRow({ t, guide, open, onToggle, channel, onChannel }: { t: MemoryTenantRow; guide: number; open: boolean; onToggle: () => void; channel: string; onChannel: (id: string) => void }) {
  const [alloc, setAlloc] = useState<MemoryAllocation | null>(null);
  const [busy, setBusy] = useState(false);
  async function uocLuong() {
    setBusy(true);
    try {
      setAlloc(await memoryTreeApi.allocation(t.tenantId, true));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <tr className="border-b border-line/60 align-top hover:bg-tile/40" data-memory-client={t.tenantId}>
        <td className="px-4 py-3">
          <button type="button" onClick={onToggle} className="text-left">
            <ClientLabel tenantId={t.tenantId} client={t.client} />
            <div className="mt-0.5 text-[11px] text-ink-soft">
              {fmtNum(t.channels)} kênh · {open ? "thu gọn" : "mở cây"}
            </div>
          </button>
        </td>
        <td className="px-4 py-3">
          <LevelChips levels={t.ladder} />
        </td>
        <td className="px-4 py-3 text-[12px] text-ink-soft">
          <div className="font-semibold text-ink">{fmtBytes(t.cell.total)}</div>
          gói {fmtBytes(t.cell.packs)} · thang {fmtBytes(t.cell.ladder)} · fact {fmtBytes(t.cell.memories)}
          {t.cell.chunks > 0 && <div className="text-amber-700">bản sao kiến thức {fmtBytes(t.cell.chunks)} - cần chuyển về client</div>}
        </td>
        <td className="px-4 py-3">
          {alloc ? (
            <BudgetBar percent={alloc.percent} guide={guide} />
          ) : (
            <button type="button" onClick={() => void uocLuong()} disabled={busy} className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] text-ink hover:bg-tile disabled:opacity-50" data-memory-action="estimate">
              {busy ? "Đang hỏi site..." : "Ước lượng 5/95"}
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line/60">
          <td colSpan={4} className="p-0">
            <ChannelTree tenantId={t.tenantId} openChannel={channel} onChannel={onChannel} />
          </td>
        </tr>
      )}
    </>
  );
}

function MemoryTree() {
  const f = useUrlFilters();
  const openClient = Number(f.get("client")) || 0;
  const channel = f.get("channel");
  const page = Number(f.get("page")) || 0;
  const [tiles, setTiles] = useState<MemorySummaryTiles | null>(null);
  const [rows, setRows] = useState<{ items: MemoryTenantRow[]; hasMore: boolean } | null>(null);

  useEffect(() => {
    memoryTreeApi.summary().then(setTiles).catch(() => setTiles(null));
  }, []);
  useEffect(() => {
    memoryTreeApi
      .tenants(page)
      .then(setRows)
      .catch(() => setRows({ items: [], hasMore: false }));
  }, [page]);
  const guide = tiles?.guidePercent ?? 5;

  return (
    <div data-memory-view="tree">
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryTile label="Client có trí nhớ ở cell" value={fmtNum(tiles?.tenants ?? 0)} />
        <SummaryTile label="Thang tóm tắt" value={fmtNum(tiles?.ladder.rows ?? 0)} sub={fmtBytes(tiles?.ladder.bytes)} />
        <SummaryTile
          label="Lượt có căn cứ MCP (24h)"
          value={tiles?.grounded24h.percent === null || tiles?.grounded24h.percent === undefined ? "-" : `${tiles.grounded24h.percent.toLocaleString("vi-VN")} %`}
          sub={`${fmtNum(tiles?.grounded24h.grounded ?? 0)} / ${fmtNum(tiles?.grounded24h.total ?? 0)} lượt dùng kiến thức`}
        />
        <SummaryTile label="Fact cũ ở cell" value={fmtNum(tiles?.facts ?? 0)} sub="cần chuyển về client (M-5)" danger={(tiles?.facts ?? 0) > 0} />
      </div>
      <div className="mb-4 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] text-ink-soft">
        <span className="font-semibold text-ink">Nguyên tắc 5/95:</span> cell chỉ giữ tóm tắt theo tầng (Client › Kênh › Nhóm / Chat 1-1 / Người, mỗi tầng có trần ký tự) - khoảng 5 %; 95 % tri thức nằm ở website của client và cell đọc qua MCP. Tỷ lệ là ước lượng (Q91-26), không chặn gì.
      </div>
      <TableShell headers={["Client", "Tầng có tóm tắt", "Cell đang giữ", "Phân bổ 5/95"]} minWidth={900}>
        {rows && rows.items.length === 0 && <EmptyRow colSpan={4} text="Chưa có client nào trên cell" />}
        {(rows?.items ?? []).map((t) => (
          <TenantRow
            key={t.tenantId}
            t={t}
            guide={guide}
            open={openClient === t.tenantId}
            onToggle={() => f.set({ client: openClient === t.tenantId ? "" : t.tenantId, channel: "", page })}
            channel={channel}
            onChannel={(id) => f.set({ channel: id, page })}
          />
        ))}
      </TableShell>
      <div className="mt-3 flex justify-end">
        <Pager page={page} hasMore={!!rows?.hasMore} onPage={(p) => f.set({ page: p })} />
      </div>
    </div>
  );
}

/** Bảng fact cũ (trước PHASE-0.94) - giữ nguyên hành vi: tìm, lọc account, xoá */
// [2026-10-08 02:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — "Ghi nhớ dài hạn ở website" của một số: website đã có memory.* chưa, owner agent, UID chủ đã xác minh (doc 81 G81-3),
// số điều chờ đẩy. Cell chỉ giữ bản làm việc; điều người dùng bảo nhớ sống ở website (Q-MEM-1).
function SiteMemoryCard({ accountId }: { accountId: string }) {
  const [st, setSt] = useState<MemorySiteStatus | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setSt(null);
    setErr("");
    api.memorySiteStatus(accountId).then(setSt).catch((e: unknown) => setErr(e instanceof Error ? e.message : "Lỗi"));
  }, [accountId]);
  if (err) return <div className="mb-3 rounded-lg border border-line bg-white p-3 text-[13px] text-red-600" data-memory-site="error">{err}</div>;
  if (!st) return <div className="mb-3 rounded-lg border border-line bg-white p-3 text-[13px] text-ink-soft">Đang kiểm ghi nhớ ở website…</div>;
  const ready = st.tools.save && st.tools.recall;
  const line = !st.ownerAgent
    ? "Số này chưa có owner agent — cell không đọc/ghi được ghi nhớ ở website, mọi điều nhớ đang ở cell."
    : st.listing === "failed"
      ? "Chưa hỏi được website (Hub/website không trả lời) — lượt chạy vẫn dùng bản của cell."
      : ready
        ? "Website đang giữ ghi nhớ dài hạn của người nhắn (memory.save / memory.recall). Cell đọc đầu lượt, đệm 10 phút."
        : "Website chưa có công cụ ghi nhớ (cần bản site có memory.*) — điều người dùng bảo nhớ đang chờ ở cell.";
  return (
    <div className="mb-3 rounded-lg border border-line bg-white p-3" data-memory-site={ready ? "ready" : "not-ready"}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-semibold text-ink">Ghi nhớ dài hạn ở website</span>
        <Badge tone={ready ? "green" : "amber"} dot={false}>{ready ? "Đang dùng" : "Chưa dùng được"}</Badge>
        <Badge tone={st.uidVerified ? "green" : "amber"} dot={false}>{st.uidVerified ? "UID chủ đã xác minh" : "UID chủ chưa xác minh"}</Badge>
        {st.tools.forget ? null : st.ownerAgent && st.listing === "ok" ? <Badge tone="gray" dot={false}>Chưa có memory.forget</Badge> : null}
      </div>
      <p className="text-[13px] text-ink-soft">{line}</p>
      <p className="mt-1 text-[13px] text-ink-soft">
        Ở cell: <b className="text-ink">{fmtNum(st.onCell)}</b> điều · chờ đẩy lên website: <b className={st.pending > 0 ? "text-amber-700" : "text-ink"}>{fmtNum(st.pending)}</b>
        {!st.uidVerified && st.ownerAgent ? " · Chưa xác minh UID chủ thì điều chủ bảo nhớ trên Zalo và trên /gpt/ nằm ở hai người khác nhau (xác minh ở bước ③)." : ""}
      </p>
    </div>
  );
}

function FactsTable({ accounts }: { accounts: AccountInfo[] }) {
  const [items, setItems] = useState<MemoryFactItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [page, setPage] = useState(0);

  const showAccountColumn = accounts.length > 1;

  const reload = useCallback(() => {
    api
      .memories(accountFilter, query, page)
      .then((data) => {
        setItems(data.items);
        setHasMore(data.hasMore);
      })
      .catch(() => setItems([]));
  }, [accountFilter, query, page]);

  useEffect(reload, [reload]);
  useEffect(() => setPage(0), [accountFilter, query]);

  async function remove(fact: MemoryFactItem) {
    await api.deleteMemory(fact.accountId, fact.id);
    reload();
  }

  const statusAccount = accountFilter || (accounts.length === 1 ? accounts[0]!.id : "");
  return (
    <div data-memory-view="facts">
      {statusAccount ? <SiteMemoryCard accountId={statusAccount} /> : <p className="mb-3 text-[13px] text-ink-soft">Chọn một số để xem ghi nhớ dài hạn ở website.</p>}
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Tìm trong nội dung hoặc subject ID..."
        filter={<AccountFilter accounts={accounts} value={accountFilter} onChange={setAccountFilter} />}
        page={page}
        hasMore={hasMore}
        onPage={setPage}
      />

      <TableShell headers={showAccountColumn ? ["Fact", "Account", "Về", "Học từ", "Lúc", ""] : ["Fact", "Về", "Học từ", "Lúc", ""]} minWidth={showAccountColumn ? 880 : 780}>
        {items.length === 0 && <EmptyRow colSpan={showAccountColumn ? 6 : 5} text="Bot chưa ghi nhớ gì" />}
        {items.map((m) => (
          <tr key={m.id} className="border-b border-line/60 last:border-0 hover:bg-tile/40">
            <td className="max-w-md px-4 py-3 text-ink">
              {m.content}
              {m.pendingPush ? (
                <span className="ml-2 align-middle" data-memory-pending="1">
                  <Badge tone="amber" dot={false}>chờ lên website</Badge>
                </span>
              ) : null}
            </td>
            {showAccountColumn && (
              <td className="px-4 py-3">
                <Badge tone="gray" dot={false}>
                  {accountLabel(accounts, m.accountId)}
                </Badge>
              </td>
            )}
            <td className="px-4 py-3 text-ink-soft">{m.subjectId}</td>
            <td className="px-4 py-3">
              <Badge tone={m.learnedInGroup ? "amber" : "blue"} dot={false}>
                {m.learnedInGroup ? "Nhóm" : "Chat riêng"}
              </Badge>
            </td>
            <td className="px-4 py-3 text-ink-soft">{formatTime(m.createdAt)}</td>
            <td className="px-4 py-3">
              <button onClick={() => remove(m)} className="text-[13px] text-red-600 hover:underline">
                Xóa
              </button>
            </td>
          </tr>
        ))}
      </TableShell>
    </div>
  );
}

export function MemoryPage({ accounts }: { accounts: AccountInfo[] }) {
  const f = useUrlFilters();
  const tab = f.get("tab") === "facts" ? "facts" : "tree";
  return (
    <div>
      <PageHeader icon={IconBrain} title="Memory" subtitle="Trí nhớ cell giữ theo tầng Client › Kênh › Nhóm / Chat 1-1 / Người - tri thức dài hạn nằm ở website của client (5/95)" />
      <div className="mb-4 flex gap-1 border-b border-line" role="tablist">
        {(
          [
            ["tree", "Theo cây"],
            ["facts", "Fact đã ghi nhớ"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => f.set({ tab: id === "tree" ? "" : id, client: "", channel: "" })}
            className={`-mb-px border-b-2 px-3 py-2 text-[14px] ${tab === id ? "border-brand-500 font-semibold text-brand-700" : "border-transparent text-ink-soft hover:text-ink"}`}
            data-memory-tab={id}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "tree" ? <MemoryTree /> : <FactsTable accounts={accounts} />}
    </div>
  );
}
