/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 (doc 30 BM-9, D144-17) — view "⑩ Khen & chê" của trang Điều phối (chỉ admin cell):
// mỗi phản hồi khen / chê / làm lại của khách cho Guru (audit guru.feedback, chỉ mã) KÈM câu của khách và câu trả lời ngay trước của Guru — đọc lúc xem từ kho tin
// của cell theo turn_ref, đã che SĐT / email / số tài khoản; tool lượt đó đã gọi; mở trace; nút "Đã xử lý" (audit guru.feedback.reviewed). Bộ lọc trên URL (R-ROUTE):
// days · tenant · guru · kind · term · tool. Light-only như phần còn lại của dashboard cell. Không xuất ra Hub / site (R-B2B2C).
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { request } from "../dashboard-api-client";
import { useUrlFilters } from "../shared/client-tree";
import { Badge, formatTime } from "../shared/ui-bits";
import { GF_DAYS, guruFeedbackQuery, KIND_LABEL, KIND_TONE, normalizeGuruFeedback, termLabel, type GfKind, type GfList } from "./ops-guru-feedback-model";
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — panel "📖 Từ điển khen / chê" (sửa từ khoá bắt nhầm ngay trên màn này, BM-9)
import { GuruDictPanel } from "./ops-guru-dict-panel";

const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top";

function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: string }) {
  return (
    <div className="gc-card px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</div>
      <div className={`text-[18px] font-bold tabular-nums ${tone ?? ""}`}>{value}</div>
      {sub && <div className="text-[12px] text-ink-soft">{sub}</div>}
    </div>
  );
}

export function GuruFeedbackView({ domainSelect }: { domainSelect?: (value: string, onChange: (tenant: string) => void) => ReactNode }) {
  const f = useUrlFilters();
  const days = Number(f.get("days")) || 7;
  const tenant = f.get("tenant");
  const guru = f.get("guru");
  const kind = f.get("kind");
  const term = f.get("term");
  const tool = f.get("tool");
  const [d, setD] = useState<GfList | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let stale = false;
    setErr("");
    request<unknown>(`/api/ops/guru-feedback${guruFeedbackQuery({ days, tenant: tenant || undefined, guru: guru || undefined, kind: kind || undefined, term: term || undefined, tool: tool || undefined })}`)
      .then((r) => { if (!stale) setD(normalizeGuruFeedback(r)); })
      .catch((e: unknown) => { if (!stale) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, [days, tenant, guru, kind, term, tool, reload]);

  async function markDone(id: number) {
    setBusy(id);
    try {
      await request(`/api/ops/guru-feedback/${id}/reviewed`, { method: "POST" });
      setReload((n) => n + 1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const btn = (on: boolean) => `rounded border px-2 py-0.5 ${on ? "border-brand-600 text-brand-600" : "border-line"}`;
  return (
    <div data-ops="guru-feedback-view">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Trong{" "}
          <select value={String(days)} onChange={(e) => f.set({ days: e.target.value === "7" ? null : e.target.value })} className="rounded border border-line px-2 py-1" data-ops="gf-days">
            {GF_DAYS.map((n) => (
              <option key={n} value={n}>
                {n} ngày
              </option>
            ))}
          </select>
        </label>
        {domainSelect?.(tenant, (t) => f.set({ tenant: t || null }))}
        <label>
          Guru{" "}
          <select value={guru} onChange={(e) => f.set({ guru: e.target.value || null })} className="rounded border border-line px-2 py-1" data-ops="gf-guru">
            <option value="">tất cả</option>
            {(d?.gurus ?? []).map((g) => (
              <option key={g} value={String(g)}>
                {g === 0 ? "không gắn Guru" : `Guru #${g}`}
              </option>
            ))}
          </select>
        </label>
        <span className="flex gap-1">
          <button type="button" onClick={() => f.set({ kind: null })} className={btn(kind === "")}>tất cả</button>
          {(Object.keys(KIND_LABEL) as GfKind[]).map((k) => (
            <button key={k} type="button" onClick={() => f.set({ kind: k })} className={btn(kind === k)} data-ops={`gf-kind-${k}`}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </span>
        <label>
          Từ khoá trúng{" "}
          <select value={term} onChange={(e) => f.set({ term: e.target.value || null })} className="rounded border border-line px-2 py-1" data-ops="gf-term">
            <option value="">tất cả</option>
            {(d?.terms ?? []).map(([t, n]) => (
              <option key={t} value={t}>
                {termLabel(t)} ({n})
              </option>
            ))}
          </select>
        </label>
        <label>
          Công cụ{" "}
          <select value={tool} onChange={(e) => f.set({ tool: e.target.value || null })} className="rounded border border-line px-2 py-1" data-ops="gf-tool">
            <option value="">tất cả</option>
            <option value="yes">có gọi tool</option>
            <option value="no">không gọi tool</option>
          </select>
        </label>
      </div>
      {err && <div className="gc-card mb-4 px-4 py-3.5 text-[13px] text-red-600">Không tải được: {err}</div>}
      {!d && !err && <div className="gc-card mb-4 px-4 py-3.5 text-[13px]">Đang tải…</div>}
      {/* [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — từ điển: chip term ⇔ bộ lọc `term` trên URL (bấm chip ⇒ lọc bảng; term đang lọc được tô ở cả hai nơi) */}
      <GuruDictPanel activeTerm={term} onPickTerm={(t) => f.set({ term: t })} />
      {d && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-ops="gf-kpis">
            <Tile label="👏 Khen" value={d.counts.praise} sub={`${d.days} ngày · tối đa 3 / khách / ngày`} tone="text-green-700" />
            <Tile label="👎 Chê" value={d.counts.complaint} sub="theo từ điển" tone={d.counts.complaint ? "text-red-700" : undefined} />
            <Tile label="↻ Làm lại" value={d.counts.redo} sub="tín hiệu right-first-time@1" tone={d.counts.redo ? "text-amber-700" : undefined} />
            <Tile label="Đã xử lý" value={`${d.counts.reviewed} / ${d.total}`} sub="bấm “Đã xử lý” sau khi đã sửa cell" />
          </div>
          <div className="gc-card mb-4 px-4 py-3.5">
            <h3 className="mb-1 text-[13px] font-semibold text-ink">Phản hồi kèm tin nhắn trước đó ({d.items.length})</h3>
            <p className="mb-2 text-[12px] text-ink-soft">Chữ đọc lúc xem từ kho tin của cell (không lưu trong sổ), đã che SĐT / email / số tài khoản. Tin đã hết hạn lưu thì chỉ còn số liệu.</p>
            {d.items.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có phản hồi nào trong {d.days} ngày với bộ lọc này.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]" data-ops="gf-table">
                  <thead>
                    <tr>
                      {["Giờ", "Tenant · số", "Guru", "Loại", "Từ khoá", "Câu của khách", "Câu trả lời trước của Guru", "Tool", "Trace", ""].map((h, k) => (
                        <th key={k} className={th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((x) => (
                      <tr key={x.id} data-gf={x.id} className={x.reviewed ? "opacity-60" : undefined}>
                        <td className={`${td} whitespace-nowrap tabular-nums`}>{formatTime(x.at)}</td>
                        <td className={`${td} whitespace-nowrap`}>k-{x.tenant_id} · …{x.account_id.slice(-4)}</td>
                        <td className={`${td} whitespace-nowrap`}>{x.guru_id ? `#${x.guru_id}` : "—"}</td>
                        <td className={td}><Badge tone={KIND_TONE[x.kind]}>{KIND_LABEL[x.kind]}</Badge></td>
                        <td className={`${td} whitespace-nowrap`}>
                          {/* [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — chip term: bấm ⇒ lọc, bấm lại ⇒ bỏ lọc; term đang lọc được tô (khớp chip trong panel từ điển) */}
                          <button
                            type="button"
                            className={`rounded-full px-1.5 text-brand-600 hover:underline ${term === x.term ? "bg-brand-50 font-semibold ring-1 ring-brand-600" : ""}`}
                            onClick={() => f.set({ term: term === x.term ? null : x.term })}
                            title={term === x.term ? `Bỏ lọc ${x.term}` : `Lọc theo ${x.term}`}
                            data-ops="gf-term-chip"
                          >
                            {termLabel(x.term)}
                          </button>
                        </td>
                        <td className={`${td} max-w-[280px] break-words`}>{x.customer_text ?? <span className="text-ink-soft">(tin đã hết hạn lưu)</span>}</td>
                        <td className={`${td} max-w-[360px] break-words text-ink-soft`}>{x.guru_reply ?? <span>—</span>}</td>
                        <td className={`${td} text-[12px]`}>{x.tools.length ? x.tools.join(", ") : "—"}</td>
                        <td className={`${td} whitespace-nowrap`}>{x.turn_id ? <Link className="text-brand-600 hover:underline" to={`/trace?turnId=${x.turn_id}`}>mở</Link> : "—"}</td>
                        <td className={`${td} whitespace-nowrap`}>
                          {x.reviewed ? (
                            <span className="text-[12px] text-green-700">✓ đã xử lý</span>
                          ) : (
                            <button type="button" disabled={busy === x.id} onClick={() => void markDone(x.id)} className="rounded border border-line px-2 py-0.5 text-[12px] hover:bg-tile disabled:opacity-40" data-ops="gf-reviewed">
                              Đã xử lý
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
