/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 (doc 55 §4) — "Lượt & công cụ": mỗi lượt chat đã gọi gì, đáng lẽ gọi gì, điểm bao nhiêu và vì sao.
// Chỉ đọc. Bộ lọc nằm trên URL (R-ROUTE); bấm một dòng mở sheet chi tiết (khung → bước → bảng điểm trừ).
import { useEffect, useState, type ReactNode } from "react";
import { opsApi, type CallDetail, type CallRow, type CallsList } from "../ops-api-client";
import { useUrlFilters } from "../shared/client-tree";
import { Badge, formatTime } from "../shared/ui-bits";
import { BAND_TONE, CALL_KIND_LABEL, callsQuery, FLOW_LABEL, missingExpected, parseCallFilters, scoreBand, WHY_LABEL, whyLabel } from "./calls-model";
import { modalButton, ToolModalShell } from "./tool-settings-modal-shell";

const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top";

function ScoreBadge({ score }: { score: number | null }) {
  const band = scoreBand(score);
  return (
    <span title={score === null ? "chưa chấm" : undefined}>
      <Badge tone={BAND_TONE[band]} dot={false}>
        {score === null ? "—" : Math.round(score)}
      </Badge>
    </span>
  );
}

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="gc-card px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</div>
      <div className="text-[18px] font-bold tabular-nums">{value}</div>
      {sub && <div className="text-[12px] text-ink-soft">{sub}</div>}
    </div>
  );
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function CallSheet({ row, onClose }: { row: CallRow; onClose: () => void }) {
  const [d, setD] = useState<CallDetail | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setD(null);
    setErr("");
    opsApi
      .callDetail(row.turn_id)
      .then((r) => live && setD(r))
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [row.turn_id]);
  const item = d?.item ?? row;
  const drops = d?.frame.tool_drops ?? [];
  return (
    <ToolModalShell
      title={`Lượt #${row.turn_id}`}
      subtitle={`${formatTime(row.at)} · …${row.account_id.slice(-4)}`}
      onClose={onClose}
      footer={
        <button type="button" className={modalButton.cancel} onClick={onClose}>
          Đóng
        </button>
      }
    >
      <div className="rounded-xl bg-tile p-4 text-[13px]">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Câu hỏi</div>
        <p className="whitespace-pre-wrap break-words text-ink">{item.ask || "—"}</p>
      </div>
      {err && <p className="text-[13px] text-red-600">Không tải được chi tiết: {err}</p>}
      {!d && !err && <p className="text-[13px] text-ink-soft">Đang tải…</p>}
      {d && (
        <>
          <div className="rounded-xl bg-tile p-4 text-[13px]" data-ops="call-frame">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Khung của lượt</div>
            <p>Quyết định: <b>{d.frame.decision ?? "—"}</b> · Luồng: <b>{FLOW_LABEL[item.flow ?? ""] ?? item.flow ?? "—"}</b> · Loại việc mong đợi: <b>{item.expect_domain ?? "—"}</b></p>
            <p className="mt-1">Có câu hỏi mở từ lượt trước: <b>{d.frame.open_ask ? "có" : "không"}</b></p>
            <div className="mt-2">
              <div className="text-ink-soft">Công cụ bị bỏ khỏi khung:</div>
              {drops.length === 0 ? (
                <p className="text-ink-soft">Không có.</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {drops.map((x, i) => (
                    <li key={`${x.gate}:${i}`}>
                      <Badge tone="gray" dot={false}>cổng {x.gate}</Badge> {x.keys.join(", ") || `${x.n} công cụ`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-tile p-4 text-[13px]" data-ops="call-steps">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Từng bước</div>
            {d.steps.length === 0 ? (
              <p className="text-ink-soft">Chưa có bước nào được ghi.</p>
            ) : (
              <ul className="space-y-0.5">
                {d.steps.map((s) => (
                  <li key={s.n} className="tabular-nums">
                    Bước {s.n}: {s.calls} lần gọi{s.errors ? `, ${s.errors} lỗi` : ""}{s.finish ? ` · ${s.finish}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl bg-tile p-4 text-[13px]" data-ops="call-score">
            <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
              Bảng điểm trừ <ScoreBadge score={item.score} />
            </div>
            {item.why.length === 0 ? (
              <p className="text-ink-soft">{item.score === null ? "Chưa chấm." : "Không bị trừ điểm."}</p>
            ) : (
              <ul className="space-y-0.5">
                {item.why.map((w) => (
                  <li key={w}>{whyLabel(w)}</li>
                ))}
              </ul>
            )}
            {item.followup && <p className="mt-1 text-ink-soft">Tin sau của người dùng: {whyLabel(item.followup)}</p>}
          </div>
        </>
      )}
    </ToolModalShell>
  );
}

export function CallsView() {
  const f = useUrlFilters();
  const filters = parseCallFilters(f.get);
  const { days, flow, kind, low, why } = filters;
  const [d, setD] = useState<CallsList | null>(null);
  const [rows, setRows] = useState<CallRow[]>([]);
  const [more, setMore] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<CallRow | null>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    setRows([]);
    setMore(null);
    setErr("");
    opsApi
      .calls(callsQuery({ days, flow, kind, low, why }))
      .then((r) => {
        if (!live) return;
        setD(r);
        setRows(r.items);
        setMore(r.next_before);
      })
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [days, flow, kind, low, why]);
  function loadMore() {
    if (more === null || busy) return;
    setBusy(true);
    opsApi
      .calls(callsQuery({ days, flow, kind, low, why }, more))
      .then((r) => {
        setRows((prev) => [...prev, ...r.items]);
        setMore(r.next_before);
      })
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(false));
  }
  const s = d?.summary;
  const sel = "rounded border border-line px-2 py-1";
  return (
    <div data-ops="calls-view">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Trong{" "}
          <select value={String(days)} onChange={(e) => f.set({ days: e.target.value === "7" ? null : e.target.value })} className={sel} data-ops="calls-days">
            {[1, 7, 30].map((n) => (
              <option key={n} value={n}>{n} ngày</option>
            ))}
          </select>
        </label>
        <label>
          Luồng{" "}
          <select value={flow} onChange={(e) => f.set({ flow: e.target.value })} className={sel}>
            <option value="">tất cả</option>
            {["owner_chat", "care", "group"].map((k) => (
              <option key={k} value={k}>{FLOW_LABEL[k]}</option>
            ))}
          </select>
        </label>
        <label>
          Loại{" "}
          <select value={kind} onChange={(e) => f.set({ kind: e.target.value })} className={sel}>
            <option value="">tất cả</option>
            {["chat", "single", "multi", "status", "answer", "note"].map((k) => (
              <option key={k} value={k}>{CALL_KIND_LABEL[k]}</option>
            ))}
          </select>
        </label>
        <label>
          Lý do trừ{" "}
          <select value={why} onChange={(e) => f.set({ why: e.target.value })} className={sel}>
            <option value="">tất cả</option>
            {Object.entries(WHY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={low} onChange={(e) => f.set({ low: e.target.checked ? "1" : null })} /> chỉ điểm &lt; 50
        </label>
      </div>
      {err && (
        <div className="gc-card mb-4 px-4 py-3 text-[13px] text-red-600" role="alert">
          Không tải được: {err}
        </div>
      )}
      {!d && !err && <div className="gc-card mb-4 px-4 py-3 text-[13px]">Đang tải…</div>}
      {d && s && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4" data-ops="calls-summary">
            <Tile label="Tổng số lượt" value={s.total.toLocaleString("vi-VN")} sub={`đã chấm ${s.scored.toLocaleString("vi-VN")}`} />
            <Tile label="Đạt" value={s.pct_ok === null ? "—" : `${s.pct_ok}%`} sub={`${s.ok} lượt từ 80 điểm`} />
            <Tile label="Đang xem lại" value={s.review} sub="50–79 điểm" />
            <Tile label="Sai" value={s.bad} sub="dưới 50 điểm" />
          </div>
          <div className="gc-card mb-4 px-4 py-3" data-ops="calls-top-why">
            <h3 className="mb-2 text-[13px] font-semibold text-ink">5 lý do trừ điểm nhiều nhất</h3>
            {s.top_why.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có lượt nào bị trừ điểm trong khoảng này.</p>
            ) : (
              <ul className="flex flex-wrap gap-2 text-[13px]">
                {s.top_why.slice(0, 5).map((w) => (
                  <li key={w.why}>
                    <Badge tone="amber" dot={false}>{whyLabel(w.why)} · {w.n}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="gc-card px-4 py-3.5">
            {rows.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có lượt nào với bộ lọc này.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]" data-ops="calls-table">
                  <thead>
                    <tr>
                      {["Giờ", "Số", "Câu hỏi", "Loại", "Luồng", "Đã gọi", "Mong đợi", "File", "Điểm", "Tin sau"].map((h) => (
                        <th key={h} className={th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const miss = missingExpected(r.expect_tools, r.called);
                      return (
                        <tr key={r.turn_id} className="cursor-pointer hover:bg-tile" onClick={() => setOpen(r)} data-turn={r.turn_id}>
                          <td className={`${td} whitespace-nowrap`}>{formatTime(r.at)}</td>
                          <td className={`${td} whitespace-nowrap tabular-nums`}>…{r.account_id.slice(-4)}</td>
                          <td className={`${td} max-w-[280px] truncate`} title={r.ask}>{r.ask || "—"}</td>
                          <td className={td}>{r.kind ? <Badge tone="gray" dot={false}>{CALL_KIND_LABEL[r.kind] ?? r.kind}</Badge> : "—"}</td>
                          <td className={td}>{r.flow ? <Badge tone="blue" dot={false}>{FLOW_LABEL[r.flow] ?? r.flow}</Badge> : "—"}</td>
                          <td className={td}>
                            {r.called.length === 0
                              ? "—"
                              : r.called.map((c, i) => (
                                  <span key={`${c.tool}:${i}`} className={`mr-1 inline-block ${c.ok ? "text-emerald-700" : "text-red-700"}`}>
                                    {c.ok ? "✓" : "✗"} {c.tool}
                                  </span>
                                ))}
                          </td>
                          <td className={`${td} ${miss.length ? "text-amber-700" : ""}`}>{r.expect_tools.length ? r.expect_tools.join(", ") : "—"}</td>
                          <td className={`${td} tabular-nums`}>{r.files || "—"}</td>
                          <td className={td}><ScoreBadge score={r.score} /></td>
                          <td className={td}>{r.followup ? whyLabel(r.followup) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {more !== null && (
              <div className="mt-3">
                <button type="button" disabled={busy} onClick={loadMore} className={modalButton.secondary}>
                  {busy ? "Đang tải…" : "Xem thêm"}
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {open && <CallSheet row={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
