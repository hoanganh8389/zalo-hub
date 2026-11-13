/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U1/U2 (mockup ① ②, chủ duyệt 2026-10-21) — trang "Điều phối" của dashboard cell:
//   ① Scoreboard trưởng thành: 5 năng lực M0–M4 (mức công bố = thấp nhất, Q127-5) + khối ngày · ② Việc hôm nay: việc nền theo tenant / số + lượt gom theo số.
// Chỉ admin cell xem (Q127-1). Mỗi số có "xem" ⇒ trang chi tiết việc (/ops/job/:id). Light-only, token brand-*. Không tiền.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CAP_LABEL, num, opsApi, OUTCOME_LABEL, pct, type OpsFeedback, type OpsJobs, type OpsMetrics, type OpsRequests, type OpsScoreboard } from "../ops-api-client";
import { PageHeader } from "../layout/page-header";
import { ConfigView } from "./ops-config-view";
import { RegistryPanel } from "./ops-registry-view";
import { WorkerPanel } from "./ops-worker-view";
import { CallsView } from "./ops-calls-view"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — view=calls
import { GuruFeedbackView } from "./ops-guru-feedback-view"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — view=praise "⑩ Khen & chê"
import { CasesView } from "./ops-cases-view"; // [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 — view=cases "⑨ Ca nghiệp vụ"
import { useUrlFilters } from "../shared/client-tree";
import { IconCpu } from "../shared/dashboard-icons";
import { Badge, formatTime } from "../shared/ui-bits";
import { AgentAvatar } from "../shared/agent-avatar"; // [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON

type View = "scoreboard" | "jobs" | "config" | "feedback" | "cases" | "praise" | "registry" | "workers" | "calls"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — "praise" // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 // [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 — "cases"
const VIEWS: { key: View; label: string }[] = [
  { key: "scoreboard", label: "① Scoreboard trưởng thành" },
  { key: "jobs", label: "② Việc hôm nay" },
  { key: "config", label: "④ Cấu hình Augmented LLM" }, // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] S127-U4
  { key: "feedback", label: "⑤ Phản hồi & học" },
  { key: "cases", label: "⑨ Ca nghiệp vụ" }, // [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 — placed next to ⑤ // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — ⑥ is already "Registry" ⇒ next free number ⑨ (docs 55/56/LANE-CU updated)
  { key: "praise", label: "⑩ Khen & chê" }, // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 (doc 30 BM-9) — cạnh "⑤ Phản hồi & học" và "⑨ Ca nghiệp vụ"
  { key: "calls", label: "⑧ Lượt & công cụ" }, // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5
  { key: "registry", label: "⑥ Registry" },
  { key: "workers", label: "⑦ Worker" }, // [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U1 // [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] S127-U5
];
const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top tabular-nums";
const today = (): string => new Date().toISOString().slice(0, 10);

function Card({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="gc-card mb-4 px-4 py-3.5">
      {title && <h3 className="mb-2 text-[13px] font-semibold text-ink">{title}</h3>}
      {children}
    </div>
  );
}

// [2026-10-22 10:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4 — filter by the tenant's DOMAIN (value stays the tenant key_id in the URL, so every endpoint keeps working)
function DomainSelect({ value, onChange }: { value: string; onChange: (tenant: string) => void }) {
  const [list, setList] = useState<{ tenant_id: number; domain: string }[]>([]);
  useEffect(() => {
    opsApi.clients().then((r) => setList(r.clients)).catch(() => setList([]));
  }, []);
  return (
    <label>
      Domain{" "}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded border border-line px-2 py-1" data-ops="domain-select">
        <option value="">tất cả</option>
        {list.map((c) => (
          <option key={c.tenant_id} value={String(c.tenant_id)}>
            {c.domain ? `${c.domain} · k-${c.tenant_id}` : `k-${c.tenant_id}`}
          </option>
        ))}
      </select>
    </label>
  );
}

const KIND_LABEL: Record<string, string> = { chat: "Trò chuyện", single: "Một lệnh", multi: "Nhiều bước", status: "Hỏi tiến độ", answer: "Trả lời cổng", note: "Ghi chú khi đang chạy", none: "Chưa phân loại" };

// [2026-10-22 10:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4 — the requests the cell RECEIVED that day (job-request@1 per turn), not only the background jobs
function RequestsCard({ date, tenant }: { date: string; tenant: string }) {
  const [kind, setKind] = useState("");
  const [page, setPage] = useState(0);
  const [d, setD] = useState<OpsRequests | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { setPage(0); }, [date, tenant, kind]);
  useEffect(() => {
    let stale = false;
    setErr("");
    opsApi
      .requests({ date, tenant: tenant || undefined, kind: kind || undefined, page })
      .then((r) => { if (!stale) setD(r); })
      .catch((e: Error) => { if (!stale) setErr(e.message); });
    return () => { stale = true; };
  }, [date, tenant, kind, page]);
  return (
    <Card title={`Yêu cầu nhận về${d ? ` (${d.total})` : ""}`}>
      <div className="mb-2 flex flex-wrap gap-2 text-[12px]">
        <button type="button" onClick={() => setKind("")} className={`rounded border px-2 py-0.5 ${kind === "" ? "border-brand-600 text-brand-600" : "border-line"}`}>tất cả</button>
        {Object.entries(d?.by_kind ?? {}).map(([k, v]) => (
          <button key={k} type="button" onClick={() => setKind(k)} className={`rounded border px-2 py-0.5 ${kind === k ? "border-brand-600 text-brand-600" : "border-line"}`}>
            {KIND_LABEL[k] ?? k} {v}
          </button>
        ))}
      </div>
      {err && <p className="text-[13px] text-red-600">Không tải được: {err}</p>}
      {d && d.requests.length === 0 && <p className="text-[13px] text-ink-soft">Chưa nhận yêu cầu nào trong ngày với bộ lọc này.</p>}
      {d && d.requests.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]" data-ops="requests-table">
            <thead>
              <tr>
                {["Giờ", "Domain · số", "Loại", "Đường đã chọn", "Vai", "Skill", "Độ dài", "Trả lời", "Token"].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.requests.map((r) => (
                <tr key={r.turn_id}>
                  <td className={td}>{formatTime(r.at)}</td>
                  <td className={td}>{r.domain || `k-${r.tenant_id}`} · …{r.account_id.slice(-4)}</td>
                  <td className={td}>{r.kind ? KIND_LABEL[r.kind] ?? r.kind : "—"}</td>
                  <td className={td}>{r.decision ?? "—"}</td>
                  <td className={td}>{r.role ?? "—"}</td>
                  <td className={td}>{r.skill ?? (r.skill_reason ? `— (${r.skill_reason})` : "—")}</td>
                  <td className={td}>{r.text_chars ?? "—"}</td>
                  <td className={td}>{r.reply_kind ?? "—"}</td>
                  <td className={td}>{num(r.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex gap-2 text-[12px]">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded border border-line px-2 py-0.5 disabled:opacity-40">‹ trước</button>
            <button type="button" disabled={(page + 1) * 50 >= d.total} onClick={() => setPage(page + 1)} className="rounded border border-line px-2 py-0.5 disabled:opacity-40">sau ›</button>
          </div>
        </div>
      )}
    </Card>
  );
}

function LevelRing({ m, low }: { m: number; low: boolean }) {
  const ring = m >= 4 ? "border-brand-600" : m === 3 ? "border-emerald-500" : m === 2 ? "border-amber-500" : "border-red-500";
  return <span className={`inline-flex h-10 w-10 items-center justify-center rounded-full border-[3px] text-[13px] font-bold ${ring} ${low ? "ring-2 ring-brand-500 ring-offset-2" : ""}`}>M{m}</span>;
}

const CAP_HINT: Record<string, (x: OpsMetrics) => string> = {
  autonomy: (x) => `xong không cần cứu ${pct(x.jobs_no_rescue_rate)} · p95 ${num(x.duration_p95_min)}′`,
  planning: (x) => `replan ${x.replans} · bước/việc ${num(x.steps_avg)}`,
  tools: (x) => `biên nhận MCP ${pct(x.mcp_steps_receipt_rate)}`,
  memory: (x) => `ngữ cảnh C tb ${num(x.context_c_avg)} · thấp nhất ${num(x.context_c_min)}`,
  feedback: (x) => `cổng đạt lần đầu ${pct(x.gate_first_pass_rate)} · soát chưa chắc ${pct(x.review_unsure_rate)}`,
};

function ScoreboardView() {
  const [sb, setSb] = useState<OpsScoreboard | null>(null);
  const [day, setDay] = useState<OpsMetrics | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    opsApi.scoreboard().then(setSb).catch((e: Error) => setErr(e.message));
    opsApi.day(today()).then((d) => setDay(d.metrics)).catch(() => undefined);
  }, []);
  if (err) return <Card>Không tải được scoreboard: {err}</Card>;
  if (!sb) return <Card>Đang tải…</Card>;
  const rows: [string, string, string, string][] = day
    ? [
        ["prompts (lượt có trả lời)", num(day.prompts), num(sb.metrics.prompts), "—"],
        ["việc nền mở → kết cục", `${day.jobs_opened} → ${Object.entries(day.jobs_outcome).map(([k, v]) => `${OUTCOME_LABEL[k] ?? k} ${v}`).join(" · ") || "—"}`, num(sb.metrics.jobs_opened), "đã kiểm ≥ 80%"],
        ["xong không cần chủ cứu", pct(day.jobs_no_rescue_rate), pct(sb.metrics.jobs_no_rescue_rate), "≥ 70%"],
        ["cổng mã đạt lần đầu", pct(day.gate_first_pass_rate), pct(sb.metrics.gate_first_pass_rate), "≥ 70%"],
        ["ngữ cảnh C trung bình · thấp nhất", `${num(day.context_c_avg)} · ${num(day.context_c_min)}`, `${num(sb.metrics.context_c_avg)} · ${num(sb.metrics.context_c_min)}`, "tb ≥ 3.2, min ≥ 3"],
        ["vòng soát / việc · chưa chắc", `${num(day.review_rounds_avg)} · ${pct(day.review_unsure_rate)}`, `${num(sb.metrics.review_rounds_avg)} · ${pct(sb.metrics.review_unsure_rate)}`, "≤ 2 · < 5%"],
        ["hỏi chủ · hết giờ áp mặc định", `${pct(day.owner_asked_rate)} · ${pct(day.owner_timeout_default_rate)}`, `${pct(sb.metrics.owner_asked_rate)} · ${pct(sb.metrics.owner_timeout_default_rate)}`, "≤ 30% · ≤ 10%"],
        ["token / việc p50 · p95", `${num(day.tokens_per_job_p50)} · ${num(day.tokens_per_job_p95)}`, `${num(sb.metrics.tokens_per_job_p50)} · ${num(sb.metrics.tokens_per_job_p95)}`, "p50 ≤ 60k"],
        ["phần token điều phối", pct(day.orchestration_token_share), pct(sb.metrics.orchestration_token_share), "≤ 25%"],
        ["thời lượng p50 · p95 (phút, trừ chờ chủ)", `${num(day.duration_p50_min)} · ${num(day.duration_p95_min)}`, `${num(sb.metrics.duration_p50_min)} · ${num(sb.metrics.duration_p95_min)}`, "p95 ≤ 5"],
        ["song song: đợt · rộng nhất", `${day.parallel_waves} · ${day.parallel_max_width}`, `${sb.metrics.parallel_waves} · ${sb.metrics.parallel_max_width}`, "—"],
        ["phản hồi (W3)", day.measured.feedback ? num(day.feedback_count) : "chưa đo", "—", "score ≥ +0.6"],
      ]
    : [];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-[13px] text-ink-soft">Mức công bố (= thấp nhất trong 5 năng lực):</span>
        <LevelRing m={sb.published_level} low={false} />
        <span className="text-[12px] text-ink-soft">
          cửa sổ {sb.window.from} → {sb.window.to} · {sb.window.days_measured} ngày có dấu vết
        </span>
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-ops="capabilities">
        {sb.capabilities.map((c) => (
          <div key={c} className={`gc-card flex items-center gap-3 px-4 py-3 ${sb.levels[c] === sb.published_level ? "border-brand-500" : ""}`}>
            <LevelRing m={sb.levels[c]} low={sb.levels[c] === sb.published_level} />
            <div>
              <div className="text-[13px] font-semibold">{CAP_LABEL[c]}</div>
              <div className="text-[12px] text-ink-soft">{CAP_HINT[c]!(sb.metrics)}</div>
            </div>
          </div>
        ))}
      </div>
      <Card title={`Khối ngày · ${today()} (so 7 ngày)`}>
        {!day ? (
          "Đang tải…"
        ) : (
          <table className="w-full text-[13px]" data-ops="day-table">
            <thead>
              <tr>
                <th className={th}>Chỉ số</th>
                <th className={th}>Hôm nay</th>
                <th className={th}>7 ngày</th>
                <th className={th}>Mục tiêu</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([a, b, c, d]) => (
                <tr key={a}>
                  <td className={td}>{a}</td>
                  <td className={`${td} font-semibold`}>{b}</td>
                  <td className={td}>{c}</td>
                  <td className={`${td} text-ink-soft`}>{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {day && !day.measured.traces && <p className="mt-2 text-[12px] text-ink-soft">Hôm nay chưa có việc nền nào có dấu vết mắt xích (link-trace@1) — số "—" là chưa đo, không phải 0.</p>}
      </Card>
      <Card title="Khối tĩnh (mã của cell)">
        <div className="flex flex-wrap gap-2">
          {Object.entries(sb.static).map(([k, v]) => (
            <Badge key={k} tone={v === true || (typeof v === "number" && v > 0) ? "green" : "gray"}>
              {k}: {String(v)}
            </Badge>
          ))}
        </div>
      </Card>
    </>
  );
}

function JobsView() {
  const f = useUrlFilters();
  const date = f.get("date") || today();
  const [d, setD] = useState<OpsJobs | null>(null);
  const [err, setErr] = useState("");
  // [2026-10-22 11:16 AM Johnny Chu - Chu Hoàng Anh] fix: `f` (useUrlFilters) is a NEW object every render ⇒ an effect on [f] refetched forever (setD ⇒ render ⇒ new f).
  // Depend on the filter VALUES (strings) only.
  const tenant = f.get("tenant");
  const outcome = f.get("outcome");
  const page = Number(f.get("page") || 0);
  useEffect(() => {
    let stale = false;
    setD(null);
    setErr("");
    opsApi
      .jobs({ date, tenant: tenant || undefined, outcome: outcome || undefined, page })
      .then((r) => { if (!stale) setD(r); })
      .catch((e: Error) => { if (!stale) setErr(e.message); });
    return () => { stale = true; };
  }, [date, tenant, outcome, page]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Ngày <input type="date" value={date} onChange={(e) => f.set({ date: e.target.value })} className="rounded border border-line px-2 py-1" />
        </label>
        <DomainSelect value={f.get("tenant")} onChange={(t) => f.set({ tenant: t })} />
        <label>
          Kết cục{" "}
          <select value={f.get("outcome")} onChange={(e) => f.set({ outcome: e.target.value })} className="rounded border border-line px-2 py-1">
            <option value="">tất cả</option>
            {["completed_verified", "completed_partial", "failed", "cancelled", "running"].map((o) => (
              <option key={o} value={o}>
                {OUTCOME_LABEL[o]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {err && <Card>Không tải được: {err}</Card>}
      {!d && !err && <Card>Đang tải…</Card>}
      {d && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            {[
              ["Prompt", num(d.metrics.prompts), `lượt lỗi ${d.metrics.turns_fallback_error}`],
              ["Việc nền", num(d.metrics.jobs_opened), Object.entries(d.metrics.jobs_by_source).map(([k, v]) => `${k} ${v}`).join(" · ") || "—"],
              ["Kết cục", Object.entries(d.metrics.jobs_outcome).map(([k, v]) => `${OUTCOME_LABEL[k] ?? k} ${v}`).join(" · ") || "—", ""],
              ["Token p50 · phút p50", `${num(d.metrics.tokens_per_job_p50)} · ${num(d.metrics.duration_p50_min)}`, ""],
            ].map(([a, b, c]) => (
              <div key={a} className="gc-card px-4 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{a}</div>
                <div className="text-[18px] font-bold tabular-nums">{b}</div>
                {c && <div className="text-[12px] text-ink-soft">{c}</div>}
              </div>
            ))}
          </div>
          <Card title={`Việc nền (${d.total})`}>
            {d.jobs.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có việc nền nào trong ngày.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]" data-ops="jobs-table">
                  <thead>
                    <tr>
                      {["Giờ", "Tenant · số", "Mục tiêu", "Nguồn", "Bước", "Kết cục", "Token", "Phút", "Soát", "Hỏi chủ", ""].map((h) => (
                        <th key={h} className={th}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.jobs.map((j) => (
                      <tr key={j.job_id}>
                        <td className={td}>{formatTime(j.at)}</td>
                        <td className={td}>
                          {j.tenant_id} · {j.account_id.slice(-4) ? `…${j.account_id.slice(-4)}` : "—"}
                        </td>
                        <td className={`${td} max-w-[320px] whitespace-normal`}>
                          {j.goal}
                          {/* [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the job's team of agents, plan order, then the assembler */}
                          {j.agents && j.agents.length > 0 && (
                            <span className="mt-1 flex items-center gap-0.5" data-ops="job-agents">
                              {[...j.agents, "assemble"].map((a, i) => (
                                <AgentAvatar key={i} role={a} size={20} />
                              ))}
                            </span>
                          )}
                        </td>
                        <td className={td}>{j.source}</td>
                        <td className={td}>{j.steps}</td>
                        <td className={td}>
                          <Badge tone={j.status === "completed_verified" ? "green" : j.status === "completed_partial" ? "amber" : j.status === "failed" ? "red" : "gray"}>{OUTCOME_LABEL[j.status] ?? j.status}</Badge>
                        </td>
                        <td className={td}>{num(j.tokens)}</td>
                        <td className={td}>{num(j.minutes)}</td>
                        <td className={td}>{j.reviews}</td>
                        <td className={td}>{j.asked ? "có" : "—"}</td>
                        <td className={td}>
                          <Link className="text-brand-600 hover:underline" to={`/ops/job/${j.job_id}`}>
                            mở
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <RequestsCard date={date} tenant={tenant} />
          <Card title="Lượt chat / lệnh đơn theo số (gom, không liệt kê từng lượt)">
            <div className="flex flex-wrap gap-2 text-[13px]">
              {d.turns_by_number.length === 0
                ? "—"
                : d.turns_by_number.map((g) => (
                    <Link key={`${g.tenant_id}:${g.account_id}`} to="/sessions" className="rounded border border-line px-2 py-1 hover:bg-tile">
                      {g.tenant_id} · …{g.account_id.slice(-4)}: <b>{g.turns}</b> lượt
                    </Link>
                  ))}
            </div>
          </Card>
        </>
      )}
    </>
  );
}

/**
 * [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U5 (doc 50 ⑤) — what the owners said about finished background jobs (Zalo reply or the Quest Map) and the lessons
 * they left. Read-only: a skill draft made from a lesson is approved at the site (Q126-13), never here.
 */
const FB_LABEL: Record<string, string> = { up: "👍 ổn", down: "👎 chưa ổn", fix: "✏️ cần sửa" };
const FB_SOURCE: Record<string, string> = { zalo_reply: "Zalo", map: "Bản đồ việc", web: "Web" };
function FeedbackView() {
  const f = useUrlFilters();
  const days = Number(f.get("days") || 7);
  const [d, setD] = useState<OpsFeedback | null>(null);
  const [err, setErr] = useState("");
  const tenant = f.get("tenant"); // same fix as JobsView: depend on values, never on the `f` object
  useEffect(() => {
    let stale = false;
    setD(null);
    setErr("");
    opsApi
      .feedback({ days, tenant: tenant || undefined })
      .then((r) => { if (!stale) setD(r); })
      .catch((e: Error) => { if (!stale) setErr(e.message); });
    return () => { stale = true; };
  }, [days, tenant]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Trong{" "}
          <select value={String(days)} onChange={(e) => f.set({ days: e.target.value === "7" ? null : e.target.value })} className="rounded border border-line px-2 py-1">
            {[1, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} ngày
              </option>
            ))}
          </select>
        </label>
        <DomainSelect value={f.get("tenant")} onChange={(t) => f.set({ tenant: t })} />
      </div>
      {err && <Card>Không tải được: {err}</Card>}
      {!d && !err && <Card>Đang tải…</Card>}
      {d && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4" data-ops="feedback-counts">
            {[
              ["Phản hồi", num(d.total), `điểm ${d.score === null ? "—" : d.score.toFixed(2)}`],
              ["👍 ổn", num(d.counts.up), ""],
              ["👎 chưa ổn · ✏️ sửa", `${num(d.counts.down)} · ${num(d.counts.fix)}`, ""],
              ["Bài học", num(d.counts.lessons), "skill nháp duyệt ở site"],
            ].map(([a, b, c]) => (
              <div key={a} className="gc-card px-4 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{a}</div>
                <div className="text-[18px] font-bold tabular-nums">{b}</div>
                {c && <div className="text-[12px] text-ink-soft">{c}</div>}
              </div>
            ))}
          </div>
          <Card title={`Phản hồi của chủ (${d.total})`}>
            {d.items.length === 0 ? (
              <p className="text-[13px] text-ink-soft">Chưa có phản hồi nào trong {d.days} ngày. Mỗi việc nền xong, trợ lý hỏi "1 👍 · 2 👎 · 3 sửa …" trong Zalo và trên bản đồ việc.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]" data-ops="feedback-table">
                  <thead>
                    <tr>
                      {["Giờ", "Tenant · số", "Việc", "Chấm", "Ở đâu", "Lời của chủ", "Bài học", ""].map((h) => (
                        <th key={h} className={th}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((x, k) => (
                      <tr key={`${x.job_id}:${k}`}>
                        <td className={td}>{formatTime(x.at)}</td>
                        <td className={td}>
                          {x.tenant_id} · {x.account_id ? `…${x.account_id.slice(-4)}` : "—"}
                        </td>
                        <td className={`${td} max-w-[260px] whitespace-normal`}>{x.goal || "—"}</td>
                        <td className={td}>
                          <Badge tone={x.verdict === "up" ? "green" : x.verdict === "fix" ? "amber" : "red"}>{FB_LABEL[x.verdict] ?? x.verdict}</Badge>
                        </td>
                        <td className={td}>{FB_SOURCE[x.source] ?? x.source}</td>
                        <td className={`${td} max-w-[260px] whitespace-normal`}>{x.text || "—"}</td>
                        <td className={`${td} max-w-[300px] whitespace-normal text-ink-soft`}>{x.lesson || "—"}</td>
                        <td className={td}>
                          <Link className="text-brand-600 hover:underline" to={`/ops/job/${x.job_id}`}>
                            mở
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

export function OpsPage() {
  const f = useUrlFilters();
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — + view=praise "⑩ Khen & chê"
  const view: View = f.get("view") === "praise" ? "praise" : f.get("view") === "jobs" ? "jobs" : f.get("view") === "feedback" ? "feedback" : f.get("view") === "config" ? "config" : f.get("view") === "registry" ? "registry" : f.get("view") === "workers" ? "workers" : f.get("view") === "calls" ? "calls" : f.get("view") === "cases" ? "cases" : "scoreboard"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 // [2026-10-27 09:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2
  return (
    <div data-ops-page>
      <PageHeader icon={IconCpu} title="Điều phối" subtitle="Cell như một Orchestrator: hôm nay nhận bao nhiêu việc, mỗi việc đi qua những mắt xích nào, cổng ra sao, tốn bao nhiêu token, và 5 năng lực đang ở mức nào (R-AGENTIC-CELL)." />
      <div className="mb-4 inline-flex overflow-hidden rounded-lg border border-line bg-surface" role="group" aria-label="Chế độ xem">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => f.set({ view: v.key === "scoreboard" ? null : v.key })} className={`border-r border-line px-3 py-1.5 text-[13px] last:border-r-0 ${view === v.key ? "bg-ink font-semibold text-white" : "text-ink-soft hover:bg-tile"}`}>
            {v.label}
          </button>
        ))}
      </div>
      {view === "praise" ? <GuruFeedbackView domainSelect={(v, on) => <DomainSelect value={v} onChange={on} />} /> : view === "scoreboard" ? <ScoreboardView /> : view === "jobs" ? <JobsView /> : view === "config" ? <ConfigView /> : view === "registry" ? <RegistryPanel /> : view === "workers" ? <WorkerPanel /> : view === "calls" ? <CallsView /> : view === "cases" ? <CasesView domainSelect={(v, on) => <DomainSelect value={v} onChange={on} />} /> : <FeedbackView />}
    </div>
  );
}
