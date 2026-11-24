/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 (mockup PHASE-0.128-multi-subagent-mockup.html §B, chủ duyệt 2026-10-22) — tools of ops/job:
//   the stop explained + the page that fixes it · "Chạy lại từ bước…" sheet (a NEW job keeps the accepted steps) · token by step against the budget ·
//   every model call of a step turn (lazy) · the agent bot of each role (packages/agent-avatar).
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { num, opsApi, OUTCOME_LABEL, type OpsCall, type OpsJob, type StopExplain } from "../ops-api-client";
import { useChotNen } from "../shared/backdrop-close-guard";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { Badge, formatTime } from "../shared/ui-bits";

// [2026-10-23 08:01 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the robot lives in shared/agent-avatar.tsx (one component for every page)
export { AgentAvatar } from "../shared/agent-avatar";

/** the stop of the job / a step: what happened, why, the page that fixes it, and the retry button */
export function StopPanel({ stop, onRetry }: { stop: StopExplain; onRetry?: () => void }) {
  return (
    <div className="mb-4 rounded-lg border-l-4 border-red-500 bg-red-50 px-4 py-3 text-[13px] text-red-900" data-ops="stop" data-code={stop.code}>
      <b>{stop.title}</b> <span className="font-mono text-[11px]">({stop.code})</span>
      {stop.why && <div className="mt-0.5">{stop.why}</div>}
      <div className="mt-2 flex flex-wrap gap-2">
        {stop.retry && onRetry && (
          <button type="button" onClick={onRetry} className="rounded-md bg-brand-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-brand-700" data-ops="retry-open">
            Chạy lại từ bước…
          </button>
        )}
        {stop.links.map((l) => (
          <Link key={l.href} to={l.href} className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-[12px] hover:bg-red-100">
            Mở cấu hình: {l.label} →
          </Link>
        ))}
      </div>
    </div>
  );
}

/** token by step against the job budget */
export function BudgetCard({ j, labelOf }: { j: OpsJob; labelOf: (stepId: string) => string }) {
  const b = j.budget;
  if (!b) return null;
  const pct = (x: number) => (b.limit ? Math.round((x / b.limit) * 100) : null);
  const ids = [...j.plan.steps.map((s) => s.id), "assemble"];
  return (
    <div className="gc-card mb-4 px-4 py-3 text-[13px]" data-ops="budget">
      <h3 className="mb-2 font-semibold">
        Token theo bước · đã dùng {num(b.spent)}
        {b.limit ? ` / ${num(b.limit)} (${pct(b.spent)}%)` : ""}
      </h3>
      <div className="mb-2 h-1.5 overflow-hidden rounded bg-tile">
        <i className={`block h-full ${b.limit && b.spent > b.limit ? "bg-red-500" : "bg-brand-600"}`} style={{ width: `${Math.min(100, pct(b.spent) ?? 0)}%` }} />
      </div>
      <table className="w-full text-[12px]">
        <tbody>
          {ids.map((id) => {
            const st = j.steps.find((s) => s.step_id === id);
            const used = b.by_step[id] ?? 0;
            const p = pct(used);
            return (
              <tr key={id}>
                <td className="py-1 pr-2">{labelOf(id)}</td>
                <td className="py-1 pr-2">{st ? <Badge tone={st.status === "completed_verified" ? "green" : st.status === "failed" ? "red" : "gray"}>{OUTCOME_LABEL[st.status] ?? st.status}</Badge> : "—"}</td>
                <td className="py-1 text-right tabular-nums">{st?.stopped_before_run ? "không chạy" : num(used)}</td>
                <td className={`py-1 pl-2 text-right tabular-nums ${p !== null && p > 100 ? "font-semibold text-red-700" : "text-ink-soft"}`}>{p !== null && used ? `${p}%` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-ink-soft">Mỗi lượt model gửi lại toàn bộ lời trước và kết quả tool trước, nên token vào tăng dồn theo số lượt. Từ S128-B5 mỗi bước có trần riêng và bước làm sản phẩm luôn được giữ phần.</p>
      {(j.retry_of || (j.retries?.length ?? 0) > 0) && (
        <p className="mt-2 text-[12px]">
          {j.retry_of && (
            <>
              Chạy lại của{" "}
              <Link className="text-brand-600 hover:underline" to={`/ops/job/${j.retry_of}`}>
                {j.retry_of}
              </Link>
              .{" "}
            </>
          )}
          {(j.retries ?? []).map((r) => (
            <span key={r.job_id} className="mr-2">
              ↻{" "}
              <Link className="text-brand-600 hover:underline" to={`/ops/job/${r.job_id}`}>
                {r.job_id}
              </Link>{" "}
              ({OUTCOME_LABEL[r.status] ?? r.status}, {formatTime(r.created_at)})
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** every model call of one step turn (loaded when opened) */
export function CallsTable({ jobId, turn }: { jobId: string; turn: number }) {
  const [open, setOpen] = useState(false);
  const [calls, setCalls] = useState<OpsCall[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open || calls) return;
    opsApi.jobCalls(jobId, turn).then((r) => setCalls(r.calls)).catch((e: Error) => setErr(e.message));
  }, [open, calls, jobId, turn]);
  return (
    <div className="mt-1" data-ops="calls">
      <button type="button" className="text-[12px] text-brand-600 hover:underline" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Từng lượt model của lần này
      </button>
      {open && err && <p className="text-[12px] text-red-700">Không tải được: {err}</p>}
      {open && !calls && !err && <p className="text-[12px] text-ink-soft">Đang tải…</p>}
      {open && calls && (
        <table className="mt-1 w-full text-[11px]">
          <thead>
            <tr className="text-ink-soft">
              <th className="text-left">#</th>
              <th className="text-left">Tool gọi</th>
              <th className="text-right">Vào</th>
              <th className="text-right">Ra</th>
              <th className="text-right">KQ tool (ký tự)</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => (
              <tr key={`${c.attempt}:${c.n}`}>
                <td>{c.n}</td>
                <td>{c.tools.join(", ") || "—"}</td>
                <td className="text-right tabular-nums">{num(c.tokens_in)}</td>
                <td className="text-right tabular-nums">{num(c.tokens_out)}</td>
                <td className={`text-right tabular-nums ${c.result_chars > 20_000 ? "font-semibold text-red-700" : ""}`}>{num(c.result_chars)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** "Chạy lại từ bước…": choose the step, the budget for this run, whether to tell the owner ⇒ a NEW job (the accepted steps before it are kept) */
export function RetrySheet({ j, onClose }: { j: OpsJob; onClose: () => void }) {
  const firstBad = j.plan.steps.find((p) => j.steps.find((s) => s.step_id === p.id)?.status !== "completed_verified")?.id ?? j.plan.steps[0]?.id ?? "";
  const [from, setFrom] = useState(firstBad);
  const base = j.budget?.limit ?? 300_000;
  const [budget, setBudget] = useState(String(Math.min(5_000_000, base + 200_000)));
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const dirty = useRef(false);
  const navigate = useNavigate();
  const [askDiscard, setAskDiscard] = useState(false);
  // dirty ⇒ the first close asks inside the sheet (no browser dialog); busy ⇒ locked
  const close = () => {
    if (busy) return;
    if (dirty.current && !askDiscard) return setAskDiscard(true);
    onClose();
  };
  const nen = useChotNen(close);
  const n = Number(budget.replace(/\D/g, ""));
  const bad = !Number.isFinite(n) || n < 50_000 || n > 5_000_000;
  const kept = j.plan.steps.filter((p) => p.id !== from && j.steps.find((s) => s.step_id === p.id)?.status === "completed_verified");
  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await opsApi.retryJob(j.job_id, { from_step: from, budget: n, notify });
      navigate(`/ops/job/${r.job_id}`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/30 p-0 sm:items-center sm:p-4" {...nen} role="dialog" aria-modal="true" data-ops="retry-sheet">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl" onPointerDown={(e) => e.stopPropagation()}>
        <div className="border-b border-line px-4 py-3">
          <b className="text-[14px]">Chạy lại việc: {j.plan.goal.slice(0, 70)}</b>
          <div className="text-[12px] text-ink-soft">Tạo một việc MỚI cùng kế hoạch. Bước đã đạt trước bước chọn được giữ nguyên, không chạy lại, không tốn token.</div>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[13px]">
          <label className="block">
            <span className="mb-1 block font-semibold">Chạy lại từ bước</span>
            <select value={from} onChange={(e) => { dirty.current = true; setFrom(e.target.value); }} className="w-full rounded border border-line px-2 py-1.5">
              {j.plan.steps.map((p, i) => (
                <option key={p.id} value={p.id}>
                  {i + 1}. {p.do.slice(0, 80)} — {OUTCOME_LABEL[j.steps.find((s) => s.step_id === p.id)?.status ?? ""] ?? "chưa chạy"}
                </option>
              ))}
            </select>
            <span className="text-[11px] text-ink-soft">Bước dùng kết quả của bước này cũng chạy lại. Giữ nguyên: {kept.length ? kept.map((k) => k.id).join(", ") : "không bước nào"}.</span>
          </label>
          <label className="block">
            <span className="mb-1 block font-semibold">Ngân sách token cho lần này</span>
            <input value={budget} inputMode="numeric" onChange={(e) => { dirty.current = true; setBudget(e.target.value); }} className="w-full rounded border border-line px-2 py-1.5 tabular-nums" />
            <span className={`text-[11px] ${bad ? "text-red-700" : "text-ink-soft"}`}>Từ 50.000 đến 5.000.000. Mặc định hiện tại của số: {num(j.budget?.limit ?? null)}.</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={notify} onChange={(e) => { dirty.current = true; setNotify(e.target.checked); }} />
            Báo khách trong chat và gửi link Bản đồ việc mới
          </label>
          {err && <div className="rounded bg-red-50 px-3 py-2 text-[12px] text-red-800">{err}</div>}
          {askDiscard && <div className="rounded bg-amber-50 px-3 py-2 text-[12px] text-amber-900">Bỏ các lựa chọn vừa sửa? Bấm "Thôi" lần nữa để đóng.</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={close} disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-[13px]">
            Thôi
          </button>
          <button type="button" onClick={submit} disabled={busy || bad || !from} className="rounded-md bg-brand-600 px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" data-ops="retry-submit">
            {busy ? "Đang tạo…" : "Chạy lại"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * [2026-10-23 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 (mockup §B tools table) — the job's tool bar: Huỷ việc (running only, asks first, the owner gets
 * one sentence) · Xem lượt chat gốc (trace page of the turn that gave the job) · Sao chép lệnh trace (scripts/trace-cell.sh, no secret in it).
 */
export function JobToolbar({ j, onChanged }: { j: OpsJob; onChanged: () => void }) {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const running = !["completed_verified", "completed_partial", "failed", "cancelled"].includes(j.status);
  const cmd = `bash scripts/trace-cell.sh ${j.job_id} 120`;
  const cancel = async () => {
    if (!(await confirm({ title: "Huỷ việc này?", message: "Việc dừng sau bước đang chạy, khách nhận một câu báo đã huỷ. Không hoàn tác được.", confirmLabel: "Huỷ việc" }))) return;
    setBusy(true);
    setMsg(null);
    try {
      await opsApi.cancelJob(j.job_id);
      setMsg({ ok: true, text: "Đã huỷ việc và báo khách." });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setMsg({ ok: true, text: "Đã chép lệnh trace." });
    } catch {
      setMsg({ ok: false, text: `Không chép được: ${cmd}` });
    }
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]" data-ops="job-toolbar">
      {running && (
        <button type="button" disabled={busy} onClick={cancel} className="rounded-md border border-red-300 px-3 py-1.5 text-red-700 hover:bg-red-50 disabled:opacity-50" data-ops="job-cancel">
          {busy ? "Đang huỷ…" : "Huỷ việc"}
        </button>
      )}
      {j.origin_turn_id ? (
        <Link to={`/trace?turnId=${j.origin_turn_id}`} className="rounded-md border border-line px-3 py-1.5 hover:bg-tile" data-ops="job-origin">
          Xem lượt chat gốc #{j.origin_turn_id} →
        </Link>
      ) : (
        <span className="text-ink-soft">Không tìm được lượt chat gốc</span>
      )}
      <button type="button" onClick={copy} className="rounded-md border border-line px-3 py-1.5 hover:bg-tile" title={cmd} data-ops="job-trace-cmd">
        Sao chép lệnh trace
      </button>
      {msg && <span className={msg.ok ? "text-emerald-700" : "text-red-700"}>{msg.text}</span>}
      {confirmDialog}
    </div>
  );
}
