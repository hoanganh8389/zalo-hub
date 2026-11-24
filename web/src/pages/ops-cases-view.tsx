/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 (doc 55 §1 ③, doc 56 §7; mockup PHASE-0.145-guide-feedback-scoreboard ③) — view "⑨ Ca nghiệp vụ":
// the users' survey votes per business case from GET /api/ops/case-scoreboard (audit_log action='case.feedback', D145-13): KPIs, one row per case, % grey when
// < 5 people, ⚠ alarm, split by role (D145-17 equal weights). Filters on the URL (R-ROUTE): days · round · tenant. Read only, codes + numbers only — no user text,
// anything phone-like masked (ops-cases-model). Light-only (the zalo-hub dashboard has no dark mode).
import { useEffect, useState, type ReactNode } from "react";
import { request } from "../dashboard-api-client";
import { useUrlFilters } from "../shared/client-tree";
import { Badge } from "../shared/ui-bits";
import { caseKpis, caseQuery, caseRows, fmtRate, normalizeCaseBoard, rateTone, ROLE_KEYS, ROLE_LABEL, type CaseBoard, type RateTone, type RoleCell } from "./ops-cases-model";

const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top tabular-nums";
const TONE_CLASS: Record<RateTone, string> = { grey: "text-ink-soft", green: "text-green-700", amber: "text-amber-700", red: "text-red-700" };

function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: string }) {
  return (
    <div className="gc-card px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</div>
      <div className={`text-[18px] font-bold tabular-nums ${tone ?? ""}`}>{value}</div>
      {sub && <div className="text-[12px] text-ink-soft">{sub}</div>}
    </div>
  );
}

function Rate({ rate, votes, low }: { rate: number | null; votes: number; low: boolean }) {
  if (rate === null) return <span className="text-ink-soft">—</span>;
  return (
    <span>
      <b className={TONE_CLASS[rateTone(rate, low)]}>{fmtRate(rate)}</b>
      {low && votes > 0 && <span className="ml-1 text-[11px] text-ink-soft">ít phiếu</span>}
    </span>
  );
}

function RoleRate({ x }: { x: RoleCell | undefined }) {
  if (!x || !x.votes) return <span className="text-ink-soft">—</span>;
  return (
    <span>
      <Rate rate={x.rate} votes={x.votes} low={x.votes < 5} /> <span className="text-[11px] text-ink-soft">({x.votes})</span>
    </span>
  );
}

export function CasesView({ domainSelect }: { domainSelect?: (value: string, onChange: (tenant: string) => void) => ReactNode }) {
  const f = useUrlFilters();
  const days = Number(f.get("days")) || 30;
  const round = f.get("round");
  const tenant = f.get("tenant");
  const [b, setB] = useState<CaseBoard | null>(null);
  const [err, setErr] = useState("");
  const [roundDraft, setRoundDraft] = useState(round);
  useEffect(() => setRoundDraft(round), [round]);
  useEffect(() => {
    let stale = false;
    setErr("");
    request<unknown>(`/api/ops/case-scoreboard${caseQuery({ days, round: round || undefined, tenant: tenant || undefined })}`)
      .then((r) => { if (!stale) setB(normalizeCaseBoard(r)); })
      .catch((e: unknown) => { if (!stale) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, [days, round, tenant]);

  const k = b ? caseKpis(b) : null;
  const rows = b ? caseRows(b) : [];
  const hasTitle = rows.some((r) => r.title);
  const hasPriority = rows.some((r) => r.priority);

  return (
    <div data-ops="cases-view">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Trong{" "}
          <select value={String(days)} onChange={(e) => f.set({ days: e.target.value === "30" ? null : e.target.value })} className="rounded border border-line px-2 py-1" data-ops="cases-days">
            {[1, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} ngày
              </option>
            ))}
          </select>
        </label>
        <label>
          Đợt khảo sát{" "}
          {b && b.rounds.length > 0 ? (
            <select value={round} onChange={(e) => f.set({ round: e.target.value || null })} className="rounded border border-line px-2 py-1" data-ops="cases-round">
              <option value="">tất cả</option>
              {b.rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={roundDraft}
              onChange={(e) => setRoundDraft(e.target.value)}
              onBlur={() => f.set({ round: roundDraft.trim() || null })}
              onKeyDown={(e) => { if (e.key === "Enter") f.set({ round: roundDraft.trim() || null }); }}
              placeholder="tất cả"
              className="w-40 rounded border border-line px-2 py-1"
              data-ops="cases-round"
            />
          )}
        </label>
        {domainSelect?.(tenant, (t) => f.set({ tenant: t || null }))}
      </div>
      {err && <div className="gc-card mb-4 px-4 py-3.5 text-[13px] text-red-600">Không tải được: {err}</div>}
      {!b && !err && <div className="gc-card mb-4 px-4 py-3.5 text-[13px]">Đang tải…</div>}
      {b && k && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-ops="cases-kpis">
            <Tile label="Phiếu" value={k.ballots} sub={`${b.days} ngày${b.round ? ` · đợt ${b.round}` : ""}`} />
            <Tile label="Người trả lời" value={k.respondents ?? "—"} sub={`${k.cases_voted} ca có phiếu`} />
            <Tile label="Ca ⚠ cần xem ngay" value={k.alarms} tone={k.alarms ? "text-red-700" : "text-green-700"} sub="có phiếu “sai” hoặc lộ tài liệu" />
            <Tile label="% làm được theo vai" value={<span className="text-[13px]">{k.by_role.map((r) => `${r.label} ${fmtRate(r.rate)}`).join(" · ")}</span>} sub="mỗi phiếu tính như nhau" />
          </div>
          <div className="gc-card mb-4 px-4 py-3.5">
            <h3 className="mb-2 text-[13px] font-semibold text-ink">Từng ca ({rows.length})</h3>
            {rows.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có phiếu nào trong {b.days} ngày với bộ lọc này. Người dùng trả lời ở trang “Hướng dẫn” của Channel Gateway.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]" data-ops="cases-table">
                  <thead>
                    <tr>
                      <th className={th}>Ca</th>
                      {hasTitle && <th className={th}>Việc</th>}
                      {hasPriority && <th className={th}>Ưu tiên</th>}
                      <th className={th}>Phiếu</th>
                      <th className={th}>% người dùng</th>
                      <th className={th}>⚠</th>
                      {ROLE_KEYS.map((r) => (
                        <th key={r} className={th}>
                          {ROLE_LABEL[r]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.case} data-case={r.case} className={r.alarm ? "bg-red-50/60" : undefined}>
                        <td className={`${td} font-mono text-[12px]`}>{r.case}</td>
                        {hasTitle && <td className={`${td} max-w-[260px] whitespace-normal`}>{r.title ?? "—"}</td>}
                        {hasPriority && <td className={td}>{r.priority ?? "—"}</td>}
                        <td className={td}>{r.votes}</td>
                        <td className={td}>
                          <Rate rate={r.rate} votes={r.votes} low={r.low_confidence} />
                        </td>
                        <td className={td}>{r.alarm ? <Badge tone="red">cần xem ngay</Badge> : <span className="text-ink-soft">—</span>}</td>
                        {ROLE_KEYS.map((role) => (
                          <td key={role} className={td}>
                            <RoleRate x={r.by_role[role]} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-[12px] text-ink-soft">Dưới 5 người chấm ⇒ “ít phiếu”, không tô màu đạt / không đạt. Người dùng không thể làm một ca đạt một mình: quyền, nguồn gốc, thử lại, tốc độ, hợp đồng lấy từ máy / QA.</p>
          </div>
        </>
      )}
    </div>
  );
}
