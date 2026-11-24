/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U3 (mockup ③, chủ duyệt 2026-10-21) — chi tiết MỘT việc nền, tường minh 3 pha:
//   ① Nhận & lập kế hoạch (lời giao đã che, mục tiêu, kế hoạch, rubric, "em tạm hiểu") · ② Thực thi (mỗi bước, mỗi attempt: vai, model, mức C, thẻ có mặt,
//   cổng mã, soát, tool, token, ms — từ link-trace@1) · ③ Tổng hợp (bước ghép + kết cục). Attempt có turn ⇒ mở trace lượt sẵn có (/trace?turnId=).
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { num, opsApi, OUTCOME_LABEL, type OpsJob, type OpsJobStep } from "../ops-api-client";
import { PageHeader } from "../layout/page-header";
import { IconCpu } from "../shared/dashboard-icons";
import { Badge, formatTime } from "../shared/ui-bits";
import { dagLevels, ladderOf, LAYER_NAME, layerTone, type GateLayer } from "./ops-dag";
import { AgentAvatar, BudgetCard, CallsTable, JobToolbar, RetrySheet, StopPanel } from "./ops-job-tools"; // [2026-10-23 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5
import { agentName } from "../shared/agent-avatar"; // PHASE-0.130 W4 road badge

/** [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U2 (mockup ④) — the five Gate Engine layers of one attempt, code + field on hover */
function Ladder({ layers }: { layers: readonly GateLayer[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1" data-ops-ladder>
      {layers.map((l) => (
        <span key={l.g} title={`${l.g} ${LAYER_NAME[l.g]}${l.code ? ` — ${l.code}` : ""}${l.field ? ` (${l.field})` : ""}`}>
          <Badge tone={layerTone(l.r)} dot={false}>
            {l.g} {l.r}
          </Badge>
        </span>
      ))}
    </span>
  );
}

const toneOf = (s: string) => (s === "completed_verified" || s === "pass" ? "green" : s === "completed_partial" || s === "fix" || s === "waiting_approval" ? "amber" : s === "failed" || s === "fail" ? "red" : "gray") as "green" | "amber" | "red" | "gray";

// [2026-10-24 12:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (R-DISPATCH D-8) — the road of the step: ⚡ one tool call · ⛓ workflow · the worker robot (R-AGENT-ICON: never an emoji for an agent) + why it
// went to a worker; "⚡ → vai" when a direct step failed twice and ran as an agent step (D-9: > 2 attempts). Absent on plans made before dispatch ⇒ nothing shown.
const WHY_VI: Record<string, string> = { q1_input: "thiếu tham số, phải tìm / sinh ra", q2_tool: "không có đúng một công cụ", q3_allowed: "không gọi thẳng được", q4_checkable: "mã không kiểm được", planner_over_agent: "", dispatch_off: "DISPATCH tắt", input_unresolved: "tham số không lấy được từ bước trước", tool_failed: "gọi thẳng công cụ bị lỗi" };
function RoadBadge({ road, attempts, role }: { road: { mode?: string; tool?: string | null; why?: string | null } | undefined; attempts: number; role: string }) {
  if (!road?.mode) return null;
  const escalated = road.mode === "direct" && attempts > 2;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-[1px] text-[11px]" data-ops-road={road.mode}>
      {road.mode === "direct" && !escalated && <>⚡ gọi thẳng{road.tool ? <code className="text-ink-soft">{road.tool}</code> : null}</>}
      {road.mode === "workflow" && <>⛓ workflow</>}
      {(road.mode === "agent" || escalated) && (
        <>
          {escalated && <span>⚡ →</span>}
          <AgentAvatar role={role} size={16} />
          <span>{agentName(role)}</span>
          {escalated ? <span className="text-ink-soft">sau 2 lần gọi thẳng lỗi</span> : road.why && WHY_VI[road.why] ? <span className="text-ink-soft">· {WHY_VI[road.why]}</span> : null}
        </>
      )}
    </span>
  );
}

function StepCard({ s, label, jobId, role, road }: { s: OpsJobStep; label: string; jobId: string; role: string; road?: { mode?: string; tool?: string | null; why?: string | null } }) {
  return (
    <div className="gc-card px-4 py-3" data-ops-step={s.step_id}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <AgentAvatar role={role} size={28} />
        <b className="text-[13px]">{label}</b>
        <Badge tone={toneOf(s.status)}>{OUTCOME_LABEL[s.status] ?? s.status}</Badge>
        {s.error_code && <span className="text-[12px] text-red-700">{s.error_code}</span>}
        <RoadBadge road={road} attempts={s.attempts} role={role} />
      </div>
      {s.summary && <p className="mb-2 text-[12px] text-ink-soft">{s.summary}</p>}
      {s.artifact && (
        <p className="mb-2 text-[12px]">
          {s.artifact.kind}: <b>{s.artifact.title}</b>
          {s.artifact.version ? ` (v${s.artifact.version})` : ""}
        </p>
      )}
      {/* [2026-10-23 12:00 AM Johnny Chu - Chu Hoàng Anh] S128-U5 — a step stopped before it ran says why (was "trước migration 058", wrong for budget / deadline) */}
      {s.trace.length === 0 && (s.stopped_before_run && s.stop ? <p className="text-[12px] text-red-700">Dừng trước khi chạy: {s.stop.title}. {s.stop.why}</p> : <p className="text-[12px] text-ink-soft">Chưa chạy lần nào.</p>)}
      {s.trace.map((a) => (
        <div key={a.attempt} className="mb-2 rounded border border-line/70 px-3 py-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <b>Lần {a.attempt}</b>
            <span className="text-ink-soft">
              {formatTime(a.started_at)} → {formatTime(a.finished_at)}
            </span>
            {a.turn_id && (
              <Link className="text-brand-600 hover:underline" to={`/trace?turnId=${a.turn_id}`}>
                trace lượt #{a.turn_id}
              </Link>
            )}
          </div>
          {a.trace ? (
            <div className="mt-1 grid gap-0.5">
              <span>
                vai <b>{a.trace.role}</b> · model {a.trace.model || "—"} · ngữ cảnh <b>C{a.trace.level}</b> (tối thiểu C{a.trace.min_level}) · {num(a.trace.usage.in)} / {num(a.trace.usage.out)} token · {Math.round(a.trace.ms / 100) / 10}s
              </span>
              <span className="text-ink-soft">thẻ: {a.trace.tags.join(" · ") || "—"} ({num(a.trace.input_chars)} ký tự)</span>
              <span>
                cổng mã: <Badge tone={toneOf(a.trace.gate.result)}>{a.trace.gate.result}</Badge> {a.trace.gate.codes.join(", ")} {a.trace.gate.fix_sent ? "· đã gửi câu sửa" : ""}
              </span>
              {a.trace.gate.layers?.length === 5 && (
                <span>
                  Gate Engine{a.trace.gate.verdict ? ` ⇒ ${a.trace.gate.verdict}` : ""}: <Ladder layers={a.trace.gate.layers} />
                </span>
              )}
              {a.trace.bridge && (
                <span className="text-ink-soft">
                  Bridge: giao {a.trace.bridge.mapped.join(", ") || "—"} · mở bước {a.trace.bridge.ready.join(", ") || "—"} · {a.trace.bridge.data ?? "không data"}
                </span>
              )}
              {a.trace.review && (
                <span>
                  soát vòng {a.trace.review.round}: <Badge tone={toneOf(a.trace.review.verdict)}>{a.trace.review.verdict}</Badge> {a.trace.review.failed.length ? `trượt ${a.trace.review.failed.join(", ")}` : ""} · {num(a.trace.review.usage.in + a.trace.review.usage.out)} token
                </span>
              )}
              {a.trace.tools.length > 0 && <span className="text-ink-soft">tool: {a.trace.tools.map((t) => `${t.name}${t.ok ? "" : " ✗"}`).join(" · ")}</span>}
              {a.trace.wave && <span className="text-ink-soft">song song: đợt {a.trace.wave.id}, rộng {a.trace.wave.width}</span>}
              {a.turn_id && <CallsTable jobId={jobId} turn={a.turn_id} />}
            </div>
          ) : (
            <p className="text-ink-soft">không có trace</p>
          )}
        </div>
      ))}
      {s.gate && (
        <div className="mt-1 rounded bg-amber-50 px-3 py-2 text-[12px]">
          ⏸ hỏi chủ: {s.gate.question} — {s.gate.options.map((o) => `${o.n}. ${o.label}`).join(" · ")}
          {s.gate.resolved ? ` → ${s.gate.resolved.n ?? "?"} (${s.gate.resolved.by}, ${formatTime(s.gate.resolved.at)})` : " (chưa trả lời)"}
        </div>
      )}
    </div>
  );
}

export function OpsJobPage() {
  const { id = "" } = useParams();
  const [j, setJ] = useState<OpsJob | null>(null);
  const [err, setErr] = useState("");
  const [retry, setRetry] = useState(false);
  const [reload, setReload] = useState(0); // [2026-10-23 10:40 PM Johnny Chu - Chu Hoàng Anh] S128-U5: reload after a cancel
  useEffect(() => {
    setJ(null);
    opsApi.job(id).then(setJ).catch((e: Error) => setErr(e.message));
  }, [id, reload]);
  if (err) return <div className="gc-card px-4 py-3">Không tải được việc: {err}</div>;
  if (!j) return <div className="gc-card px-4 py-3">Đang tải…</div>;
  const own = j.steps.filter((s) => s.step_id !== "assemble");
  const asm = j.steps.find((s) => s.step_id === "assemble");
  const labelOf = (sid: string, n: number) => `Bước ${n} · ${j.plan.steps.find((p) => p.id === sid)?.do ?? sid}`;
  const roleOf = (sid: string) => (sid === "assemble" ? "assemble" : (j.steps.find((s) => s.step_id === sid)?.trace.find((a) => a.trace)?.trace?.role ?? "other"));
  const finished = ["completed_partial", "failed", "cancelled"].includes(j.status);
  return (
    <div data-ops-job={j.job_id}>
      <PageHeader icon={IconCpu} title={j.plan.goal || j.job_id} subtitle={`${j.job_id} · tenant ${j.tenant_id} · số …${j.account_id.slice(-4)} · ${formatTime(j.created_at)}${j.finished_at ? ` → ${formatTime(j.finished_at)}` : ""}`} aside={<Badge tone={toneOf(j.status)}>{OUTCOME_LABEL[j.status] ?? j.status}</Badge>} />
      <p className="mb-3 text-[12px]">
        <Link to="/ops?view=jobs" className="text-brand-600 hover:underline">
          ← Việc hôm nay
        </Link>
      </p>
      <JobToolbar j={j} onChanged={() => setReload((n) => n + 1)} />
      {j.stop && <StopPanel stop={j.stop} onRetry={finished ? () => setRetry(true) : undefined} />}
      {!j.stop && finished && (
        <p className="mb-3">
          <button type="button" onClick={() => setRetry(true)} className="rounded-md border border-line px-3 py-1.5 text-[12px] hover:bg-tile">
            Chạy lại từ bước…
          </button>
        </p>
      )}
      {retry && <RetrySheet j={j} onClose={() => setRetry(false)} />}
      <BudgetCard j={j} labelOf={(sid) => (sid === "assemble" ? "Ghép & giao" : labelOf(sid, j.plan.steps.findIndex((p) => p.id === sid) + 1).slice(0, 70))} />
      <div className="gc-card mb-4 px-4 py-3 text-[13px]">
        <h3 className="mb-2 font-semibold">① Nhận & lập kế hoạch</h3>
        <p>
          Lời giao (đã che): <i>{j.intake.text || "—"}</i> · người giao {j.intake.requester || "—"}
          {j.intake.skill ? ` · skill ${j.intake.skill.name}@v${j.intake.skill.version}` : ""}
        </p>
        <p className="text-ink-soft">job-request@1: {j.request ? "có" : "chưa có (W2)"}</p>
        <ol className="mt-2 list-decimal pl-5">
          {j.plan.steps.map((s) => (
            <li key={s.id}>
              {s.do} {s.depends_on.length ? <span className="text-ink-soft">(sau {s.depends_on.join(", ")})</span> : null}
              {s.rubric.length > 0 && <div className="text-[12px] text-ink-soft">rubric: {s.rubric.map((r) => `[${r.id}] ${r.ask}`).join(" · ")}</div>}
            </li>
          ))}
        </ol>
        {j.plan.asks.length > 0 && <p className="mt-2 text-[12px]">Em tạm hiểu: {j.plan.asks.map((a) => `${a.q} → ${a.answer ?? a.suggest}`).join(" · ")}</p>}
      </div>
      {/* [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U2 (mockup ③) — the DAG: one row per dependency level, each step with its status and gate ladder */}
      <div className="gc-card mb-4 px-4 py-3 text-[13px]" data-ops="dag">
        <h3 className="mb-2 font-semibold">Đồ thị việc (DAG) — bước chỉ chạy khi mọi bước nó chờ đã đạt</h3>
        {dagLevels(j.plan.steps.map((s) => ({ id: s.id, depends_on: s.depends_on }))).map((row, i) => (
          <div key={i}>
            {i > 0 && <div className="py-1 text-center text-ink-soft" aria-hidden="true">↓</div>}
            <div className={`grid gap-2 ${row.length > 1 ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}>
              {row.map((id) => {
                const s = own.find((x) => x.step_id === id);
                const p = j.plan.steps.find((x) => x.id === id);
                const lad = s ? ladderOf(s.trace.map((a) => ({ attempt: a.attempt, trace: a.trace }))) : null;
                return (
                  <div key={id} className="rounded border border-line px-3 py-2" data-ops-dag-node={id}>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the DAG node shows its agent */}
                      <AgentAvatar role={roleOf(id)} size={24} />
                      <b className="font-mono text-[12px]">{id}</b>
                      {s && <Badge tone={toneOf(s.status)}>{OUTCOME_LABEL[s.status] ?? s.status}</Badge>}
                    </div>
                    <div className="text-[12px] text-ink-soft">{p?.do ?? ""}</div>
                    {p && p.depends_on.length > 0 && <div className="text-[11px] text-ink-soft">chờ: {p.depends_on.join(", ")}</div>}
                    <div className="mt-1 text-[11px]">{lad ? <Ladder layers={lad} /> : <span className="text-ink-soft">chưa có báo cáo cổng (bước chưa chạy, chạy song song, hoặc trước W1)</span>}</div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <h3 className="mb-2 text-[13px] font-semibold">② Thực thi — Orchestrator (mã) ⇒ Workers</h3>
      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        {own.map((s, k) => (
          <StepCard key={s.step_id} s={s} label={labelOf(s.step_id, k + 1)} jobId={j.job_id} role={roleOf(s.step_id)} road={j.plan.steps.find((x) => x.id === s.step_id)} />
        ))}
      </div>
      <h3 className="mb-2 text-[13px] font-semibold">③ Tổng hợp & quyết định</h3>
      {asm ? <StepCard s={asm} label={`Ghép & giao · ${j.plan.assemble}`} jobId={j.job_id} role="assemble" /> : <p className="text-[13px] text-ink-soft">Chưa tới bước ghép.</p>}
      {j.final_output && (
        <div className="gc-card mt-3 px-4 py-3 text-[12px]" data-ops="final-output">
          <h3 className="mb-1 text-[13px] font-semibold">
            Kết quả cuối (final-output@1) · <span className="font-mono">{j.final_output.schema_id}</span>
            {j.final_output.at ? ` · ${formatTime(j.final_output.at)}` : ""}
          </h3>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-tile p-2 font-mono text-[11px]">{j.final_output.xml}</pre>
        </div>
      )}
      {j.failure_code && <p className="mt-2 text-[12px] text-red-700">Lý do kết thúc: {j.failure_code}</p>}
    </div>
  );
}
