/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35, mockup PHASE-0.132-support-trace-mockup.html) — tab "Tra lượt" of /tuning/context: ① find a customer's
// conversations by tenant + phone / number label / customer name + time range (+ only failed), ② the timeline of one conversation (saw · did · said · TCA chip), ③ one turn's
// four blocks Đã thấy · Đã làm · Đã nói · Chấm with "Sao chép mã ca" and "Hiện đầy đủ tin" (logged by the cell), ④ the tc-adherence@1 scoreboard, ⑤ states, ⑥ phone ≤ 760 px.
// Read-only. Every choice lives in the URL (R-ROUTE): a conversation / a turn / a view pushes history, a filter replaces it.
import { useEffect, useState } from "react";
import { tcApi, tcErrorOf, type TcError, type TcRebuild, type TcScope, type TcSupportAdherence, type TcSupportSearch, type TcSupportThread, type TcSupportTimelineRow, type TcSupportTurn, type TcaVerdict } from "../turn-context-api";
import { SelectMenu } from "../shared/select-menu";
import { Badge } from "../shared/ui-bits";
import { modalButton } from "./tool-settings-modal-shell";
import { RefChips, RouteChip, Skeleton, TcErrorBox, TcLink, fmtTime, type TcUrl } from "./turn-context-shared"; // [2026-10-25 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 TcLink

type SetUrl = (p: Partial<TcUrl>, m?: "push" | "replace") => void;

const TCA_LABEL: Record<string, string> = {
  "TCA-1": "Đi đúng đường",
  "TCA-2": "Không hỏi cái đã có",
  "TCA-3": "Tình trạng theo sổ",
  "TCA-4": "Việc treo không là đang làm",
  "TCA-5": "Mã nói ra có thật",
  "TCA-6": "Ngữ cảnh dựng được",
  "TCA-7": "Câu hỏi của cell được nối",
  "TCA-8": "Thẻ hết hạn mở lại đúng",
};
const TCA_IDS = Object.keys(TCA_LABEL);

/** a datetime-local value of the URL ⇒ the UTC ISO the routes compare with */
const apiIso = (local: string): string | undefined => {
  if (!local) return undefined;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};
const pct = (r: number | null): string => (r === null ? "—" : `${(r * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} %`);

// [2026-10-25 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — exported for the "Tra phạm vi" tab (one Block / Kv / loader, not a copy)
export function useLoad<T>(key: string, enabled: boolean, load: () => Promise<T>): { data: T | null; error: TcError | null; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: TcError | null }>({ data: null, error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    setState({ data: null, error: null });
    if (!enabled) return;
    let live = true;
    load()
      .then((data) => live && setState({ data, error: null }))
      .catch((e) => live && setState({ data: null, error: tcErrorOf(e) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

export function TurnContextSupportTab({ url, setUrl, scope, scopeErr }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null; scopeErr: TcError | null }) {
  const views: { id: TcUrl["view"]; label: string }[] = [
    { id: "", label: "Tra lượt" },
    { id: "adherence", label: "Chấm điểm" },
  ];
  return (
    <div className="space-y-4" data-testid="tc-support">
      <div className="flex flex-wrap gap-2" role="tablist">
        {views.map((v) => (
          <button key={v.id || "trace"} type="button" role="tab" aria-selected={url.view === v.id} onClick={() => setUrl({ view: v.id }, "push")} className={url.view === v.id ? modalButton.primary : modalButton.secondary}>
            {v.label}
          </button>
        ))}
      </div>
      {scopeErr && <TcErrorBox error={scopeErr} />}
      {url.view === "adherence" ? <AdherenceView url={url} setUrl={setUrl} scope={scope} /> : <TraceView url={url} setUrl={setUrl} scope={scope} />}
    </div>
  );
}

export function TenantSelect({ url, setUrl, scope, extra }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null; extra?: Partial<TcUrl> }) {
  return (
    <SelectMenu
      size="md"
      ariaLabel="Doanh nghiệp"
      value={url.tenant}
      disabled={!scope}
      onChange={(v) => setUrl({ tenant: v, ...extra })}
      options={[{ value: "", label: "Tất cả doanh nghiệp" }, ...(scope?.tenants ?? []).map((t) => ({ value: String(t.tenant_id), label: `${t.tenant_id} · ${t.label}` }))]}
    />
  );
}

export function Label({ text, htmlFor, children }: { text: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1 basis-[150px]">
      <label htmlFor={htmlFor} className="mb-1 block text-[12px] font-medium text-ink-soft">
        {text}
      </label>
      {children}
    </div>
  );
}

/** ⑤ the four non-data states of a list */
function ListState({ error, loading, empty, onRetry }: { error: TcError | null; loading: boolean; empty: React.ReactNode | null; onRetry?: () => void }) {
  if (error) {
    if (error.status === 403)
      return <p className="rounded-xl bg-tile px-4 py-3 text-[13px] text-ink-soft">Không có quyền. Đăng nhập dashboard cell để xem lượt.</p>;
    return <TcErrorBox error={error} onRetry={onRetry} />;
  }
  if (loading)
    return (
      <div>
        <p className="mb-2 text-[12px] text-ink-soft">Đang đọc lượt…</p>
        <Skeleton rows={4} />
      </div>
    );
  return empty ? <div className="rounded-xl bg-tile px-4 py-6 text-center text-[13px] leading-[1.7] text-ink-soft">{empty}</div> : null;
}

// ---------- ① ② ③ ----------
function TraceView({ url, setUrl, scope }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null }) {
  const [q, setQ] = useState(url.q);
  const [from, setFrom] = useState(url.from);
  const [to, setTo] = useState(url.to);
  useEffect(() => setQ(url.q), [url.q]);
  useEffect(() => setFrom(url.from), [url.from]);
  useEffect(() => setTo(url.to), [url.to]);

  const canSearch = !!url.tenant || !!url.q;
  const search = useLoad<TcSupportSearch>(`${url.tenant}|${url.q}|${url.from}|${url.to}|${url.fail}`, canSearch, () => tcApi.supportSearch({ tenant: url.tenant || undefined, q: url.q || undefined, from: apiIso(url.from), to: apiIso(url.to), fail: url.fail }));
  const hasThread = !!url.account && !!url.thread;
  const timeline = useLoad<TcSupportThread>(`${url.tenant}|${url.account}|${url.thread}|${url.from}|${url.to}`, hasThread, () => tcApi.supportThread({ tenant: url.tenant || undefined, account: url.account, thread: url.thread, from: apiIso(url.from), to: apiIso(url.to) }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setUrl({ q: q.trim(), from, to, account: "", thread: "", turn: "" });
  }
  const conv = search.data?.conversations ?? [];
  const retention = search.data?.retention_h ?? timeline.data?.retention_h ?? null;

  return (
    <>
      <form className="gc-card p-5" data-testid="tc-support-search" onSubmit={submit}>
        <div className="flex flex-wrap items-end gap-3">
          <Label text="Doanh nghiệp (tenant)">
            <TenantSelect url={url} setUrl={setUrl} scope={scope} extra={{ account: "", thread: "", turn: "" }} />
          </Label>
          <Label text="Số điện thoại / tên số / tên khách" htmlFor="tc-sp-q">
            <input id="tc-sp-q" className="gc-input w-full" value={q} maxLength={80} placeholder="vd 0562 608 899 hoặc tên khách" onChange={(e) => setQ(e.target.value)} />
          </Label>
          <Label text="Từ" htmlFor="tc-sp-from">
            <input id="tc-sp-from" type="datetime-local" className="gc-input w-full" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Label>
          <Label text="Đến" htmlFor="tc-sp-to">
            <input id="tc-sp-to" type="datetime-local" className="gc-input w-full" value={to} onChange={(e) => setTo(e.target.value)} />
          </Label>
          <button type="submit" className={modalButton.primary}>
            Tìm
          </button>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-soft">
          <input type="checkbox" checked={url.fail} onChange={(e) => setUrl({ fail: e.target.checked, turn: "" })} />
          Chỉ cuộc trò chuyện có lượt trượt
        </label>
        <p className="mt-1 text-[12px] text-ink-soft">Bỏ trống "Từ" ⇒ 24 giờ qua. Chỉ đọc: không gửi tin, không chạy tool, không đổi việc.</p>
      </form>

      <section className="gc-card p-5">
        <h3 className="mb-3 text-[16px] font-semibold text-ink">Cuộc trò chuyện khớp</h3>
        {!canSearch ? (
          <p className="rounded-xl bg-tile px-4 py-6 text-center text-[13px] text-ink-soft">Chọn doanh nghiệp hoặc nhập số điện thoại / tên khách rồi bấm Tìm.</p>
        ) : !search.data || !conv.length ? (
          <ListState
            error={search.error}
            loading={!search.data && !search.error}
            onRetry={search.reload}
            empty={
              <>
                Không có cuộc trò chuyện nào {url.q ? `của "${url.q}" ` : ""}trong khoảng giờ đã chọn. Thử mở rộng khoảng giờ.
                {retention !== null && <span className="mt-1 block text-[12px]">Lượt cũ hơn {retention} giờ không còn chẩn đoán. Tăng "Giữ chẩn đoán" ở tab Cấu hình (tối đa 168 giờ).</span>}
              </>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto max-[760px]:hidden">
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-ink-soft">
                  <tr>
                    {["Số", "Cuộc trò chuyện", "Lượt", "Trượt", "Lượt cuối"].map((h) => (
                      <th key={h} className="py-2 pr-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {conv.map((c) => (
                    <tr key={`${c.account_id}|${c.thread_ref}`} onClick={() => setUrl({ account: c.account_id, thread: c.thread_ref, turn: "" }, "push")} className={`cursor-pointer hover:bg-tile ${c.thread_ref === url.thread && c.account_id === url.account ? "bg-brand-50/60" : ""}`}>
                      <td className="py-2 pr-3">{c.account_label}</td>
                      <td className="py-2 pr-3">{c.thread_label}</td>
                      <td className="py-2 pr-3">{c.turns}</td>
                      <td className="py-2 pr-3">{c.failed_turns ? <Badge tone="red">{c.failed_turns} trượt</Badge> : <Badge tone="green">0</Badge>}</td>
                      <td className="py-2 whitespace-nowrap text-ink-soft">{fmtTime(c.last_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 min-[761px]:hidden">
              {conv.map((c) => (
                <button key={`${c.account_id}|${c.thread_ref}`} type="button" onClick={() => setUrl({ account: c.account_id, thread: c.thread_ref, turn: "" }, "push")} className={`w-full rounded-xl border border-line p-3 text-left text-[13px] ${c.thread_ref === url.thread ? "bg-brand-50/60" : "bg-surface"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink">{c.thread_label}</span>
                    {c.failed_turns ? <Badge tone="red">{c.failed_turns} trượt</Badge> : <Badge tone="green">0</Badge>}
                  </div>
                  <div className="mt-1 text-ink-soft">
                    {c.account_label} · {c.turns} lượt · {fmtTime(c.last_at)}
                  </div>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-ink-soft">
              {conv.length} cuộc trò chuyện{search.data.scan_capped ? " · đã đọc 2 000 lượt mới nhất" : ""}
              {search.data.score_capped ? " · số lượt trượt chỉ tính trên 400 lượt mới nhất" : ""}
            </p>
          </>
        )}
      </section>

      {hasThread && (
        <section className="gc-card p-5" data-testid="tc-support-timeline">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[16px] font-semibold text-ink">Dòng thời gian</h3>
            <button type="button" className="text-[12px] text-ink-soft underline" onClick={() => setUrl({ account: "", thread: "", turn: "" }, "push")}>
              Đóng
            </button>
          </div>
          {!timeline.data || !timeline.data.items.length ? (
            <ListState error={timeline.error} loading={!timeline.data && !timeline.error} onRetry={timeline.reload} empty={<>Cuộc trò chuyện này không còn lượt có chẩn đoán trong khoảng giờ đã chọn{retention !== null ? ` (giữ ${retention} giờ)` : ""}.</>} />
          ) : (
            <Timeline rows={timeline.data.items} url={url} setUrl={setUrl} />
          )}
        </section>
      )}

      {Number(url.turn) > 0 && <TurnDetail turnId={Number(url.turn)} url={url} setUrl={setUrl} />}
    </>
  );
}

function TcaChip({ a }: { a: { score: number | null; pass: number; fail: number; fail_codes: string[] } }) {
  if (a.score === null) return <Badge tone="gray">—</Badge>;
  if (a.fail > 0) {
    const ids = [...new Set(a.fail_codes.map((c) => c.split(":")[0]))].join(", ");
    return <Badge tone="red">{ids || `${a.fail} trượt`}</Badge>;
  }
  return <Badge tone="green">{`${a.pass}/${a.pass + a.fail}`}</Badge>;
}

const intentText = (i: TcSupportTimelineRow["intent"]): string => (i ? `${i.source ?? "?"} · ${i.kind ?? "?"}${i.conf !== null ? ` ${i.conf}` : ""}` : "—");
const tcText = (t: TcSupportTimelineRow["tc"]): string => `${t.message_count} tin · ${t.jobs_complete ? t.job_count : "?"} việc · ${t.ref_count} mã${t.truncated ? " · cắt" : ""}`;
const hiddenText = "[ẩn — số của doanh nghiệp]";

function Timeline({ rows, url, setUrl }: { rows: TcSupportTimelineRow[]; url: TcUrl; setUrl: SetUrl }) {
  const open = (id: number) => setUrl({ turn: String(id) }, "push");
  return (
    <>
      <div className="overflow-x-auto max-[760px]:hidden">
        <table className="w-full text-left text-[13px]">
          <thead className="text-[12px] text-ink-soft">
            <tr>
              {["Giờ", "Tin vào", "Ý định", "Turn Context", "Đường đi", "Tool", "Câu trả lời", "Bám"].map((h) => (
                <th key={h} className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.turn_id} onClick={() => open(r.turn_id)} className={`cursor-pointer align-top hover:bg-tile ${String(r.turn_id) === url.turn ? "bg-brand-50/60" : ""}`}>
                <td className="py-2 pr-3 whitespace-nowrap text-ink-soft">{fmtTime(r.at)}</td>
                <td className="max-w-[220px] py-2 pr-3">{r.content_hidden ? <span className="text-ink-soft">{hiddenText}</span> : r.user_excerpt || "—"}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{intentText(r.intent)}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{tcText(r.tc)}</td>
                <td className="py-2 pr-3">
                  <RouteChip route={r.tc.route} />
                </td>
                <td className="py-2 pr-3 font-mono text-[12px]">{r.tools.length ? r.tools.join(", ") : "—"}</td>
                <td className="max-w-[220px] py-2 pr-3">{r.content_hidden ? <span className="text-ink-soft">{hiddenText}</span> : r.reply_excerpt || "—"}</td>
                <td className="py-2">
                  <TcaChip a={r.adherence} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 min-[761px]:hidden">
        {rows.map((r) => (
          <button key={r.turn_id} type="button" onClick={() => open(r.turn_id)} className={`w-full rounded-xl border border-line p-3 text-left text-[13px] ${String(r.turn_id) === url.turn ? "bg-brand-50/60" : "bg-surface"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <b>{fmtTime(r.at)}</b>
              <RouteChip route={r.tc.route} />
              <TcaChip a={r.adherence} />
            </div>
            <p className="mt-1 text-ink-soft">{r.content_hidden ? hiddenText : r.user_excerpt || "—"}</p>
          </button>
        ))}
      </div>
    </>
  );
}

export function Kv({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-line py-1.5 text-[13px] last:border-0">
      <span className="text-ink-soft">{k}</span>
      <span className="text-right text-ink">{children}</span>
    </div>
  );
}

export function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line p-4">
      <h4 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-soft uppercase">{title}</h4>
      {children}
    </div>
  );
}

const verdictBadge = (v: TcaVerdict | undefined) => (v === "pass" ? <Badge tone="green">đạt</Badge> : v === "fail" ? <Badge tone="red">trượt</Badge> : <Badge tone="gray">không áp dụng</Badge>);

/** ③ — desktop: a card under the timeline; phone ≤ 760 px: a full-screen read-only sheet */
function TurnDetail({ turnId, url, setUrl }: { turnId: number; url: TcUrl; setUrl: SetUrl }) {
  const [full, setFull] = useState(false);
  useEffect(() => setFull(false), [turnId]);
  const d = useLoad<TcSupportTurn>(`${turnId}|${url.tenant}|${full}`, true, () => tcApi.supportTurn(turnId, { tenant: url.tenant || undefined, full }));
  const [note, setNote] = useState("");
  const [rebuilt, setRebuilt] = useState<{ busy: boolean; r: TcRebuild | null; e: TcError | null } | null>(null);
  useEffect(() => {
    setNote("");
    setRebuilt(null);
  }, [turnId]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Đã chép mã ca — dán vào phiếu hỗ trợ.");
    } catch {
      setNote(`Trình duyệt chặn chép — chép tay: ${text}`);
    }
  }
  async function rebuild() {
    setRebuilt({ busy: true, r: null, e: null });
    try {
      setRebuilt({ busy: false, r: await tcApi.preview({ turnDbId: turnId }), e: null });
    } catch (e) {
      setRebuilt({ busy: false, r: null, e: tcErrorOf(e) });
    }
  }

  const t = d.data;
  const close = () => setUrl({ turn: "" }, "push");
  return (
    <section className="gc-card p-5 max-[760px]:fixed max-[760px]:inset-0 max-[760px]:z-50 max-[760px]:overflow-y-auto max-[760px]:rounded-none" data-testid="tc-support-turn" aria-label={`Chi tiết lượt ${turnId}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[14px] text-ink">
          <b>Lượt {turnId}</b>
          {t && (
            <span className="text-ink-soft">
              {" "}
              · {fmtTime(t.head.at)} · {t.head.account_label} · {t.head.thread_label} · {t.head.input_tokens.toLocaleString("vi-VN")} token vào
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={modalButton.secondary} data-testid="tc-support-copy" disabled={!t} onClick={() => t && void copy(t.case_code)}>
            Sao chép mã ca
          </button>
          <button type="button" className={modalButton.secondary} disabled={!t || t.said.content_hidden} onClick={() => setFull((x) => !x)}>
            {full ? "Che lại" : "Hiện đầy đủ tin"}
          </button>
          <button type="button" className={modalButton.cancel} onClick={close}>
            Đóng
          </button>
        </div>
      </div>
      {note && <p className="mb-2 text-[12px] break-all text-ink-soft">{note}</p>}
      {d.error ? (
        d.error.code === "turn_context_missing" ? (
          <p className="rounded-xl bg-tile px-4 py-3 text-[13px] leading-[1.7] text-ink-soft">
            <b className="text-ink">Chẩn đoán đã hết hạn giữ.</b> {d.error.message} {d.error.hint}
          </p>
        ) : (
          <TcErrorBox error={d.error} onRetry={d.reload} />
        )
      ) : !t ? (
        <Skeleton rows={6} />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Block title="Đã thấy (Turn Context)">
            <Kv k="Tin">
              {t.saw.message_count} {t.saw.truncated ? <Badge tone="amber">đã cắt</Badge> : "(không cắt)"}
            </Kv>
            <Kv k="Việc mở">
              {t.saw.jobs_complete ? t.saw.job_count : <Badge tone="amber">chưa kiểm được</Badge>} {t.saw.open_job_refs?.length ? <RefChips refs={t.saw.open_job_refs} /> : null}
            </Kv>
            <Kv k="Mã">
              <RefChips refs={t.saw.refs} />
            </Kv>
            <Kv k="Tài liệu đang chỉ">
              {t.saw.doc_ref ?? "—"} {t.saw.ambiguous ? <Badge tone="amber">khớp nhiều dòng sổ</Badge> : null}
            </Kv>
            <Kv k="Việc treo · thẻ hết hạn">
              {t.saw.stale_count ?? 0} · {t.saw.expired_count ?? 0}
            </Kv>
            <Kv k="Nguồn">
              <span className="flex flex-wrap justify-end gap-1">
                {t.saw.source_checks.map((s) => (
                  <Badge key={s.source} tone={s.status === "ok" ? "green" : s.status === "unavailable" ? "amber" : "gray"}>
                    {s.source}: {s.status}
                  </Badge>
                ))}
              </span>
            </Kv>
            {/* [2026-10-24 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 (doc 50 §6) — Scope = ứng viên có thể tìm · Context = cái được nạp: hiện cả hai và điểm của từng ứng viên */}
            {t.saw.scope ? (
              <Kv k="Phạm vi (scope-resolver@1)">
                <span className="block text-right">
                  <span className="text-[12px] text-ink-soft">ý định {t.saw.scope.intent} · {t.saw.scope.candidates} ứng viên → {t.saw.scope.selected.length} nạp (≥ {t.saw.scope.threshold}, tối đa {t.saw.scope.limit})</span>
                  <span className="mt-1 block">
                    {t.saw.scope.top.map((c) => (
                      <span key={c.ref} className={`mr-1 inline-block rounded-md border px-1.5 py-0.5 font-mono text-[11px] ${t.saw.scope!.selected.includes(c.ref) ? "border-ink bg-ink text-white" : "border-line text-ink-soft"}`} title={c.why.join(" · ")}>
                        {c.ref} {c.score}
                      </span>
                    ))}
                  </span>
                  {/* [2026-10-25 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — open the same turn in "Tra phạm vi" (?tab=scope&turn=<id>) */}
                  <TcLink patch={{ tab: "scope", turn: String(turnId), step: "" }} className="mt-1 inline-block text-[12px] text-brand-600 underline" testid="tc-support-scope-link">
                    Tra phạm vi
                  </TcLink>
                </span>
              </Kv>
            ) : null}
            <Kv k="Turn Context chọn đường">{t.saw.tc_route ? `${t.saw.tc_route}${t.saw.tc_prefer ? ` · ${t.saw.tc_prefer}` : ""}` : "—"}</Kv>
            <Kv k="XML lúc dựng">{t.saw.valid ? <Badge tone="green">hợp lệ</Badge> : <Badge tone="red">không hợp lệ</Badge>}</Kv>
            {t.saw.snapshot ? (
              <>
                <p className="mt-2 text-[12px] text-ink-soft">Ảnh chụp XML đã che (giữ tới {t.saw.snapshot_until ? fmtTime(t.saw.snapshot_until) : "—"}).</p>
                <pre className="mt-1 max-h-[260px] overflow-auto rounded-xl bg-tile p-3 font-mono text-[11.5px] whitespace-pre-wrap break-all text-ink">{t.saw.snapshot}</pre>
              </>
            ) : (
              <>
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-700">{t.saw.rebuild_hint}</p>
                <button type="button" className={`${modalButton.secondary} mt-2`} disabled={rebuilt?.busy} onClick={() => void rebuild()}>
                  {rebuilt?.busy ? "Đang tái dựng…" : "Tái dựng XML (đã che)"}
                </button>
                {rebuilt?.e && (
                  <div className="mt-2">
                    <TcErrorBox error={rebuilt.e} />
                  </div>
                )}
                {rebuilt?.r && (
                  <>
                    <p className="mt-2 text-[12px] text-ink-soft">{rebuilt.r.label} — dựng bằng dữ liệu hôm nay.</p>
                    <pre className="mt-1 max-h-[260px] overflow-auto rounded-xl bg-tile p-3 font-mono text-[11.5px] whitespace-pre-wrap break-all text-ink">{rebuilt.r.xml_redacted}</pre>
                  </>
                )}
              </>
            )}
          </Block>

          <Block title="Đã làm">
            <Kv k="Ý định">{t.did.intent ? `${t.did.intent.source ?? "?"} · ${t.did.intent.kind ?? "?"}${t.did.intent.conf !== null ? ` · ${t.did.intent.conf}` : ""}` : "—"}</Kv>
            <Kv k="Đường đi">
              <RouteChip route={t.did.route} />
            </Kv>
            <Kv k="Lý do">{t.did.route_why ?? "—"}</Kv>
            <Kv k="Cổng việc nền">{t.did.door ? `${t.did.door.open ? "mở" : "đóng"}${t.did.door.why?.length ? ` · ${t.did.door.why.join(", ")}` : ""}${t.did.door.intent_miss ? ` · ${t.did.door.intent_miss}` : ""}` : "—"}</Kv>
            <Kv k="Hộp thư việc">{t.did.inbox ? `${t.did.inbox.road} · ${t.did.inbox.status}${t.did.inbox.live ? "" : " · treo"}` : "—"}</Kv>
            <Kv k="Yêu cầu">{t.did.request ? `${t.did.request.kind ?? "?"} · ${typeof t.did.request.decision === "string" ? t.did.request.decision : JSON.stringify(t.did.request.decision ?? "").slice(0, 60)}` : "—"}</Kv>
            <Kv k="Lượt trước hỏi lại chủ">{t.did.prev_open_ask ? "có" : "không"}</Kv>
            <Kv k="Tool">
              <span className="flex flex-wrap justify-end gap-1">
                {t.did.tools.length
                  ? t.did.tools.map((x, i) => (
                      <Badge key={`${x.name}-${i}`} tone={x.ok ? "green" : "red"}>
                        {x.name} · {x.ok ? "ok" : "lỗi"}
                        {x.by === "router" ? " · cell" : ""}
                      </Badge>
                    ))
                  : "—"}
              </span>
            </Kv>
          </Block>

          <Block title="Đã nói">
            {t.said.content_hidden ? (
              <p className="rounded-lg bg-tile px-3 py-2 text-[12px] text-ink-soft">Nội dung tin của số thuộc doanh nghiệp đang ẩn trên dashboard cell. Xem qua Bot Studio của doanh nghiệp đó.</p>
            ) : (
              <>
                <p className="text-[12px] text-ink-soft">Tin vào{t.said.full ? " (đầy đủ — lần xem đã được ghi log)" : " (đã che số điện thoại / email)"}</p>
                <pre className="mt-1 max-h-[180px] overflow-auto rounded-xl bg-tile p-3 text-[12px] whitespace-pre-wrap break-words text-ink">{t.said.user || "—"}</pre>
                <p className="mt-2 text-[12px] text-ink-soft">Câu trả lời</p>
                <pre className="mt-1 max-h-[220px] overflow-auto rounded-xl bg-tile p-3 text-[12px] whitespace-pre-wrap break-words text-ink">{t.said.text || "—"}</pre>
              </>
            )}
            {t.said.full_blocked && (
              <div className="mt-2">
                <TcErrorBox error={{ ...t.said.full_blocked, status: 0 }} />
              </div>
            )}
          </Block>

          <Block title="Chấm (tc-adherence@1)">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] text-ink-soft">
                <tr>
                  <th className="py-1 pr-2 font-medium">Kiểm tra</th>
                  <th className="py-1 pr-2 font-medium">Kết quả</th>
                  <th className="py-1 font-medium">Lý do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {TCA_IDS.map((id) => (
                  <tr key={id}>
                    <td className="py-1.5 pr-2">
                      {id} {TCA_LABEL[id]}
                    </td>
                    <td className="py-1.5 pr-2">{verdictBadge(t.score.checks[id])}</td>
                    <td className="py-1.5 font-mono text-[11px] text-ink-soft">{t.score.fail_codes.find((c) => c.startsWith(`${id}:`))?.slice(id.length + 1) ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-ink-soft">
              Điểm {t.score.score === null ? "—" : pct(t.score.score)} · {t.score.pass} đạt · {t.score.fail} trượt
            </p>
          </Block>
        </div>
      )}
    </section>
  );
}

// ---------- ④ ----------
function AdherenceView({ url, setUrl, scope }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null }) {
  const a = useLoad<TcSupportAdherence>(`${url.tenant}|${url.days}`, true, () => tcApi.supportAdherence({ tenant: url.tenant || undefined, days: url.days }));
  const [check, setCheck] = useState<string>("");
  const s = a.data?.summary;
  return (
    <div className="space-y-4" data-testid="tc-adherence">
      <div className="gc-card flex flex-wrap items-end gap-3 p-5">
        <Label text="Doanh nghiệp (tenant)">
          <TenantSelect url={url} setUrl={setUrl} scope={scope} />
        </Label>
        <Label text="Khoảng">
          <SelectMenu size="md" ariaLabel="Khoảng ngày" value={String(url.days)} onChange={(v) => setUrl({ days: Number(v) })} options={[{ value: "7", label: "7 ngày" }, { value: "30", label: "30 ngày" }]} />
        </Label>
      </div>
      {!a.data ? (
        <ListState error={a.error} loading={!a.error} empty={null} onRetry={a.reload} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 max-[760px]:grid-cols-1">
            <Stat value={pct(s!.rate)} label={`Bám Turn Context (${a.data.days} ngày)`} />
            <Stat value={String(s!.turns)} label="Lượt có Turn Context" />
            <Stat value={String(s!.ref_hallucination)} label="Lượt bịa mã (TCA-5)" />
            <Stat value={String(s!.asked_known)} label="Lượt hỏi lại cái đã có (TCA-2)" />
          </div>
          {!s!.turns ? (
            <p className="rounded-xl bg-tile px-4 py-6 text-center text-[13px] text-ink-soft">Chưa có lượt nào mang Turn Context trong {a.data.days} ngày (chẩn đoán giữ {a.data.retention_h} giờ).</p>
          ) : (
            <>
              <section className="gc-card p-5">
                <h3 className="mb-3 text-[16px] font-semibold text-ink">Theo kiểm tra</h3>
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] text-ink-soft">
                    <tr>
                      {["Kiểm tra", "Đạt", "Tỷ lệ", "Lượt trượt"].map((h) => (
                        <th key={h} className="py-2 pr-3 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {a.data.checks.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-3">
                          {c.id} {TCA_LABEL[c.id] ?? ""}
                        </td>
                        <td className="w-[30%] py-2 pr-3">
                          <div className="h-2 overflow-hidden rounded-md bg-tile">
                            <i className="block h-full bg-ink" style={{ width: `${Math.round((c.rate ?? 0) * 100)}%` }} />
                          </div>
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">{pct(c.rate)}</td>
                        <td className="py-2">
                          {c.fail ? (
                            <button type="button" className="text-brand-600 underline" onClick={() => setCheck(check === c.id ? "" : c.id)}>
                              {c.fail} lượt
                            </button>
                          ) : (
                            <span className="text-ink-soft">{c.pass + c.fail ? "0" : "không áp dụng"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {check && (
                  <div className="mt-3 rounded-xl border border-line p-3">
                    <p className="mb-2 text-[12px] text-ink-soft">
                      Lượt trượt {check} (≤ 20 mới nhất) — bấm để mở dòng thời gian của lượt
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {(a.data.failed[check] ?? []).map((f) => (
                        <button key={f.turn_id} type="button" className={modalButton.secondary} onClick={() => setUrl({ view: "", account: f.account_id, thread: f.thread_ref, turn: String(f.turn_id), from: "", to: "" }, "push")}>
                          Lượt {f.turn_id} · {fmtTime(f.at)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="gc-card p-5">
                  <h3 className="mb-3 text-[16px] font-semibold text-ink">Theo ngày</h3>
                  <table className="w-full text-left text-[13px]">
                    <tbody className="divide-y divide-line">
                      {a.data.series.map((d) => (
                        <tr key={d.day}>
                          <td className="py-1.5 pr-3">{d.day}</td>
                          <td className="py-1.5 pr-3 text-ink-soft">{d.turns} lượt</td>
                          <td className="py-1.5">{pct(d.rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
                <section className="gc-card p-5">
                  <h3 className="mb-3 text-[16px] font-semibold text-ink">Theo số</h3>
                  <table className="w-full text-left text-[13px]">
                    <tbody className="divide-y divide-line">
                      {a.data.by_account.map((x) => (
                        <tr key={x.account_id}>
                          <td className="py-1.5 pr-3">{x.account_label}</td>
                          <td className="py-1.5 pr-3 text-ink-soft">{x.turns} lượt</td>
                          <td className="py-1.5">{pct(x.rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>
              {a.data.scan_capped && <p className="text-[12px] text-ink-soft">Đã chấm 2 000 lượt mới nhất của khoảng này.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-line bg-tile/50 p-3">
      <div className="text-[22px] leading-none font-semibold text-ink">{value}</div>
      <div className="mt-1.5 text-[12px] leading-[1.4] text-ink-soft">{label}</div>
    </div>
  );
}
