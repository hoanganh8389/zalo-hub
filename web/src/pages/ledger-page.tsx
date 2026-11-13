/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 03:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4/C8 — trang "Sổ cái token" (R-TOKEN-LEDGER-CELL): 5 thẻ + bốn chế độ trên URL
//   Toàn cảnh (⑨, mặc định) domain › account · Sổ cái theo client › hàng sổ (lọc người / phiên) · Chính sách token (C5/C7) · Toàn vẹn (C6).
// Cell là nơi DUY NHẤT thấy token thật, giá vốn, lãi. Người = vai + 8 ký tự hash (cell không có tên WP user). Light-only, token brand-*.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ACTOR_LABEL, fmtUsd, fmtVnd, ledgerApi, maskLabel, type LedgerClientRow, type LedgerRange, type LedgerRow, type LedgerSummary, type PanoramaDomain } from "../ledger-api-client";
import { PageHeader } from "../layout/page-header";
import { ClientLabel, fmtCompact, fmtNum, GroupLabel, useUrlFilters } from "../shared/client-tree";
import { IconFileText } from "../shared/dashboard-icons";
import { Badge, formatTime } from "../shared/ui-bits";
import { LedgerPolicySection } from "./ledger-policy-section";
import { PlanFloorSection } from "./plan-floor-section"; // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2
import { LedgerIntegritySection } from "./ledger-integrity-section";
import { LedgerMissingPriceBlock } from "./ledger-missing-price-block"; // [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6)

type View = "panorama" | "ledger" | "policy" | "integrity";
const VIEWS: { key: View; label: string }[] = [
  { key: "panorama", label: "Toàn cảnh" },
  { key: "ledger", label: "Sổ cái" },
  { key: "policy", label: "Chính sách token" },
  { key: "integrity", label: "Toàn vẹn" },
];
const RANGES: { key: LedgerRange; label: string }[] = [
  { key: "24h", label: "24 giờ" },
  { key: "7d", label: "7 ngày" },
  { key: "30d", label: "30 ngày" },
];

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-line bg-surface" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={`border-r border-line px-3 py-1.5 text-[13px] last:border-r-0 ${value === o.key ? "bg-ink font-semibold text-white" : "text-ink-soft hover:bg-tile"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Tile({ k, label, value, sub, tone }: { k: string; label: string; value: string; sub?: ReactNode; tone?: "brand" | "soft" }) {
  return (
    <div className="gc-card grid gap-1 px-4 py-3.5" data-ledger-tile={k}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</span>
      <span className={`text-[22px] font-bold leading-none tabular-nums ${tone === "brand" ? "text-brand-600" : tone === "soft" ? "text-ink-soft" : "text-ink"}`}>{value}</span>
      {sub && <span className="text-[12px] text-ink-soft">{sub}</span>}
    </div>
  );
}

const th = "whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "whitespace-nowrap border-b border-line/60 px-3 py-2 align-top tabular-nums";
const num = `${td} text-right`;

function Tiles({ s }: { s: LedgerSummary }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-ledger-summary="1">
      <Tile k="real" label="Token thật" value={fmtNum(s.real_tokens)} sub={`${fmtNum(s.llm_calls)} lời gọi LLM`} tone="soft" />
      <Tile k="billed" label="Token tính phí" value={fmtNum(s.billed_tokens)} sub="số khách thấy (Hub chép nguyên)" />
      <Tile k="cost" label="Giá vốn" value={fmtUsd(s.cost_usd)} sub={`≈ ${fmtVnd(s.cost_vnd)}`} />
      <Tile k="revenue" label="Doanh thu token" value={fmtUsd(s.revenue_usd)} sub={`≈ ${fmtVnd(s.revenue_vnd)}`} tone="brand" />
      <Tile k="profit" label="Lãi gộp" value={fmtUsd(s.gross_profit_usd)} sub={s.gross_margin_pct === null ? "—" : `${s.gross_margin_pct.toLocaleString("vi-VN")} % doanh thu`} />
      <Tile k="tools" label="Lượt tool" value={fmtNum(s.tool_calls.builtin + s.tool_calls.mcp)} sub={`${fmtNum(s.tool_calls.builtin)} builtin · ${fmtNum(s.tool_calls.mcp)} MCP`} />
    </div>
  );
}

function lagLabel(oldest: string | null): string {
  if (!oldest) return "trễ 0";
  const min = Math.max(0, Math.round((Date.now() - Date.parse(oldest)) / 60_000));
  return min >= 60 ? `trễ ${Math.floor(min / 60)} g ${min % 60} ph` : `trễ ${min} ph`;
}

function PolicyCell({ p }: { p: PanoramaDomain["policy"] }) {
  const src = p.source === "tenant" ? "riêng" : p.source === "global" ? (p.follow_global ? "theo chung" : "chung") : "chưa có mốc";
  return (
    <span title={p.since ? `từ ${formatTime(p.since)}` : ""}>
      {src} {p.source === "none" ? "" : `${p.markup_pct.toLocaleString("vi-VN")} %`}
    </span>
  );
}

/** C8 Toàn cảnh domain › account (mockup ⑨): đỏ = lãi 0, cam = gửi bản sao cho site trễ > 1 giờ */
function Panorama({ range, onAccount }: { range: LedgerRange; onAccount: (tenant: number, account: string) => void }) {
  const [domains, setDomains] = useState<PanoramaDomain[] | null>(null);
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const [loi, setLoi] = useState("");
  useEffect(() => {
    ledgerApi
      .panorama(range)
      .then((r) => {
        setDomains(r.domains);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, [range]);
  if (loi) return <p className="text-[13px] text-red-700">{loi}</p>;
  if (!domains) return <p className="text-[13px] text-ink-soft">Đang tải…</p>;
  const heads = ["Domain › Account", "Token thật", "Token tính phí", "Giá vốn", "Doanh thu", "Lãi", "Lượt trả lời", "Phiên", "Tool (b / m)", "Mốc", "Gửi site"];
  return (
    <div className="gc-card overflow-x-auto p-0" data-ledger-panorama="1">
      <table className="w-full min-w-[1100px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line">
            {heads.map((h, i) => (
              <th key={h} className={`${th} ${i >= 1 && i <= 8 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {domains.length === 0 && (
            <tr>
              <td colSpan={heads.length} className="px-3 py-4 text-ink-soft">
                Chưa có hàng sổ nào trong khoảng này.
              </td>
            </tr>
          )}
          {domains.map((d) => {
            const open = !closed.has(d.tenant_id);
            const zero = d.flags.includes("zero_margin");
            const lagWorst = d.accounts.map((a) => a.client_ledger.oldest_unacked_at).filter((x): x is string => !!x).sort()[0] ?? null;
            return (
              <Fragment key={d.tenant_id}>
                <tr
                  className="cursor-pointer bg-tile/60 font-semibold hover:bg-tile"
                  onClick={() => setClosed((s) => (s.has(d.tenant_id) ? new Set([...s].filter((x) => x !== d.tenant_id)) : new Set([...s, d.tenant_id])))}
                  data-ledger-domain={d.tenant_id}
                >
                  <td className={td}>
                    <span className={`mr-2 inline-block w-3 text-ink-soft transition-transform ${open ? "rotate-90" : ""}`}>›</span>
                    <ClientLabel client={d.client} tenantId={d.tenant_id} />
                    {d.flags.includes("hub_mismatch") && (
                      <span className="ml-2">
                        <Badge tone="red">lệch đối soát</Badge>
                      </span>
                    )}
                  </td>
                  <td className={`${num} text-ink-soft`}>{fmtNum(d.real_tokens)}</td>
                  <td className={num}>{fmtNum(d.billed_tokens)}</td>
                  <td className={num}>{fmtUsd(d.cost_usd)}</td>
                  <td className={num}>{fmtUsd(d.revenue_usd)}</td>
                  <td className={`${num} ${zero ? "bg-brand-50 font-semibold text-brand-700" : ""}`}>{fmtUsd(d.gross_profit_usd)}</td>
                  <td className={num}>{fmtNum(d.turns)}</td>
                  <td className={num}>{fmtNum(d.sessions)}</td>
                  <td className={num}>
                    {fmtNum(d.tool_calls.builtin)} / {fmtNum(d.tool_calls.mcp)}
                  </td>
                  <td className={td}>
                    <PolicyCell p={d.policy} />
                  </td>
                  <td className={`${td} ${d.flags.includes("client_late") ? "bg-amber-50 text-amber-800" : ""}`}>{d.tenant_id > 0 ? lagLabel(lagWorst) : "nội bộ"}</td>
                </tr>
                {open &&
                  d.accounts.map((a) => (
                    <tr key={a.account_id} className="cursor-pointer hover:bg-tile" onClick={() => onAccount(d.tenant_id, a.account_id)} data-ledger-account={a.account_id}>
                      <td className={`${td} pl-10`}>
                        <span className="inline-flex items-center gap-2">
                          <GroupLabel group={a.platform_group} label={a.platform_label} />
                          <span className="text-ink">{maskLabel(a.label)}</span>
                        </span>
                      </td>
                      <td className={`${num} text-ink-soft`}>{fmtNum(a.real_tokens)}</td>
                      <td className={num}>{fmtNum(a.billed_tokens)}</td>
                      <td className={num}>{fmtUsd(a.cost_usd)}</td>
                      <td className={num}>{fmtUsd(a.revenue_usd)}</td>
                      <td className={`${num} ${a.flags.includes("zero_margin") ? "bg-brand-50 font-semibold text-brand-700" : ""}`}>{fmtUsd(a.gross_profit_usd)}</td>
                      <td className={num}>{fmtNum(a.turns)}</td>
                      <td className={num}>{fmtNum(a.sessions)}</td>
                      <td className={num}>
                        {fmtNum(a.tool_calls.builtin)} / {fmtNum(a.tool_calls.mcp)}
                      </td>
                      <td className={td} />
                      <td className={`${td} ${a.client_ledger.late ? "bg-amber-50 text-amber-800" : ""}`} title={`đã gửi ${a.client_ledger.acked_seq}/${a.client_ledger.last_account_seq} · ${a.client_ledger.state}`}>
                        {d.tenant_id <= 0 ? "—" : a.client_ledger.behind === 0 ? "✓" : `${lagLabel(a.client_ledger.oldest_unacked_at)} (${fmtNum(a.client_ledger.behind)} hàng)`}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-line px-3 py-2 text-[12px] text-ink-soft">
        Ô đỏ = lãi 0 (mốc 0 %: doanh thu = giá vốn). Lãi không âm vì doanh thu = giá vốn × (1 + bonus). Ô cam = account gửi bản sao cho site trễ &gt; 1 giờ. Bấm account ⇒ hàng sổ, lọc theo người và phiên.
      </p>
    </div>
  );
}

function ByClient({ range, onPick, picked }: { range: LedgerRange; onPick: (tenant: number) => void; picked: number | null }) {
  const [rows, setRows] = useState<LedgerClientRow[] | null>(null);
  useEffect(() => {
    ledgerApi
      .byClient(range)
      .then((r) => setRows(r.rows))
      .catch(() => setRows([]));
  }, [range]);
  if (!rows) return <p className="text-[13px] text-ink-soft">Đang tải…</p>;
  return (
    <div className="gc-card mb-4 overflow-x-auto p-0" data-ledger-by-client="1">
      <table className="w-full min-w-[820px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line">
            {["Client", "Token thật", "Token tính phí", "Giá vốn", "Doanh thu", "Lãi gộp", "Lượt"].map((h, i) => (
              <th key={h} className={`${th} ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-4 text-ink-soft">
                Chưa có hàng sổ nào trong khoảng này.
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.tenant_id} className={`cursor-pointer hover:bg-tile ${picked === r.tenant_id ? "bg-brand-50" : ""}`} onClick={() => onPick(r.tenant_id)}>
              <td className={td}>
                <ClientLabel client={r.client} tenantId={r.tenant_id} />
              </td>
              <td className={`${num} text-ink-soft`}>{fmtNum(r.real_tokens)}</td>
              <td className={num}>{fmtNum(r.billed_tokens)}</td>
              <td className={num}>{fmtUsd(r.cost_usd)}</td>
              <td className={num}>{fmtUsd(r.revenue_usd)}</td>
              <td className={num}>{fmtUsd(r.gross_profit_usd)}</td>
              <td className={num}>{fmtNum(r.turns)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { llm: "LLM", tool: "Tool", adjust: "Điều chỉnh", reversal: "Đảo" };

/** C4 hàng sổ của một client, lọc theo Số › Người (vai + hash 8) › Phiên › loại - filter nằm trên URL (R-CLIENT-TREE) */
function Rows({ tenant }: { tenant: number }) {
  const f = useUrlFilters();
  const [data, setData] = useState<{ rows: LedgerRow[]; next_seq: number | null } | null>(null);
  const [loi, setLoi] = useState("");
  // [2026-10-25 10:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — + subject_ref (một tệp, từ menu "📄 Đọc tài liệu")
  const q = { tenant, account: f.get("account") || undefined, actor_role: f.get("actor_role") || undefined, actor: f.get("actor") || undefined, thread: f.get("thread") || undefined, kind: f.get("kind") || undefined, subject_ref: f.get("subject_ref") || undefined, from_seq: Number(f.get("from_seq")) || undefined, limit: 50 };
  const key = JSON.stringify(q);
  useEffect(() => {
    ledgerApi
      .rows(q)
      .then((r) => {
        setData(r);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <div className="gc-card p-4" data-ledger-rows={tenant}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-semibold text-ink">Hàng sổ</span>
        {q.account && (
          <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-ink-soft hover:bg-tile" onClick={() => f.set({ account: "" })}>
            Số {maskLabel(q.account)} ✕
          </button>
        )}
        {q.thread && (
          <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-ink-soft hover:bg-tile" onClick={() => f.set({ thread: "" })}>
            Phiên {q.thread.slice(0, 18)} ✕
          </button>
        )}
        {q.subject_ref && (
          <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-ink-soft hover:bg-tile" onClick={() => f.set({ subject_ref: "" })} title="Hàng sổ của một tệp (subject_ref)">
            Tệp {q.subject_ref.slice(0, 24)} ✕
          </button>
        )}
        <select className="gc-input w-auto py-1" value={q.actor_role ?? ""} onChange={(e) => f.set({ actor_role: e.target.value, actor: "" })} aria-label="Lọc theo người">
          <option value="">Mọi người</option>
          {Object.entries(ACTOR_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className="gc-input w-auto py-1" value={q.kind ?? ""} onChange={(e) => f.set({ kind: e.target.value })} aria-label="Loại hàng">
          <option value="">Mọi loại</option>
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input className="gc-input w-36 py-1 font-mono" placeholder="hash 8 ký tự" value={q.actor ?? ""} onChange={(e) => f.set({ actor: e.target.value.trim() })} aria-label="Lọc theo hash người" />
      </div>
      {loi && <p className="text-[13px] text-red-700">{loi}</p>}
      {!data ? (
        <p className="text-[13px] text-ink-soft">Đang tải…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1200px] text-left text-[12px]">
            <thead>
              <tr className="border-b border-line">
                {["Seq", "Giờ", "Loại", "Nền tảng · số", "Người", "Phiên", "Model / tool", "Thật", "Tính phí", "Giá vốn", "Doanh thu", "Mốc", "Băm"].map((h, i) => (
                  <th key={h} className={`${th} ${i >= 7 && i <= 10 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="px-3 py-4 text-ink-soft">
                    Không có hàng nào khớp bộ lọc.
                  </td>
                </tr>
              )}
              {data.rows.map((r) => (
                <tr key={r.seq} className={r.is_error ? "text-ink-soft" : ""}>
                  <td className={`${td} font-mono`}>{r.seq}</td>
                  <td className={td}>{formatTime(r.occurred_at)}</td>
                  <td className={td}>
                    <Badge tone={r.entry_kind === "llm" ? "gray" : r.entry_kind === "tool" ? (r.tool_kind === "mcp" ? "amber" : "green") : "red"} dot={false}>
                      {KIND_LABEL[r.entry_kind] ?? r.entry_kind}
                      {r.tool_kind ? ` · ${r.tool_kind}` : ""}
                    </Badge>
                  </td>
                  <td className={td}>
                    <button type="button" className="hover:underline" onClick={() => f.set({ account: r.account_id })}>
                      {r.platform_label} · {maskLabel(r.account_id)}
                    </button>
                  </td>
                  <td className={td}>
                    <button type="button" className="hover:underline" onClick={() => f.set({ actor_role: r.actor_role, actor: r.actor ?? "" })}>
                      {ACTOR_LABEL[r.actor_role] ?? r.actor_role}
                      {r.actor ? <span className="ml-1 font-mono text-ink-soft">{r.actor}</span> : r.contact_ref ? <span className="ml-1 font-mono text-ink-soft">#{r.contact_ref.replace(/^h:/, "").slice(0, 4)}</span> : null}
                    </button>
                  </td>
                  <td className={td}>
                    {r.thread_id ? (
                      <button type="button" className="font-mono text-ink-soft hover:underline" onClick={() => f.set({ thread: r.thread_id })} title={r.thread_id}>
                        {r.thread_id.slice(0, 14)}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className={td}>{r.tool ? `${r.tool}${r.units ? ` ×${r.units.toLocaleString("vi-VN")}` : ""}` : r.model}</td>
                  <td className={`${num} text-ink-soft`}>{fmtNum(r.real_tokens)}</td>
                  <td className={num}>{fmtNum(r.billed_tokens)}</td>
                  <td className={num} title={r.cost_source}>
                    {fmtUsd(r.cost_usd)}
                  </td>
                  <td className={num}>{fmtUsd(r.revenue_usd)}</td>
                  <td className={td}>
                    {r.markup_pct.toLocaleString("vi-VN")} %{r.policy_id ? <span className="ml-1 text-ink-soft">#{r.policy_id}</span> : ""}
                  </td>
                  <td className={`${td} font-mono text-ink-soft`} title={r.row_hash}>
                    …{r.row_hash.slice(-8)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.next_seq !== null && (
            <button type="button" className="mt-3 rounded-lg border border-line px-3 py-1.5 text-[13px] hover:bg-tile" onClick={() => f.set({ from_seq: data.next_seq })}>
              Cũ hơn (từ seq {data.next_seq})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function LedgerPage() {
  const f = useUrlFilters();
  const view = (VIEWS.some((v) => v.key === f.get("view")) ? f.get("view") : "panorama") as View;
  const range = (RANGES.some((r) => r.key === f.get("range")) ? f.get("range") : "7d") as LedgerRange;
  const tenantRaw = f.get("tenant");
  const tenant = tenantRaw !== "" && /^\d+$/.test(tenantRaw) ? Number(tenantRaw) : null;
  const [summary, setSummary] = useState<LedgerSummary | null>(null);

  useEffect(() => {
    ledgerApi
      .summary(range)
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [range]);

  return (
    <div data-ledger-page="1">
      <PageHeader icon={IconFileText} title="Sổ cái token" subtitle="Chỉ cell đo token, áp token bonus và ghi sổ (R-TOKEN-LEDGER-CELL). Khách và Hub chỉ thấy token tính phí; cell thấy cả giá vốn và lãi." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Seg label="Khoảng" value={range} options={RANGES} onChange={(v) => f.set({ range: v })} />
        <Seg label="Chế độ" value={view} options={VIEWS} onChange={(v) => f.set({ view: v, tenant: "", account: "", actor: "", actor_role: "", thread: "", kind: "", subject_ref: "", from_seq: "" })} />
      </div>
      {summary && view !== "policy" && view !== "integrity" && <Tiles s={summary} />}
      {summary && view !== "policy" && view !== "integrity" && <LedgerMissingPriceBlock range={range} count={summary.missing_price?.rows ?? 0} />}
      {view === "panorama" && <Panorama range={range} onAccount={(t, a) => f.set({ view: "ledger", tenant: t, account: a })} />}
      {view === "ledger" && (
        <>
          <ByClient range={range} picked={tenant} onPick={(t) => f.set({ tenant: t, account: "", actor: "", actor_role: "", thread: "", from_seq: "" })} />
          {tenant !== null ? <Rows tenant={tenant} /> : <p className="text-[13px] text-ink-soft">Bấm một client để xem hàng sổ.</p>}
        </>
      )}
      {view === "policy" && (
        <div className="grid gap-4">
          <LedgerPolicySection />
          <PlanFloorSection />
        </div>
      )}
      {view === "integrity" && <LedgerIntegritySection />}
      {summary && view !== "policy" && view !== "integrity" && (
        <p className="mt-3 text-[12px] text-ink-soft">
          Tổng cộng từ sổ cái (gồm bút toán đảo). ₫ theo tỷ giá cell chụp ở từng hàng. Token tính phí = ceil(token × (1 + bonus)) theo từng phần prompt / completion. {fmtCompact(summary.rows)} hàng trong khoảng.
        </p>
      )}
    </div>
  );
}
