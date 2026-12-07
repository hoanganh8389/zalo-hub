/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C2 — trang "📄 Đọc tài liệu" (doc 35 §2): mỗi ngày trả lời bốn câu — đọc bao nhiêu · đọc tốt không · là loại gì · đã vào sổ chưa.
//   ① Hôm nay (thẻ số) · ② Theo loại tệp · ③ Phân loại (% chắc) · ④ Chất lượng + "Đọc lại trang lỗi" (S140-C3) · ⑤ Ghi sổ · ⑥ Chi phí (qua Sổ cái token) · ⑦ 7 ngày.
// [2026-10-25 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — ngăn bên của một hàng có liên kết "Sổ cái token" lọc theo subject_ref.
// KHÔNG hiện chữ đã đọc (riêng tư của tenant) — chỉ số đếm và mã. Light-only, token brand-* như trang Sổ cái token.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BOOK_LABEL, DOC_TYPE_LABEL, docReadsApi, MEDIA_LABEL, METHOD_LABEL, shiftDay, STATUS_LABEL, todayVn, type DocReadItem, type DocReadsDaily, type EntryMetaStatus, type EntryMetaTenantStat, readerStatusText } from "../doc-reads-api";
import { PageHeader } from "../layout/page-header";
import { SiteCrawlCard } from "./site-crawl-card"; // [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW
import { fmtNum, useUrlFilters } from "../shared/client-tree";
import { IconFileText } from "../shared/dashboard-icons";
import { Badge, formatTime } from "../shared/ui-bits";

const th = "whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "whitespace-nowrap border-b border-line/60 px-3 py-2 align-top tabular-nums";

function Tile({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <div className="gc-card grid gap-1 px-4 py-3.5">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</span>
      <span className="text-[22px] font-bold leading-none tabular-nums text-ink">{value}</span>
      {sub && <span className="text-[12px] text-ink-soft">{sub}</span>}
    </div>
  );
}

function Block({ n, title, children, aside }: { n: string; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="gc-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-ink">
          <span className="mr-1.5 text-brand-600">{n}</span>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** một hàng: nhãn · số · thanh % (brand) */
function BarRow({ label, count, pct, pctLabel, onClick }: { label: string; count: number; pct: number; pctLabel: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-left text-[13px] enabled:hover:bg-tile">
      <span className="truncate text-ink">{label}</span>
      <span className="tabular-nums text-ink-soft">
        {fmtNum(count)} · {pctLabel}
      </span>
      <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-tile">
        <span className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </span>
    </button>
  );
}

const fmtMs = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} ph` : `${(ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} s`);
const statusTone = (s: string): "green" | "amber" | "red" | "gray" | "blue" => (s === "full" ? "green" : s === "partial" ? "amber" : s === "failed" ? "red" : s === "running" ? "blue" : "gray");

function unitsText(u: DocReadItem["units"]): string {
  const p: string[] = [];
  if (u.ocr_page) p.push(`${fmtNum(u.ocr_page)} trang OCR`);
  if (u.stt_minute) p.push(`${u.stt_minute.toLocaleString("vi-VN")} ph ghi âm`);
  if (u.video_minute) p.push(`${u.video_minute.toLocaleString("vi-VN")} ph video`);
  return p.join(" · ") || "—";
}

/** ngăn bên: các trường mã / số của một lần đọc + liên kết Sổ cái token (S140-C5) */
function SidePanel({ row, onClose }: { row: DocReadItem; onClose: () => void }) {
  const fields: [string, ReactNode][] = [
    ["Mã sổ", row.journal_ref ?? "— (chưa có TL-)"],
    ["Tệp (subject_ref)", <span className="font-mono">{row.subject_ref}</span>],
    ["Client · số", `${row.client} · ${row.account}`],
    ["Kênh", row.channel],
    ["Loại tệp", `${MEDIA_LABEL[row.media] ?? row.media} · ${row.mime || "—"} · ${fmtNum(Math.round(row.bytes / 1024))} KB`],
    ["Phương pháp", METHOD_LABEL[row.method] ?? row.method],
    ["Trang", `${row.pages_read}/${row.pages_total}${row.pages_failed.length ? ` · lỗi: ${row.pages_failed.join(", ")}` : ""}`],
    ["Trạng thái", `${STATUS_LABEL[row.status] ?? row.status}${row.reason ? ` · ${row.reason}` : ""}`],
    ["Phân loại", row.doc_type ? `${DOC_TYPE_LABEL[row.doc_type] ?? row.doc_type}${row.doc_type_conf !== null ? ` · ${Math.round(row.doc_type_conf * 100)} %` : ""}` : "—"],
    ["Nhạy cảm", row.sensitive ? "có (số đã che)" : "không"],
    ["Ghi sổ", `${BOOK_LABEL[row.book_state] ?? row.book_state}${row.book_family ? ` · ${row.book_family}` : ""}${row.book_refs.length ? ` · ${row.book_refs.join(", ")}` : ""}${row.book_reason ? ` · ${row.book_reason}` : ""}`],
    ["Đơn vị", unitsText(row.units)],
    ["Token", row.tokens ? `${fmtNum(row.tokens.real)} thật · ${fmtNum(row.tokens.billed)} tính phí · ${fmtNum(row.tokens.calls)} lần gọi` : "—"], // [2026-10-26 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 (the model is not shown: owner)
    ["Prompt · hợp đồng", `${row.prompt_version || "—"} · ${row.contract_version || "—"}`],
    ["Cổng", Object.keys(row.gates).length ? Object.entries(row.gates).map(([k, v]) => `${k}: ${String(v)}`).join(" · ") : "—"],
    ["Ca khó", row.hard_case ? "có" : "không"],
    ["Lần đọc", `${row.attempt} · ${fmtMs(row.ms)} · ${formatTime(row.created_at)}`],
  ];
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onClick={onClose} role="presentation">
      <aside className="h-full w-full max-w-md overflow-y-auto border-l border-line bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()} aria-label="Chi tiết lần đọc" data-doc-read-panel={row.id}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-ink">Lần đọc #{row.id}</h3>
          <button type="button" className="rounded-lg border border-line px-2.5 py-1 text-[13px] hover:bg-tile" onClick={onClose}>
            Đóng
          </button>
        </div>
        <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
          {fields.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-soft">{k}</dt>
              <dd className="break-words text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-[12px] text-ink-soft">Không hiện chữ đã đọc — riêng tư của tenant (doc 35 §2).</p>
        <Link
          to={`/ledger?view=ledger&tenant=${row.tenant_id}&subject_ref=${encodeURIComponent(row.subject_ref)}`}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-[13px] font-medium text-brand-700 hover:bg-brand-100"
        >
          <IconFileText size={14} /> Sổ cái token của tệp này
        </Link>
      </aside>
    </div>
  );
}

export function DocReadsPage() {
  const f = useUrlFilters();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(f.get("day")) ? f.get("day") : todayVn();
  const tenant = /^\d+$/.test(f.get("tenant")) ? f.get("tenant") : "";
  const account = f.get("account");
  const status = f.get("status");
  const docType = f.get("doc_type");
  const bookState = f.get("book_state");
  const [daily, setDaily] = useState<DocReadsDaily | null>(null);
  const [status0, setStatus0] = useState<EntryMetaStatus | null>(null);
  const [items, setItems] = useState<DocReadItem[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [picked, setPicked] = useState<DocReadItem | null>(null);
  const [loi, setLoi] = useState("");
  const [reread, setReread] = useState<Record<number, string>>({});
  const [accountDraft, setAccountDraft] = useState(account);
  const [tenantLabels, setTenantLabels] = useState<Record<number, string>>({}); // [2026-10-26 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140: "domain · k-4560"
  useEffect(() => {
    docReadsApi.tenants().then((r) => setTenantLabels(Object.fromEntries(r.tenants.map((x) => [x.tenant_id, x.label])))).catch(() => undefined);
  }, []);

  useEffect(() => {
    docReadsApi
      .daily({ day, tenant, account })
      .then((d) => {
        setDaily(d);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
    docReadsApi
      .entryMetaStatus()
      .then(setStatus0)
      .catch(() => setStatus0(null));
  }, [day, tenant, account]);

  useEffect(() => {
    setItems(null);
    docReadsApi
      .list({ day, tenant, account, status, doc_type: docType, book_state: bookState, limit: 50 })
      .then((r) => {
        setItems(r.items);
        setNext(r.next_cursor);
      })
      .catch((e: Error) => setLoi(e.message));
  }, [day, tenant, account, status, docType, bookState]);

  const more = () => {
    if (next === null) return;
    docReadsApi
      .list({ day, tenant, account, status, doc_type: docType, book_state: bookState, limit: 50, cursor: next })
      .then((r) => {
        setItems((old) => [...(old ?? []), ...r.items]);
        setNext(r.next_cursor);
      })
      .catch((e: Error) => setLoi(e.message));
  };

  const doReread = (id: number) => {
    setReread((s) => ({ ...s, [id]: "…" }));
    docReadsApi
      .reread(id)
      .then((r) => setReread((s) => ({ ...s, [id]: r.queued === "queued" ? "Đã xếp đọc lại" : r.queued === "duplicate" ? "Đang chờ đọc" : r.queued === "capped" ? "Hết lượt hôm nay" : "Chưa nối site" })))
      .catch((e: Error) => setReread((s) => ({ ...s, [id]: e.message })));
  };

  const t = daily?.totals;
  const queueLeft = (status0?.tenants ?? []).filter((x) => !tenant || String(x.tenant_id) === tenant).reduce((a, x) => a + (x.pending_total ?? 0), 0);
  const tenantOptions = [...new Set([...Object.keys(tenantLabels).map(Number), ...(status0?.tenants ?? []).map((x) => x.tenant_id), ...(items ?? []).map((x) => x.tenant_id), ...(tenant ? [Number(tenant)] : [])])].sort((a, b) => a - b);
  const files = t?.files ?? 0;
  const bs = daily?.by_book_state ?? {};
  const max7 = Math.max(1, ...(daily?.last7 ?? []).map((x) => x.files));
  const filterChip = (label: string, key: string) => (
    <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-[12px] text-ink-soft hover:bg-tile" onClick={() => f.set({ [key]: "" })}>
      {label} ✕
    </button>
  );

  return (
    <div data-doc-reads-page="1">
      <PageHeader icon={IconFileText} title="📄 Đọc tài liệu" subtitle="Mỗi ngày: đọc bao nhiêu tệp · đọc tốt không · là loại gì · đã vào sổ chưa. Chỉ số đếm và mã — không hiện chữ đã đọc." />

      {/* bộ lọc: ngày ◀ ▶ · tenant · số */}
      <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px]">
        <div className="inline-flex items-center overflow-hidden rounded-lg border border-line bg-surface">
          <button type="button" className="px-2.5 py-1.5 hover:bg-tile" onClick={() => f.set({ day: shiftDay(day, -1) })} aria-label="Ngày trước">
            ◀
          </button>
          <input type="date" className="border-x border-line px-2 py-1 text-[13px]" value={day} max={todayVn()} onChange={(e) => f.set({ day: e.target.value })} aria-label="Ngày" />
          <button type="button" className="px-2.5 py-1.5 enabled:hover:bg-tile disabled:opacity-40" disabled={day >= todayVn()} onClick={() => f.set({ day: shiftDay(day, 1) })} aria-label="Ngày sau">
            ▶
          </button>
        </div>
        {day !== todayVn() && (
          <button type="button" className="rounded-lg border border-line px-2.5 py-1 hover:bg-tile" onClick={() => f.set({ day: "" })}>
            Hôm nay
          </button>
        )}
        <select className="gc-input w-auto py-1" value={tenant} onChange={(e) => f.set({ tenant: e.target.value })} aria-label="Tenant">
          <option value="">Mọi tenant</option>
          {tenantOptions.map((id) => (
            <option key={id} value={String(id)}>
              {tenantLabels[id] ?? `k-${id}`}
            </option>
          ))}
        </select>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            f.set({ account: accountDraft.trim() });
          }}
        >
          <input className="gc-input w-44 py-1 font-mono" placeholder="Số Zalo (account id)" value={accountDraft} onChange={(e) => setAccountDraft(e.target.value)} aria-label="Số Zalo" />
        </form>
        {status && filterChip(`Trạng thái: ${STATUS_LABEL[status] ?? (status === "problem" ? "dở + lỗi" : status)}`, "status")}
        {docType && filterChip(`Loại: ${DOC_TYPE_LABEL[docType] ?? docType}`, "doc_type")}
        {bookState && filterChip(`Sổ: ${BOOK_LABEL[bookState] ?? bookState}`, "book_state")}
      </div>
      {loi && <p className="mb-3 text-[13px] text-red-700">{loi}</p>}

      {/* ① Hôm nay */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7" data-doc-reads-totals="1">
        <Tile label="Tệp đã đọc" value={t ? fmtNum(t.files) : "…"} sub={t?.hard_case ? `${fmtNum(t.hard_case)} ca khó` : undefined} />
        <Tile label="Trang OCR" value={t ? fmtNum(t.ocr_page) : "…"} />
        <Tile label="Phút ghi âm" value={t ? t.stt_minute.toLocaleString("vi-VN") : "…"} />
        <Tile label="Phút video" value={t ? t.video_minute.toLocaleString("vi-VN") : "…"} />
        <Tile label="Token đọc tệp" value={daily?.tokens ? fmtNum(daily.tokens.real) : "…"} sub={daily?.tokens ? `tính phí ${fmtNum(daily.tokens.billed)} · ${fmtNum(daily.tokens.calls)} lần gọi` : undefined} />
        <Tile label="Đọc trung vị" value={t ? fmtMs(t.median_ms) : "…"} />
        <Tile label="Hàng đợi còn" value={status0 ? fmtNum(queueLeft) : "—"} sub="tệp chờ đọc lại (lượt quét gần nhất)" />
      </div>

      {/* [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 — one tenant chosen: is its Kho reached, is its plan open, when did the site last say "a file came in" */}
      {tenant && status0 && <ReaderStatusLine stat={status0.tenants.find((x) => String(x.tenant_id) === tenant) ?? null} everyMin={status0.sweep_every_min} />}

      {/* [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW — website jobs the cell sees (PHASE-0.153 Lane C) */}
      <SiteCrawlCard />

      {daily && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          {/* ② Theo loại tệp */}
          <Block n="②" title="Theo loại tệp">
            {Object.keys(daily.by_media).length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có tệp nào trong ngày.</p>
            ) : (
              Object.entries(daily.by_media)
                .sort((a, b) => b[1].files - a[1].files)
                .map(([k, v]) => <BarRow key={k} label={MEDIA_LABEL[k] ?? k} count={v.files} pct={v.full_pct} pctLabel={`${v.full_pct.toLocaleString("vi-VN")} % đọc đủ`} />)
            )}
          </Block>

          {/* ③ Phân loại */}
          <Block n="③" title="Phân loại tài liệu">
            {Object.keys(daily.by_doc_type).length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có tệp nào được phân loại.</p>
            ) : (
              Object.entries(daily.by_doc_type)
                .sort((a, b) => b[1].files - a[1].files)
                .map(([k, v]) => (
                  <BarRow key={k} label={DOC_TYPE_LABEL[k] ?? k} count={v.files} pct={v.sure_pct} pctLabel={`${v.sure_pct.toLocaleString("vi-VN")} % chắc`} onClick={() => f.set({ doc_type: k })} />
                ))
            )}
          </Block>

          {/* ⑤ Ghi sổ */}
          <Block n="⑤" title="Ghi sổ">
            <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
              {(["offered", "recorded", "declined", "expired", "none"] as const).map((k) => (
                <button key={k} type="button" className="rounded-lg border border-line px-3 py-2 text-left hover:bg-tile" onClick={() => f.set({ book_state: k })}>
                  <div className="text-[11px] text-ink-soft">{BOOK_LABEL[k]}</div>
                  <div className="text-[18px] font-bold tabular-nums text-ink">{fmtNum(bs[k] ?? 0)}</div>
                </button>
              ))}
            </div>
            {Object.keys(daily.gate_fail).length > 0 && (
              <p className="mt-3 text-[12px] text-ink-soft">
                Trượt cổng:{" "}
                {Object.entries(daily.gate_fail)
                  .sort((a, b) => b[1] - a[1])
                  .map(([g, n]) => `${g} ×${n}`)
                  .join(" · ")}
              </p>
            )}
          </Block>

          {/* ⑦ 7 ngày */}
          <Block n="⑦" title="7 ngày">
            <div className="grid gap-1.5">
              {daily.last7.map((d) => (
                <button key={d.day} type="button" className={`grid grid-cols-[72px_minmax(0,1fr)_120px] items-center gap-2 rounded px-1 py-0.5 text-left text-[12px] hover:bg-tile ${d.day === day ? "font-semibold" : ""}`} onClick={() => f.set({ day: d.day })}>
                  <span className="tabular-nums text-ink-soft">{d.day.slice(5).split("-").reverse().join("/")}</span>
                  <span className="h-3 overflow-hidden rounded bg-tile">
                    <span className="block h-full rounded bg-brand-500/70" style={{ width: `${(d.files / max7) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-ink-soft">
                    {fmtNum(d.files)} tệp · {d.full_pct.toLocaleString("vi-VN")} %
                  </span>
                </button>
              ))}
            </div>
          </Block>
        </div>
      )}

      {/* ④ Chất lượng */}
      <Block
        n="④"
        title="Chất lượng"
        aside={
          <div className="flex flex-wrap gap-1.5 text-[12px]">
            {["full", "partial", "failed", "skipped", "running"].map((k) => (
              <button key={k} type="button" className={`rounded-full border px-2.5 py-0.5 ${status === k ? "border-brand-200 bg-brand-50 text-brand-700" : "border-line text-ink-soft hover:bg-tile"}`} onClick={() => f.set({ status: status === k ? "" : k })}>
                {STATUS_LABEL[k]} {fmtNum(daily?.by_status[k] ?? 0)}
              </button>
            ))}
            <button type="button" className={`rounded-full border px-2.5 py-0.5 ${status === "problem" ? "border-brand-200 bg-brand-50 text-brand-700" : "border-line text-ink-soft hover:bg-tile"}`} onClick={() => f.set({ status: status === "problem" ? "" : "problem" })}>
              Dở + lỗi
            </button>
          </div>
        }
      >
        {!items ? (
          <p className="text-[13px] text-ink-soft">Đang tải…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-[12px]">
              <thead>
                <tr className="border-b border-line">
                  {["Giờ", "Mã sổ", "Loại tệp", "Trang", "Trạng thái", "Phân loại", "Sổ", "Token", ""].map((h, i) => (
                    <th key={`${h}-${i}`} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-4 text-ink-soft">
                      Không có lần đọc nào khớp bộ lọc.
                    </td>
                  </tr>
                )}
                {items.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-tile" onClick={() => setPicked(r)} data-doc-read-row={r.id}>
                    <td className={td}>{formatTime(r.created_at)}</td>
                    <td className={`${td} font-mono`}>{r.journal_ref ?? <span className="text-ink-soft">{r.subject_ref.slice(0, 18)}</span>}</td>
                    <td className={td}>
                      {MEDIA_LABEL[r.media] ?? r.media} <span className="text-ink-soft">· {METHOD_LABEL[r.method] ?? r.method}</span>
                    </td>
                    <td className={td}>
                      {r.pages_read}/{r.pages_total}
                      {r.pages_failed.length > 0 && <span className="ml-1 text-red-700">lỗi {r.pages_failed.slice(0, 6).join(", ")}{r.pages_failed.length > 6 ? "…" : ""}</span>}
                    </td>
                    <td className={td}>
                      <Badge tone={statusTone(r.status)} dot={false}>
                        {STATUS_LABEL[r.status] ?? r.status}
                      </Badge>
                      {r.reason && <span className="ml-1 text-ink-soft">{r.reason.slice(0, 40)}</span>}
                    </td>
                    <td className={td}>{r.doc_type ? (DOC_TYPE_LABEL[r.doc_type] ?? r.doc_type) : <span className="text-ink-soft">—</span>}</td>
                    <td className={td}>
                      {BOOK_LABEL[r.book_state] ?? r.book_state}
                      {r.book_refs.length > 0 && <span className="ml-1 font-mono text-ink-soft">{r.book_refs.join(", ")}</span>}
                    </td>
                    <td className={td} title="Token thật (nhà cung cấp tính) · token tính phí (client trả)">
                      {r.tokens && r.tokens.calls > 0 ? (
                        <>
                          {fmtNum(r.tokens.real)}
                          <span className="ml-1 text-ink-soft">· phí {fmtNum(r.tokens.billed)}</span>
                        </>
                      ) : (
                        <span className="text-ink-soft">—</span>
                      )}
                    </td>
                    <td className={td} onClick={(e) => e.stopPropagation()}>
                      {(r.status === "partial" || r.status === "failed") &&
                        (reread[r.id] ? (
                          <span className="text-[12px] text-ink-soft">{reread[r.id]}</span>
                        ) : (
                          <button type="button" disabled={!r.journal_ref} title={r.journal_ref ? "" : "Chưa có mã TL- trong sổ"} className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 font-medium text-brand-700 enabled:hover:bg-brand-100 disabled:opacity-40" onClick={() => doReread(r.id)}>
                            Đọc lại trang lỗi
                          </button>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {next !== null && (
              <button type="button" className="mt-3 rounded-lg border border-line px-3 py-1.5 text-[13px] hover:bg-tile" onClick={more}>
                Cũ hơn
              </button>
            )}
          </div>
        )}
      </Block>

      {/* ⑥ Chi phí */}
      <p className="mt-4 text-[12px] text-ink-soft">
        ⑥ Chi phí: token theo từng tệp nằm ở Sổ cái token — bấm một hàng ⇒ “Sổ cái token của tệp này” (lọc theo subject_ref). {files > 0 ? `${fmtNum(files)} tệp trong ngày ${day}.` : ""}
      </p>

      {picked && <SidePanel row={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}

// [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 (owner 07/12: "không có trạng thái nào để theo dõi việc đã đẩy thành công về zalo-hub để chạy ocr") — the reader's view of one tenant, in words. Codes stay visible (R-ERR).
function ReaderStatusLine({ stat, everyMin }: { stat: EntryMetaTenantStat | null; everyMin: number }) {
  const r = readerStatusText(stat, everyMin);
  const cls = r.tone === "bad" ? "border-red-200 bg-red-50 text-red-800" : r.tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-line bg-surface text-ink-soft";
  return (
    <p className={`mb-4 rounded-lg border px-3 py-2 text-[13px] ${cls}`} data-reader-status={r.tone}>
      <b>Máy đọc:</b> {r.text}
    </p>
  );
}
