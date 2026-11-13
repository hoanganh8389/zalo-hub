/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-4 (doc 32 §A, D130-17/18) — the two new views of /tools, read from registry-view (states for the chosen number):
//   "Theo lĩnh vực" — every builtin executor as a card under its domain: tool icon (packages/tool-icon: domain object + side-effect mark), state with WHY and WHERE
//                     to fix it, risk, ⚡ direct / worker hint (text, never a robot emoji — R-AGENT-ICON), intents declared;
//   "Skill"         — the 50 built-in skills in 8 job scenarios × 4 stages; each skill = its step icons + the worker bot of the step that reasons.
// Read only: switches stay in the list view ("Danh sách công tắc"); a built-in skill is edited by forking it (W3).
import { useEffect, useMemo, useState } from "react";
import { opsApi, type RegistryRow, type RegistryView, type RowState, type Simulation, type SimStep, type TryIntent, type TryIntentHit } from "../ops-api-client";
import { AgentAvatar, agentName } from "../shared/agent-avatar";
import { toolRects } from "../shared/tool-icon-core.js";

/** executor group (17) ⇒ domain (14) — the same table as the PHASE-0.130 generator */
const DOMAIN_OF_GROUP: Record<string, string> = { notebook: "brain", ledger: "ledger", document: "document", research: "research", schedule: "schedule", meeting: "meeting", contacts: "contacts", contract: "document", commerce: "commerce", social: "social", website: "website", apps: "apps", media: "media", zalo_chat: "zalo", zalo_group: "zalo", settings: "settings", astro: "brain" };
const DOMAIN_LABEL: Record<string, string> = { brain: "Não & sổ ghi chú", ledger: "Sổ thu chi / Twin Sheet", document: "Tài liệu & hợp đồng", research: "Nghiên cứu", schedule: "Lịch & nhắc", meeting: "Họp", contacts: "Danh bạ & nhắn thay", commerce: "Bán hàng", social: "Fanpage / Messenger", website: "Website", apps: "Google (Gmail · Drive · Sheets · Lịch)", media: "Ảnh · video · giọng · nhạc", zalo: "Zalo chat & nhóm", settings: "Cài đặt & Bảng nhanh" };
const SCENARIO_LABEL: Record<string, string> = { marketing: "Marketing", sales: "Bán hàng & chăm sóc khách", ledger: "Sổ sách & tiền", office: "Văn phòng & họp", documents: "Tài liệu & hợp đồng", knowledge: "Tri thức / Bộ não thứ hai", website: "Website", group: "Nhóm Zalo / thư ký" };
const STATE_LABEL: Record<RowState, string> = { available: "Khả dụng", disabled: "Tắt", not_connected: "Chưa kết nối", no_permission: "Không quyền", degraded: "Suy giảm" };
const STATE_CLS: Record<RowState, string> = { available: "border-line text-ink", disabled: "border-line text-ink-soft", not_connected: "border-brand-600 text-brand-700", no_permission: "border-brand-600 text-brand-700", degraded: "border-ink text-ink" };
const FIX_LABEL = (fix: string | null | undefined): string => {
  if (!fix) return "";
  if (fix === "panel:connect") return "Kết nối ở Bảng nhanh";
  if (fix.startsWith("cell:/tools#")) return `Bật ${fix.slice(12)} ở danh sách công tắc`;
  if (fix === "site:bot-studio:modes") return "Cấp quyền ở Bot Studio";
  if (fix === "cell:env:COMPOSIO") return "Bật Composio cho cell";
  return "Xem registry";
};

function ToolIcon({ domain, effect, size = 32 }: { domain: string; effect: string | null; size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges" role="img" aria-label={DOMAIN_LABEL[domain] ?? domain} className="shrink-0 rounded-md bg-tile" data-tool-icon={domain}>
      {toolRects(domain, effect).map((q, i) => (
        <rect key={i} x={q.x} y={q.y} width={q.w} height={q.h} fill={q.fill} />
      ))}
    </svg>
  );
}

function StatePill({ s }: { s: RowState | undefined }) {
  const st = s ?? "available";
  return <span className={`inline-block rounded-full border px-2 py-[1px] text-[11px] font-medium ${STATE_CLS[st]}`}>{STATE_LABEL[st]}</span>;
}

export type CapabilityMode = "domains" | "skills";

export function ToolsCapabilityView({ accountId, mode }: { accountId: string; mode: CapabilityMode }) {
  const [v, setV] = useState<RegistryView | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!accountId) return;
    let stale = false;
    setV(null);
    setErr("");
    opsApi
      .registry(undefined, accountId)
      .then((r) => !stale && setV(r))
      .catch((e: Error) => !stale && setErr(e.message));
    return () => {
      stale = true;
    };
  }, [accountId]);
  if (err) return <div className="gc-card mb-6 px-5 py-3.5 text-[13px]">Không tải được năng lực: {err}</div>;
  if (!v) return <div className="gc-card mb-6 px-5 py-3.5 text-[13px] text-ink-soft">Đang tải năng lực của số này…</div>;
  return (
    <>
      <TryIntentBox accountId={accountId} v={v} />
      <CapabilityBody v={v} mode={mode} accountId={accountId} />
    </>
  );
}

const ROAD_LABEL: Record<TryIntentHit["road"], string> = { direct: "⚡ gọi thẳng", agent: "trợ lý con", approval: "nháp → chủ duyệt" };

/** [2026-10-24 12:21 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-2 — "Thử ý định": one sentence ⇒ what the cell would pick (same ranking as the chat turn, no model) */
function TryIntentBox({ accountId, v }: { accountId: string; v: RegistryView }) {
  const [text, setText] = useState("");
  const [r, setR] = useState<TryIntent | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [simOpen, setSimOpen] = useState(false);
  const byExec = useMemo(() => new Map(v.rows.filter((x) => x.source === "builtin").map((x) => [x.id, x] as const)), [v]);
  const go = () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr("");
    opsApi
      .tryIntent(text, accountId)
      .then(setR)
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="gc-card mb-4 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium">Thử ý định</span>
        <input data-testid="tl-try-input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="vd: ghi khoản thu 2 triệu tiền hàng của chị Lan" className="min-w-[260px] flex-1 rounded-lg border border-line px-3 py-1.5 text-[13px]" />
        <button type="button" onClick={go} disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-60">
          {busy ? "Đang xem…" : "Xem cell chọn gì"}
        </button>
      </div>
      {err && <div className="mt-2 text-[12px] text-brand-700">{err}</div>}
      {r && (
        <div className="mt-2 text-[12px]" data-testid="tl-try-result">
          {r.hits.length === 0 ? (
            <div className="text-ink-soft">Không khớp công cụ nào — trợ lý sẽ hỏi lại (thẻ làm rõ). Nếu câu này đáng ra phải khớp, thêm câu ý định cho tool đó.</div>
          ) : (
            <ol className="grid gap-1">
              {r.hits.map((h, n) => {
                const e = h.executor ? byExec.get(h.executor) : undefined;
                return (
                  <li key={h.tool} className="flex flex-wrap items-center gap-2">
                    <span className="w-4 text-ink-soft">{n + 1}.</span>
                    <ToolIcon domain={DOMAIN_OF_GROUP[e?.group ?? ""] ?? "settings"} effect={e?.side_effect ?? null} size={18} />
                    <b>{h.label}</b>
                    <code className="text-[11px] text-ink-soft">{h.tool}{h.executor ? ` · ${h.executor}` : ""}</code>
                    {h.siblings && h.siblings.length > 0 && <span className="text-[11px] text-ink-soft">(+{h.siblings.length} dạng khác: {h.siblings.join(", ")})</span>}
                    <span>{ROAD_LABEL[h.road]}</span>
                    <StatePill s={h.state} />
                    {h.state !== "available" && <span className="text-brand-700">{FIX_LABEL(h.fix)}</span>}
                    <span className="ml-auto tabular-nums text-ink-soft">{h.score}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {/* [2026-10-24 01:45 AM Johnny Chu - Chu Hoàng Anh] try-intent@1.1 — a sentence with several jobs: the steps the planner would get, in the order they are said */}
          {r.kind === "multi" && r.steps && r.steps.length >= 2 && (
            <div className="mt-2 rounded-lg border border-line px-3 py-2" data-testid="tl-try-steps">
              <div className="mb-1 font-medium">Câu này có {r.steps.length} việc ⇒ cell mở việc nền, planner nhận các bước:</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {r.steps.map((st, i) => (
                  <span key={st.n} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-ink-soft">→</span>}
                    <span className="rounded-full border border-line px-2 py-[1px]">{st.n}. {st.label} · {ROAD_LABEL[st.road]}</span>
                  </span>
                ))}
              </div>
              <div className="mt-1 text-[11px] text-ink-soft">Theo lớp nhận ý định bằng mã (khi chưa có model router); có model router thì model tách việc, kết quả có thể khác.</div>
            </div>
          )}
          {r.ambiguous && <div className="mt-1 text-brand-700">Hai lựa chọn đầu điểm sát nhau ⇒ trợ lý sẽ hỏi lại một thẻ thay vì đoán (D130-16).</div>}
          {r.ledger_entry && <div className="mt-1">Câu này là <b>một dòng sổ</b> ⇒ ⚡ ghi thẳng, không mở việc nền.</div>}
          {/* [2026-10-24 01:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 — skills that fit the sentence (built-in + the number's own), why, and the dry-run Quest Map */}
          {r.recipes && r.recipes.length > 0 ? (
            <div className="mt-2 rounded-lg border border-line px-3 py-2" data-testid="tl-try-recipes">
              <div className="mb-1 font-medium">Skill khớp câu này</div>
              <ol className="grid gap-1">
                {r.recipes.map((x, i) => (
                  <li key={x.name} className="flex flex-wrap items-center gap-2">
                    <span className="w-4 text-ink-soft">{i + 1}.</span>
                    <b>{x.label}</b>
                    <span className={`rounded-full border px-1.5 text-[10px] ${x.source === "tenant" ? "border-brand-600 text-brand-700" : "border-line text-ink-soft"}`}>{x.source === "tenant" ? "skill của số" : "built-in"}</span>
                    <span className="tabular-nums font-semibold">{x.match}%</span>
                    <span className="text-[11px] text-ink-soft">{x.why.join(" · ")}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            r.hits.length > 0 && !r.ledger_entry && <div className="mt-1 text-ink-soft">Chưa có skill nào khớp — cell sẽ để planner tự chia bước.</div>
          )}
          {r.sim && r.sim.steps.length > 0 && (
            <button type="button" data-testid="tl-try-simulate" onClick={() => setSimOpen(true)} className="mt-2 rounded-lg border border-ink px-3 py-1.5 text-[13px] font-medium">
              Giả lập Quest Map ({r.sim.steps.length} bước)
            </button>
          )}
        </div>
      )}
      {simOpen && r?.sim && <SimDialog sim={r.sim} byExec={byExec} onClose={() => setSimOpen(false)} />}
    </div>
  );
}

// [2026-10-24 01:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 (owner 01:4x) — the DRY RUN Quest Map of a recipe: score card on top, the steps as a vertical DAG (tool icon for a ⚡ step, the
// worker robot for a worker step — R-AGENT-ICON), gates, evidence, review; "Chạy thử từng bước" reveals each step's trace in order. Nothing is called, no token is spent.
const SIM_ROAD: Record<SimStep["road"], string> = { direct: "⚡ gọi thẳng công cụ", agent: "trợ lý con (vai)", approval: "nháp → chủ duyệt", compose: "model viết nội dung" };
const VERDICT: Record<Simulation["score"]["verdict"], string> = { ok: "Chạy được trên số này", needs_connect: "Cần kết nối thêm ứng dụng", blocked: "Có bước đang tắt / không quyền", empty: "Không có bước" };
export function SimDialog({ sim, byExec, onClose }: { sim: Simulation; byExec: Map<string, RegistryRow>; onClose: () => void }) {
  const [shown, setShown] = useState(0);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    if (shown >= sim.steps.length) {
      setRunning(false);
      return;
    }
    const t = setTimeout(() => setShown((n) => n + 1), 900);
    return () => clearTimeout(t);
  }, [running, shown, sim.steps.length]);
  const sc = sim.score;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 px-4 py-8" role="dialog" aria-modal="true" data-testid="tl-sim-dialog">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-xl">
        <div className="flex items-start gap-2">
          <div>
            <div className="text-[15px] font-semibold">Giả lập Quest Map</div>
            <div className="text-[12px] text-ink-soft">Nguồn: {sim.source} · giả lập, không gọi công cụ, không tốn token</div>
          </div>
          <button type="button" onClick={onClose} className="ml-auto rounded-lg border border-line px-3 py-1 text-[13px]">Đóng</button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4" data-testid="tl-sim-score">
          <div className="rounded-lg border border-line px-2 py-1.5"><div className="text-ink-soft">Bước</div><b className="text-[16px]">{sc.steps}</b></div>
          <div className="rounded-lg border border-line px-2 py-1.5"><div className="text-ink-soft">⚡ tool · vai · viết</div><b className="text-[16px]">{sc.direct} · {sc.agent} · {sc.compose}</b></div>
          <div className="rounded-lg border border-line px-2 py-1.5"><div className="text-ink-soft">Lượt model (ước)</div><b className="text-[16px]">{sc.model_calls}</b> <span className="text-ink-soft">/ {sc.model_calls_all_agent} nếu mọi bước giao vai</span></div>
          <div className={`rounded-lg border px-2 py-1.5 ${sc.verdict === "ok" ? "border-line" : "border-brand-600"}`}><div className="text-ink-soft">Kết luận</div><b className={sc.verdict === "ok" ? "" : "text-brand-700"}>{VERDICT[sc.verdict]}</b></div>
        </div>
        {sc.notes.length > 0 && <ul className="mt-2 list-disc pl-5 text-[12px] text-ink-soft">{sc.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <ol className="mt-3 grid gap-1">
          {sim.steps.map((s, i) => {
            const e = byExec.get(s.executor);
            const done = i < shown;
            return (
              <li key={s.n} data-testid={`tl-sim-step-${s.n}`}>
                {i > 0 && <div className="py-0.5 pl-5 text-ink-soft">↓</div>}
                <div className={`rounded-xl border px-3 py-2 ${done ? "border-ink" : "border-line"} ${s.state !== "available" ? "border-l-4 border-l-brand-600" : ""}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    {s.road === "direct" ? <ToolIcon domain={DOMAIN_OF_GROUP[e?.group ?? ""] ?? "settings"} effect={e?.side_effect ?? null} size={24} /> : <AgentAvatar role={s.worker} size={24} />}
                    <b className="text-[13px]">{s.n}. {s.label}</b>
                    <span className="rounded-full border border-line px-2 text-[11px]">{SIM_ROAD[s.road]}</span>
                    {s.road !== "direct" && <span className="text-[11px] text-ink-soft">{agentName(s.worker)}</span>}
                    <StatePill s={s.state} />
                    <span className="ml-auto text-[11px] tabular-nums text-ink-soft">{s.model_calls} lượt model</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
                    {s.gates.map((g) => <span key={g} className="rounded border border-line px-1">{g}</span>)}
                    {s.review && <span className="rounded border border-line px-1">người soát</span>}
                    <span className="text-ink-soft">bằng chứng: {s.acceptance.join(", ")}</span>
                    {s.tools.length > 0 && <span className="text-ink-soft">· công cụ: {s.tools.slice(0, 6).join(", ")}{s.tools.length > 6 ? "…" : ""}</span>}
                  </div>
                  {done && <ul className="mt-1.5 list-disc pl-5 text-[12px]" data-testid={`tl-sim-trace-${s.n}`}>{s.trace.map((line) => <li key={line}>{line}</li>)}</ul>}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => { setShown(0); setRunning(false); }} className="rounded-lg border border-line px-3 py-1.5 text-[13px]">Đặt lại</button>
          <button type="button" data-testid="tl-sim-run" onClick={() => { setShown(0); setRunning(true); }} disabled={running} className="rounded-lg bg-brand-600 px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-60">{running ? "Đang chạy thử…" : "Chạy thử từng bước"}</button>
        </div>
      </div>
    </div>
  );
}

/** the view itself, from a loaded registry view (pure render — smoke-rendered without a browser) */
export function CapabilityBody({ v, mode, accountId }: { v: RegistryView; mode: CapabilityMode; accountId?: string }) {
  const [only, setOnly] = useState<RowState | "all">("all");
  const [forking, setForking] = useState<RegistryRow | null>(null);
  const builtin = useMemo(() => (v?.rows ?? []).filter((r) => r.source === "builtin"), [v]);
  const byExec = useMemo(() => new Map(builtin.map((r) => [r.id, r] as const)), [builtin]);
  const skills = useMemo(() => (v?.rows ?? []).filter((r) => r.source === "builtin_skill"), [v]);
  const counts = useMemo(() => {
    const c: Record<RowState, number> = { available: 0, disabled: 0, not_connected: 0, no_permission: 0, degraded: 0 };
    for (const r of mode === "domains" ? builtin : skills) c[r.state ?? "available"] += 1;
    return c;
  }, [builtin, skills, mode]);
  const keep = (r: RegistryRow) => only === "all" || (r.state ?? "available") === only;
  return (
    <div className="mb-6" data-testid={mode === "domains" ? "tl-grid" : "tl-skills-tab"}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
        <button type="button" onClick={() => setOnly("all")} className={`rounded-full border px-2.5 py-1 ${only === "all" ? "border-ink bg-ink text-white" : "border-line"}`}>
          Tất cả
        </button>
        {(Object.keys(STATE_LABEL) as RowState[]).map((s) => (
          <button key={s} type="button" data-testid={`tl-state-${s}`} onClick={() => setOnly(s)} className={`rounded-full border px-2.5 py-1 ${only === s ? "border-ink bg-ink text-white" : "border-line"}`}>
            {STATE_LABEL[s]} <b className="tabular-nums">{counts[s]}</b>
          </button>
        ))}
        <span className="ml-auto text-ink-soft">⚡ gọi thẳng một tool · "vai" = cần trợ lý con suy luận (luật R-DISPATCH)</span>
      </div>
      {mode === "domains"
        ? Object.keys(DOMAIN_LABEL).map((d) => {
            const rows = builtin.filter((r) => DOMAIN_OF_GROUP[r.group ?? ""] === d && keep(r));
            if (!rows.length) return null;
            return (
              <section key={d} className="mb-5" data-testid={`tl-row-${d}`}>
                <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink">
                  <ToolIcon domain={d} effect="read" size={22} /> {DOMAIN_LABEL[d]} <span className="text-[12px] font-normal text-ink-soft">{rows.length}</span>
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {rows.map((r) => (
                    <div key={r.id} className={`gc-card flex gap-3 border-l-4 px-3 py-2.5 ${r.state && r.state !== "available" ? "border-l-brand-600" : "border-l-line"}`} data-testid={`tl-card-${r.id}`}>
                      <ToolIcon domain={d} effect={r.side_effect} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-ink">{r.label}</span>
                        </div>
                        <div className="font-mono text-[11px] text-ink-soft">{r.id}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <StatePill s={r.state} />
                          <span className="rounded-full border border-line px-1.5">{r.risk ?? "—"}</span>
                          <span>{r.mode_hint === "agent" ? "vai" : "⚡"}</span>
                          <span className="text-ink-soft">{r.intents ? `${r.intents} câu ý định` : "chưa khai ý định"}</span>
                        </div>
                        {r.state && r.state !== "available" && <div className="mt-1 text-[11px] text-brand-700">{FIX_LABEL(r.fix)}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })
        : Object.keys(SCENARIO_LABEL).map((sc) => {
            const rows = skills.filter((r) => r.scenario === sc);
            const stages = [...new Set(rows.map((r) => r.stage ?? ""))];
            return (
              <section key={sc} className="mb-5">
                <h2 className="mb-2 text-[15px] font-semibold text-ink">
                  {SCENARIO_LABEL[sc]} <span className="text-[12px] font-normal text-ink-soft">{rows.length} skill</span>
                </h2>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
                  {stages.map((st) => (
                    <div key={st} className="rounded-xl border border-dashed border-line p-2">
                      <div className="mb-1 text-[11px] uppercase tracking-wider text-ink-soft">{st}</div>
                      {rows
                        .filter((r) => r.stage === st && keep(r))
                        .map((r) => {
                          const thinker = r.steps?.find((x) => x.role !== "executor" && x.role !== "notifier" && x.role !== "ledger-writer");
                          return (
                            <div key={r.id} className="gc-card mb-1.5 px-2.5 py-2" data-testid={`tl-skill-${r.id.replace(/^builtin:/, "")}`}>
                              <div className="text-[12px] font-medium leading-snug text-ink">{r.label}</div>
                              <div className="mt-1 flex items-center gap-1">
                                {(r.steps ?? []).map((x) => {
                                  const e = byExec.get(x.executor);
                                  return <ToolIcon key={x.n} domain={DOMAIN_OF_GROUP[e?.group ?? ""] ?? "settings"} effect={e?.side_effect ?? null} size={18} />;
                                })}
                                <span className="ml-auto" title={thinker ? agentName(thinker.role) : "Workflow: mọi bước là tool"}>
                                  {thinker ? <AgentAvatar role={thinker.role} size={20} /> : <span className="text-[13px]">⛓</span>}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                                <StatePill s={r.state} />
                                {r.state && r.state !== "available" && <span className="text-brand-700">{r.reason?.replace(/^step:(\d+):/, "bước $1: ")}</span>}
                                {accountId && (
                                  <button type="button" data-testid={`tl-fork-${r.id.replace(/^builtin:/, "")}`} onClick={() => setForking(r)} className="ml-auto rounded border border-line px-1.5 py-[1px] text-ink-soft hover:text-ink">
                                    Tạo bản riêng
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
      <p className="text-[12px] text-ink-soft">Skill built-in là mẫu của cell, không sửa trực tiếp. "Tạo bản riêng" sắp lại bước (kéo thả) rồi gửi một <b>nháp</b> skill lên website; chủ duyệt ở trang Skill như mọi nháp khác.</p>
      {forking && accountId && <ForkDialog row={forking} byExec={byExec} accountId={accountId} onClose={() => setForking(null)} />}
    </div>
  );
}

/** [2026-10-24 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-3 (D130-12) — drag-drop to REORDER the steps of a built-in skill, then send it as a draft skill of the number */
function ForkDialog({ row, byExec, accountId, onClose }: { row: RegistryRow; byExec: Map<string, RegistryRow>; accountId: string; onClose: () => void }) {
  const steps = row.steps ?? [];
  const [order, setOrder] = useState<number[]>(steps.map((x) => x.n));
  const [drag, setDrag] = useState<number | null>(null);
  const [res, setRes] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const move = (from: number, to: number) => setOrder((o) => { const n = [...o]; const [x] = n.splice(from, 1); n.splice(to, 0, x!); return n; });
  const send = () => {
    setBusy(true);
    opsApi
      .forkBuiltinSkill(row.id.replace(/^builtin:/, ""), accountId, order)
      .then((r) => setRes(r.ok ? `Đã tạo nháp «${r.name}» (${r.steps} bước) — duyệt ở trang Skill của website.` : `Chưa tạo được: ${r.code}${r.detail ? ` (${r.detail})` : ""}`))
      .catch((e: Error) => setRes(`Chưa tạo được: ${e.message}`))
      .finally(() => setBusy(false));
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="dialog" aria-modal="true" data-testid="tl-fork-dialog">
      <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-xl">
        <div className="text-[15px] font-semibold">Tạo bản riêng: {row.label}</div>
        <p className="mt-1 text-[12px] text-ink-soft">Kéo thả để sắp lại thứ tự bước (chỉ sắp lại; thêm / bớt bước sửa sau ở trang Skill).</p>
        <ol className="mt-3 grid gap-1.5" data-testid="tl-skill-reorder">
          {order.map((k, i) => {
            const st = steps.find((x) => x.n === k)!;
            const e = byExec.get(st.executor);
            return (
              <li
                key={k}
                draggable
                onDragStart={() => setDrag(i)}
                onDragOver={(ev) => ev.preventDefault()}
                onDrop={() => { if (drag !== null && drag !== i) move(drag, i); setDrag(null); }}
                className={`flex cursor-grab items-center gap-2 rounded-lg border px-2 py-1.5 text-[13px] ${drag === i ? "border-brand-600" : "border-line"}`}
              >
                <span className="w-4 text-ink-soft">{i + 1}.</span>
                <ToolIcon domain={DOMAIN_OF_GROUP[e?.group ?? ""] ?? "settings"} effect={e?.side_effect ?? null} size={20} />
                <span className="flex-1">{e?.label ?? st.executor}</span>
                {st.role !== "executor" && <AgentAvatar role={st.role} size={18} />}
                <span className="flex gap-0.5">
                  <button type="button" aria-label="Lên" disabled={i === 0} onClick={() => move(i, i - 1)} className="px-1 text-ink-soft disabled:opacity-30">↑</button>
                  <button type="button" aria-label="Xuống" disabled={i === order.length - 1} onClick={() => move(i, i + 1)} className="px-1 text-ink-soft disabled:opacity-30">↓</button>
                </span>
              </li>
            );
          })}
        </ol>
        {res && <div className="mt-3 text-[13px]">{res}</div>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-line px-3 py-1.5 text-[13px]">Đóng</button>
          <button type="button" onClick={send} disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-60">{busy ? "Đang gửi…" : "Gửi nháp lên website"}</button>
        </div>
      </div>
    </div>
  );
}
