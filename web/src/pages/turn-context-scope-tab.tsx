/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 Checklist A (doc 50 §9, mockup PHASE-0.134-scope-trace-mockup.html) — tab "Tra phạm vi" of /tuning/context:
// ① one turn: header · six steps Turn Context ⇒ Journal ⇒ Scope (pass A) ⇒ pass B ⇒ Context ⇒ answer · funnel · candidates with five parts · pass-B reads with the worker robot of the
// source (R-AGENT-ICON) · token bar by block · the <Scope> XML or "Tái dựng"; ② one day's turns (tenant · number · date · only turns that read outside the picks). Read-only; every
// place lives in the URL (R-ROUTE): ?tab=scope&turn=<id>&step=<1..6> — opening a turn pushes history, a filter / a step replaces it. Four states + phone ≤ 760 px.
import { useEffect, useState } from "react";
import { tcApi, tcErrorOf, type TcError, type TcRebuild, type TcScope, type TcScopeCandidate, type TcSupportScope, type TcSupportScopeDay } from "../turn-context-api";
import { AgentAvatar, agentName } from "../shared/agent-avatar";
import { SelectMenu } from "../shared/select-menu";
import { Badge } from "../shared/ui-bits";
import { modalButton } from "./tool-settings-modal-shell";
import { Block, Kv, Label, TenantSelect, useLoad } from "./turn-context-support-tab";
import { RouteChip, Skeleton, TcErrorBox, TcLink, fmtTime, type TcStep, type TcUrl } from "./turn-context-shared";
import { RESULT_LABEL, SCOPE_PARTS, normalizeTurnHash, SOURCE_LABEL, chipTone, dayRows, fmtK, fmtRate, fmtScore, funnelWidths, partHeights, scopeXmlOf, sourceWorker, todayLocal, tokenSegments } from "./turn-context-scope-model";

type SetUrl = (p: Partial<TcUrl>, m?: "push" | "replace") => void;

const CHIP: Record<ReturnType<typeof chipTone>, string> = {
  hit: "border-brand-500 bg-brand-500 text-white",
  on: "border-ink bg-ink text-white",
  plain: "border-line bg-surface text-ink",
  bad: "border-brand-500 bg-brand-50 text-brand-600",
};
function Chip({ tone, title, children }: { tone: ReturnType<typeof chipTone>; title?: string; children: React.ReactNode }) {
  return (
    <span title={title} className={`inline-block rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap ${CHIP[tone]}`}>
      {children}
    </span>
  );
}
const bare = (r: string): string => r.replace(/@v\d+$/i, "").toUpperCase();
const hiddenText = "[ẩn — số của doanh nghiệp]";

/** the section each step scrolls to (① ② share the funnel: Journal row 1 + the Turn Context lines live there) */
const STEP_TARGET: Record<Exclude<TcStep, "">, string> = { "1": "tc-scope-funnel", "2": "tc-scope-funnel", "3": "tc-scope-candidates", "4": "tc-scope-reads", "5": "tc-scope-tokens", "6": "tc-scope-answer" };

export function TurnContextScopeTab({ url, setUrl, scope, scopeErr }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null; scopeErr: TcError | null }) {
  const turnId = Number(url.turn);
  // [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — "Dán mã lượt" — one resolver for the box (push) and for ?turn_hash= on load (replace ⇒ F5 lands on turn=<id>)
  const [busy, setBusy] = useState(false);
  const [hashErr, setHashErr] = useState<TcError | null>(null);
  const [typed, setTyped] = useState(url.turn_hash);
  async function resolve(hash: string, mode: "push" | "replace", alive: () => boolean = () => true) {
    setBusy(true);
    setHashErr(null);
    try {
      const r = await tcApi.supportScopeByHash(hash);
      if (!alive()) return;
      setUrl({ turn: String(r.turn_id), tenant: String(r.tenant_id), step: "", turn_hash: "" }, mode);
    } catch (e) {
      if (alive()) setHashErr(tcErrorOf(e));
    } finally {
      if (alive()) setBusy(false);
    }
  }
  function submit(raw: string) {
    const h = normalizeTurnHash(raw);
    if (!h) {
      setHashErr(BAD_HASH);
      return;
    }
    void resolve(h, "push");
  }
  useEffect(() => {
    if (!url.turn_hash || turnId > 0) return;
    let on = true;
    setTyped(url.turn_hash);
    void resolve(url.turn_hash, "replace", () => on);
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url.turn_hash, turnId]);
  const resolvingLink = !!url.turn_hash && turnId <= 0 && busy;
  return (
    <div className="space-y-4" data-testid="tc-scope">
      {scopeErr && <TcErrorBox error={scopeErr} />}
      <HashBox value={typed} onChange={setTyped} onSubmit={submit} busy={busy} error={hashErr} />
      {resolvingLink ? <Skeleton rows={4} /> : turnId > 0 ? <TurnView turnId={turnId} url={url} setUrl={setUrl} /> : <DayView url={url} setUrl={setUrl} scope={scope} />}
    </div>
  );
}

// [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — same wording as the server's 400 (turn-context-routes.ts)
const BAD_HASH: TcError = { code: "turn_hash_invalid", message: "Mã lượt không hợp lệ.", hint: "Dán đúng 12 ký tự 0-9 a-f mà website hiện ở dòng Phạm vi tri thức.", help_code: "turn_hash_invalid", status: 400 };

function HashBox({ value, onChange, onSubmit, busy, error }: { value: string; onChange: (v: string) => void; onSubmit: (raw: string) => void; busy: boolean; error: TcError | null }) {
  return (
    <form
      className="gc-card p-4"
      data-testid="tc-scope-hash"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit(value);
      }}
    >
      <Label text="Dán mã lượt (12 ký tự website hiện ở dòng Phạm vi tri thức)" htmlFor="tc-scope-hash-input">
        <div className="flex flex-wrap items-center gap-2">
          <input id="tc-scope-hash-input" className="gc-input w-64 font-mono" value={value} onChange={(e) => onChange(e.target.value)} placeholder="vd 3fa9c01b77de" autoComplete="off" spellCheck={false} data-testid="tc-scope-hash-input" />
          <button type="submit" className={modalButton.secondary} disabled={busy || !value.trim()} data-testid="tc-scope-hash-open">
            {busy ? "Đang tìm…" : "Mở lượt"}
          </button>
        </div>
      </Label>
      {error && (
        <div className="mt-2">
          <TcErrorBox error={error} />
        </div>
      )}
    </form>
  );
}

/** ③ the four non-data states: error (401 / 403 / the four fields) · loading · empty */
function ScopeState({ error, loading, empty, onRetry }: { error: TcError | null; loading: boolean; empty: React.ReactNode | null; onRetry?: () => void }) {
  if (error) {
    if (error.status === 401) return <p className="rounded-xl bg-tile px-4 py-3 text-[13px] text-ink-soft">Chưa đăng nhập dashboard cell. Đăng nhập lại rồi mở trang này.</p>;
    if (error.status === 403) return <p className="rounded-xl bg-tile px-4 py-3 text-[13px] text-ink-soft">Không có quyền. Dashboard cell chỉ cho người vận hành; chữ tin của số tenant luôn che.</p>;
    return <TcErrorBox error={error} onRetry={onRetry} />;
  }
  if (loading)
    return (
      <div>
        <p className="mb-2 text-[12px] text-ink-soft">Đang đọc chẩn đoán…</p>
        <Skeleton rows={4} />
      </div>
    );
  return empty ? <div className="rounded-xl bg-tile px-4 py-6 text-center text-[13px] leading-[1.7] text-ink-soft">{empty}</div> : null;
}

function Pill({ tone, children }: { tone?: "ok" | "warn" | "bad"; children: React.ReactNode }) {
  const cls = tone === "ok" ? "border-transparent bg-emerald-50 text-emerald-700" : tone === "warn" ? "border-transparent bg-amber-50 text-amber-700" : tone === "bad" ? "border-transparent bg-brand-50 text-brand-600" : "border-line bg-surface text-ink";
  return <span className={`rounded-full border px-2.5 py-0.5 text-[12px] whitespace-nowrap ${cls}`}>{children}</span>;
}
const scoreTone = (s: { score: number | null; fail: number }): "ok" | "warn" | undefined => (s.score === null ? undefined : s.fail > 0 ? "warn" : "ok");

// ---------- ① one turn ----------
function TurnView({ turnId, url, setUrl }: { turnId: number; url: TcUrl; setUrl: SetUrl }) {
  const d = useLoad<TcSupportScope>(`${turnId}|${url.tenant}`, true, () => tcApi.supportScope(turnId, { tenant: url.tenant || undefined }));
  const [note, setNote] = useState("");
  useEffect(() => setNote(""), [turnId]);
  const t = d.data;

  // a step in the URL ⇒ scroll to its section once the data is there (F5 lands on the same step)
  useEffect(() => {
    if (!t || !url.step) return;
    document.getElementById(STEP_TARGET[url.step])?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [t, url.step]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Đã chép mã ca — dán vào phiếu hỗ trợ.");
    } catch {
      setNote(`Trình duyệt chặn chép — chép tay: ${text}`);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <TcLink patch={{ turn: "", step: "" }} className="text-[13px] text-ink-soft underline" testid="tc-scope-back">
          ← Danh sách lượt trong ngày
        </TcLink>
      </div>
      <section className="gc-card p-4" data-testid="tc-scope-head" aria-label={`Lượt ${turnId}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[16px] font-semibold text-ink">
            Lượt <span className="font-mono text-[13px]">{turnId}</span>
          </h3>
          {t && (
            <>
              <Pill>Tenant {t.head.tenant_id}</Pill>
              <Pill>{t.head.account_label}</Pill>
              <Pill>{t.head.thread_label}</Pill>
              <Pill>{fmtTime(t.head.at)}</Pill>
              <Pill tone={scoreTone(t.score)}>bám Turn Context {fmtScore(t.score.score)}</Pill>
              <Pill>{fmtK(t.head.input_tokens)} token vào</Pill>
            </>
          )}
          <span className="ml-auto" />
          <button type="button" className={modalButton.secondary} disabled={!t} onClick={() => t && void copy(t.case_code)} data-testid="tc-scope-copy">
            Sao chép mã ca
          </button>
          {t && (
            <TcLink patch={{ tab: "support", view: "", turn: String(turnId), account: t.head.account_id, thread: t.head.thread_ref, step: "" }} className={modalButton.secondary} testid="tc-scope-to-support">
              Tra lượt (4 khối)
            </TcLink>
          )}
        </div>
        {t && (
          <p className="mt-2 text-[13px] text-ink-soft">
            Tin: <i>{t.said.content_hidden ? hiddenText : t.said.user ? `"${t.said.user}"` : "—"}</i>
          </p>
        )}
        {note && <p className="mt-1 text-[12px] break-all text-ink-soft">{note}</p>}
      </section>

      {d.error ? (
        d.error.code === "turn_context_missing" ? (
          <p className="rounded-xl bg-tile px-4 py-3 text-[13px] leading-[1.7] text-ink-soft">
            <b className="text-ink">Chẩn đoán đã hết hạn giữ.</b> {d.error.message} {d.error.hint}
          </p>
        ) : (
          <ScopeState error={d.error} loading={false} empty={null} onRetry={d.reload} />
        )
      ) : !t ? (
        <ScopeState error={null} loading empty={null} />
      ) : (
        <TurnBody t={t} turnId={turnId} url={url} setUrl={setUrl} />
      )}
    </>
  );
}

function Step({ n, step, label, title, big, k, url, setUrl }: { n: string; step: Exclude<TcStep, "">; label: string; title: string; big: string; k: string; url: TcUrl; setUrl: SetUrl }) {
  const on = url.step === step;
  return (
    <button
      type="button"
      data-testid={`tc-scope-step-${step}`}
      aria-pressed={on}
      onClick={() => {
        setUrl({ step }, "replace");
        document.getElementById(STEP_TARGET[step])?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
      className={`relative min-w-0 rounded-xl border bg-surface px-3 py-2.5 text-left ${on ? "border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]" : "border-line hover:bg-tile"}`}
    >
      <span className="block font-mono text-[11px] font-bold text-ink-soft">
        {n} {label}
      </span>
      <b className="my-0.5 block text-[13.5px] text-ink">{title}</b>
      <span className="text-[20px] font-bold text-ink">{big}</span> <span className="text-[12px] text-ink-soft">{k}</span>
      {step !== "6" && <span className="absolute top-[40%] -right-[9px] text-[14px] text-ink-soft max-[1100px]:hidden">→</span>}
    </button>
  );
}

function TurnBody({ t, turnId, url, setUrl }: { t: TcSupportScope; turnId: number; url: TcUrl; setUrl: SetUrl }) {
  const s = t.steps;
  const sc = s.scope;
  const fw = funnelWidths(sc);
  const picked = new Set(t.candidates.filter((c) => c.result === "selected" || c.result === "selected_read").map((c) => bare(c.ref)));
  const outside = new Set(s.pass_b.outside.map(bare));
  const answerBig = s.answer.route ? (s.answer.route.split(":")[0] ?? s.answer.route) : "—";
  return (
    <>
      {/* six steps */}
      <div className="grid grid-cols-6 gap-2 max-[1100px]:grid-cols-3 max-[760px]:grid-cols-2" data-testid="tc-scope-flow">
        <Step url={url} setUrl={setUrl} step="1" n="①" label="TURN CONTEXT" title="Dựng ngữ cảnh" big={String(s.turn_context.messages)} k={`tin · ${s.turn_context.sources_ok}/${s.turn_context.sources} nguồn ok · ${s.turn_context.build_ms} ms${s.turn_context.truncated ? " · đã cắt" : ""}`} />
        <Step url={url} setUrl={setUrl} step="2" n="②" label="JOURNAL" title="Tra sổ (register)" big={String(s.journal.refs)} k={`mã gặp · ${s.journal.ambiguous ? "có mơ hồ" : "0 mơ hồ"} · ${s.journal.status}${s.journal.ms !== null ? ` · ${s.journal.ms} ms` : ""}`} />
        <Step url={url} setUrl={setUrl} step="3" n="③" label="SCOPE · LƯỢT A" title="Chấm & chọn" big={sc ? `${sc.candidates} → ${sc.selected}` : "—"} k={sc ? `ứng viên → nạp · ≥ ${sc.threshold}` : "không có Scope"} />
        <Step url={url} setUrl={setUrl} step="4" n="④" label="LƯỢT B" title="Đọc sâu" big={s.pass_b.selected ? `${s.pass_b.read_selected}/${s.pass_b.selected}` : String(s.pass_b.tools)} k={s.pass_b.selected ? `mã đã chọn được đọc · ${s.pass_b.outside.length} ngoài` : `tool · ${s.pass_b.outside.length} mã ngoài`} />
        <Step url={url} setUrl={setUrl} step="5" n="⑤" label="CONTEXT NẠP" title="Vào model" big={fmtK(s.context.tc_tokens)} k={`token ngữ cảnh / ${fmtK(s.context.turn_tokens)}`} />
        <Step url={url} setUrl={setUrl} step="6" n="⑥" label="TRẢ LỜI" title="Kết quả" big={answerBig} k={`${s.answer.door_open === null ? "cổng việc nền —" : s.answer.door_open ? "cổng việc nền mở" : "cổng việc nền đóng"} · bám ${fmtScore(t.score.score)}`} />
      </div>

      {/* funnel (C6-A4) — row 1 has no cell source yet */}
      <section id="tc-scope-funnel" className="gc-card scroll-mt-4 p-4" data-testid="tc-scope-funnel">
        <h4 className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-ink-soft uppercase">Thu hẹp phạm vi của lượt này</h4>
        <FunnelRow label="1. Mọi nguồn của số (Journal)" width={0} value="—" note="số dòng sổ đọc ở site (chưa nối)" />
        <FunnelRow label="2. Trong cửa sổ lượt (tin, file, việc mở)" width={fw.candidates} value={sc ? `${sc.candidates} ứng viên` : "—"} />
        <FunnelRow label={`3. Đạt ngưỡng ≥ ${sc?.threshold ?? "—"}`} width={fw.above} value={sc ? String(sc.above) : "—"} />
        <FunnelRow label={`4. Nạp vào Turn Context (≤ ${sc?.limit ?? "—"})`} width={fw.selected} value={sc ? `${sc.selected} nguồn chính` : "—"} last />
        <div className="mt-2 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          <Kv k="① Turn Context">
            {s.turn_context.messages} tin · {s.turn_context.build_ms} ms · {s.turn_context.valid ? <Badge tone="green">XML hợp lệ</Badge> : <Badge tone="red">XML không hợp lệ</Badge>} {s.turn_context.truncated ? <Badge tone="amber">đã cắt</Badge> : null}
          </Kv>
          <Kv k="② Journal (register)">
            {s.journal.refs} mã · {s.journal.status === "ok" ? <Badge tone="green">ok</Badge> : s.journal.status === "unavailable" ? <Badge tone="amber">không đọc được</Badge> : <Badge tone="gray">{s.journal.status}</Badge>} {s.journal.ambiguous ? <Badge tone="amber">khớp nhiều dòng sổ</Badge> : null}
          </Kv>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr]">
        <section id="tc-scope-candidates" className="gc-card min-w-0 scroll-mt-4 p-4" data-testid="tc-scope-candidates">
          <h4 className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-ink-soft uppercase">
            ③ Ứng viên và điểm (scope-resolver@1)
            {sc && <span className="ml-1 font-normal tracking-normal normal-case"> — ý định {sc.intent} · ngưỡng {sc.threshold} · tối đa {sc.limit}</span>}
          </h4>
          {!sc || !t.candidates.length ? (
            <ScopeState error={null} loading={false} empty={<>Lượt này không có ứng viên (khách, hoặc tin không nhắc file / mã / việc). Không có Scope là đúng.</>} />
          ) : (
            <Candidates rows={t.candidates} />
          )}
        </section>

        <section id="tc-scope-reads" className="gc-card min-w-0 scroll-mt-4 p-4" data-testid="tc-scope-reads">
          <h4 className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-ink-soft uppercase">④ Lượt B — đã đọc gì, ở đâu</h4>
          {!t.reads.length ? (
            <ScopeState error={null} loading={false} empty={<>Lượt B không gọi tool nào.</>} />
          ) : (
            <div>
              {t.reads.map((r, i) => (
                <div key={`${r.name}-${i}`} className="grid grid-cols-[28px_150px_1fr_auto_44px] items-center gap-2 border-b border-line py-1.5 text-[12.5px] last:border-0 max-[760px]:flex max-[760px]:flex-wrap">
                  <AgentAvatar role={sourceWorker(r.source)} size={24} title={`${agentName(sourceWorker(r.source))} · ${SOURCE_LABEL[r.source] ?? r.source}`} />
                  <span className="min-w-0 truncate">
                    <b className="font-mono text-[12px]">{r.name}</b>
                    <span className="block text-[11px] text-ink-soft">
                      {SOURCE_LABEL[r.source] ?? r.source}
                      {r.by === "router" ? " · cell" : ""}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {r.refs.length ? (
                      r.refs.map((rf) => (
                        <Chip key={rf} tone={picked.has(bare(rf)) ? "hit" : outside.has(bare(rf)) ? "bad" : "plain"} title={picked.has(bare(rf)) ? "mã đã chọn" : outside.has(bare(rf)) ? "mã ngoài danh sách" : undefined}>
                          {rf}
                        </Chip>
                      ))
                    ) : (
                      <span className="text-ink-soft">không nêu mã</span>
                    )}
                  </span>
                  {r.ok ? <Badge tone="green">ok</Badge> : <Badge tone="red">lỗi</Badge>}
                  <span className="font-mono text-[11px] text-ink-soft" title="agent_steps chưa ghi thời gian từng tool">
                    {r.ms === null ? "—" : `${r.ms} ms`}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2">
            <Kv k="Đọc đúng mã đã chọn">
              {s.pass_b.selected ? (
                <Pill tone={s.pass_b.read_selected === s.pass_b.selected ? "ok" : "warn"}>
                  {s.pass_b.read_selected}/{s.pass_b.selected}
                </Pill>
              ) : (
                <span className="text-ink-soft">— (không có mã chọn)</span>
              )}
            </Kv>
            <Kv k="Mã ngoài danh sách">
              {s.pass_b.outside.length ? (
                <span className="flex flex-wrap justify-end gap-1">
                  {s.pass_b.outside.map((r) => (
                    <Chip key={r} tone="bad">
                      {r}
                    </Chip>
                  ))}
                </span>
              ) : (
                "0"
              )}
            </Kv>
            <Kv k="Mã chọn chưa đọc">
              {s.pass_b.unread.length ? (
                <span className="flex flex-wrap justify-end gap-1">
                  {s.pass_b.unread.map((r) => (
                    <Chip key={r} tone="on">
                      {r}
                    </Chip>
                  ))}
                </span>
              ) : (
                "—"
              )}
            </Kv>
          </div>
          <p className="mt-2 text-[11.5px] text-ink-soft">Nguồn theo tên tool (Vault · Sheet · Journal · KG), không đoán từ kết quả. Thời gian từng tool chưa được ghi ⇒ "—".</p>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section id="tc-scope-tokens" className="gc-card min-w-0 scroll-mt-4 p-4" data-testid="tc-scope-tokens">
          <h4 className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-ink-soft uppercase">⑤ Context nạp vào model — ngân sách token</h4>
          <TokenBar t={t} />
        </section>
        <section id="tc-scope-xml" className="gc-card min-w-0 scroll-mt-4 p-4" data-testid="tc-scope-xml">
          <h4 className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-ink-soft uppercase">
            XML <code className="normal-case">&lt;Scope&gt;</code> lúc dựng (ảnh chụp đã che)
          </h4>
          <ScopeXml xml={t.scope_xml} turnId={turnId} />
        </section>
      </div>

      <section id="tc-scope-answer" className="scroll-mt-4" data-testid="tc-scope-answer">
        <Block title="⑥ Trả lời">
          <Kv k="Đường đi">
            <RouteChip route={s.answer.route} />
          </Kv>
          <Kv k="Turn Context chọn đường">{s.answer.tc_route ?? "—"}</Kv>
          <Kv k="Cổng việc nền">{s.answer.door_open === null ? "—" : s.answer.door_open ? "mở" : "đóng"}</Kv>
          <Kv k="Chấm (tc-adherence@1)">
            <Pill tone={scoreTone(t.score)}>
              {fmtScore(t.score.score)} · {t.score.pass} đạt · {t.score.fail} trượt
            </Pill>
          </Kv>
          {t.score.fail_codes.length > 0 && <Kv k="Mã trượt">{<span className="font-mono text-[11px]">{t.score.fail_codes.join(" · ")}</span>}</Kv>}
          <Kv k="Mã ca">{<span className="font-mono text-[11px] break-all">{t.case_code}</span>}</Kv>
        </Block>
      </section>
    </>
  );
}

function FunnelRow({ label, width, value, note, last }: { label: string; width: number; value: string; note?: string; last?: boolean }) {
  return (
    <div className="my-1.5 grid grid-cols-[230px_1fr_110px] items-center gap-2.5 text-[13px] max-[760px]:grid-cols-[120px_1fr_80px]">
      <span>
        {label}
        {note && <span className="block text-[11px] text-ink-soft">{note}</span>}
      </span>
      <span className="h-2.5 overflow-hidden rounded-full bg-canvas">
        <i className={`block h-full ${last ? "bg-brand-500" : "bg-ink-soft"}`} style={{ width: `${width}%` }} />
      </span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

function Parts({ parts }: { parts: TcScopeCandidate["parts"] }) {
  if (!parts) return <span className="text-[11px] text-ink-soft" title="lượt dựng trước khi có diag.scope.top[].parts">—</span>;
  const h = partHeights(parts);
  return (
    <span className="flex h-[22px] items-end gap-0.5" aria-label="năm phần điểm">
      {SCOPE_PARTS.map((p, i) => (
        <span key={p.id} className="relative h-[22px] w-[9px] rounded-sm bg-line" title={`${p.label} (trọng số ${p.weight}) · ${parts[i]}`}>
          <i className="absolute right-0 bottom-0 left-0 rounded-sm bg-ink" style={{ height: `${h[i]}px` }} />
        </span>
      ))}
    </span>
  );
}

function Candidates({ rows }: { rows: TcScopeCandidate[] }) {
  const [all, setAll] = useState(false);
  const nonBelow = rows.filter((r) => r.result !== "below");
  const below = rows.filter((r) => r.result === "below");
  const shown = all ? rows : [...nonBelow, ...below.slice(0, 1)];
  const hiddenCount = rows.length - shown.length;
  return (
    <>
      <div className="overflow-x-auto max-[760px]:hidden">
        <table className="w-full text-left text-[12.5px]">
          <thead className="text-[12px] text-ink-soft">
            <tr>
              {["Mã", "Loại", "5 phần", "Điểm", "Lý do (mã đóng)", "Kết quả"].map((h) => (
                <th key={h} className="border-b border-line px-1.5 py-1.5 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((c) => {
              const sel = c.result === "selected" || c.result === "selected_read";
              return (
                <tr key={c.ref}>
                  <td className={`px-1.5 py-1.5 ${sel ? "shadow-[inset_3px_0_0_var(--color-ink)]" : ""}`}>
                    <Chip tone={chipTone(c.result)} title={c.why.join(" ")}>
                      {c.ref}
                    </Chip>
                  </td>
                  <td className="px-1.5 py-1.5">{c.kind}</td>
                  <td className="px-1.5 py-1.5">
                    <Parts parts={c.parts} />
                  </td>
                  <td className="px-1.5 py-1.5">{sel ? <b>{c.score}</b> : c.score}</td>
                  <td className="px-1.5 py-1.5 font-mono text-[11px] text-ink-soft">{c.why.join(" ") || "—"}</td>
                  <td className="px-1.5 py-1.5 whitespace-nowrap">{RESULT_LABEL[c.result]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 min-[761px]:hidden">
        {shown.map((c) => (
          <div key={c.ref} className="rounded-xl border border-line p-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={chipTone(c.result)}>
                {c.ref} {c.score}
              </Chip>
              <span className="text-ink-soft">{c.kind}</span>
              <Parts parts={c.parts} />
            </div>
            <p className="mt-1 font-mono text-[11px] text-ink-soft">{c.why.join(" ") || "—"}</p>
            <p className="mt-0.5 text-[12px]">{RESULT_LABEL[c.result]}</p>
          </div>
        ))}
      </div>
      {(hiddenCount > 0 || all) && below.length > 1 && (
        <p className="mt-1 text-[12px] text-ink-soft">
          {all ? "" : `+ ${hiddenCount} ứng viên dưới ngưỡng · `}
          <button type="button" className="text-brand-600 underline" onClick={() => setAll((x) => !x)}>
            {all ? "Thu gọn" : "Hiện tất cả"}
          </button>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-3 text-[12px] text-ink-soft">
        <span>
          <i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-brand-500 align-[-1px]" />
          nạp + lượt B đã đọc
        </span>
        <span>
          <i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-ink align-[-1px]" />
          nạp, chưa đọc
        </span>
        <span>
          <i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-line bg-surface align-[-1px]" />
          không nạp
        </span>
        <span>Cột 5 phần: {SCOPE_PARTS.map((p) => `${p.label} ${p.weight}`).join(" · ")}</span>
      </div>
    </>
  );
}

function TokenBar({ t }: { t: TcSupportScope }) {
  const segs = tokenSegments(t.tokens);
  const c = t.steps.context;
  return (
    <>
      {segs.length ? (
        <>
          <div className="my-2 flex h-4 overflow-hidden rounded-md" aria-label="token theo khối">
            {segs.map((s) => (
              <span key={s.id} className={`block ${s.cls}`} style={{ width: `${s.pct}%` }} title={`${s.label} ${fmtK(s.value)}`} />
            ))}
          </div>
          <div className="flex flex-wrap gap-3 text-[12px] text-ink-soft">
            {segs.map((s) => (
              <span key={s.id}>
                <i className={`mr-1 inline-block h-2.5 w-2.5 rounded-sm align-[-1px] ${s.cls}`} />
                {s.label} {fmtK(s.value)}
              </span>
            ))}
          </div>
        </>
      ) : (
        <p className="rounded-lg bg-tile px-3 py-2 text-[12px] text-ink-soft">Lượt này chưa có số token theo khối (dựng trước khi cell ghi diag.block_tokens).</p>
      )}
      <div className="mt-2">
        <Kv k="Turn Context (ước tính)">
          {fmtK(t.tokens?.total ?? c.tc_tokens)} token {t.steps.turn_context.truncated ? <Badge tone="amber">đã cắt tin cũ</Badge> : null}
        </Kv>
        <Kv k="Toàn lượt (thực)">{fmtK(c.turn_tokens)} token vào</Kv>
      </div>
    </>
  );
}

/** the <Scope> element with its open / close tags in red; nothing kept ⇒ the same "Tái dựng" as Tra lượt */
function ScopeXml({ xml, turnId }: { xml: string; turnId: number }) {
  const [rebuilt, setRebuilt] = useState<{ busy: boolean; r: TcRebuild | null; e: TcError | null } | null>(null);
  useEffect(() => setRebuilt(null), [turnId]);
  async function rebuild() {
    setRebuilt({ busy: true, r: null, e: null });
    try {
      setRebuilt({ busy: false, r: await tcApi.preview({ turnDbId: turnId }), e: null });
    } catch (e) {
      setRebuilt({ busy: false, r: null, e: tcErrorOf(e) });
    }
  }
  if (xml) return <XmlPre xml={xml} />;
  const again = rebuilt?.r ? scopeXmlOf(rebuilt.r.xml_redacted) : "";
  return (
    <>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-700">Không còn ảnh chụp XML của lượt này (chỉ có khi bật giữ ảnh chụp). "Tái dựng" dùng dữ liệu hôm nay, có thể khác lúc lượt chạy.</p>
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
          {again ? <XmlPre xml={again} /> : <p className="mt-1 text-[12px] text-ink-soft">XML tái dựng không có &lt;Scope&gt; (hôm nay không có ứng viên).</p>}
        </>
      )}
    </>
  );
}

function XmlPre({ xml }: { xml: string }) {
  let inOpen = false;
  return (
    <pre className="max-h-[220px] overflow-auto rounded-xl border border-line bg-canvas p-2.5 font-mono text-[11.5px] leading-[1.5] whitespace-pre-wrap break-all text-ink">
      {xml.split("\n").map((line, i) => {
        const open = line.includes("<Scope");
        const tag = open || inOpen || line.includes("</Scope>");
        if (open) inOpen = !line.includes(">");
        else if (inOpen && line.includes(">")) inOpen = false;
        return (
          <span key={i} className={tag ? "font-bold text-brand-500" : ""}>
            {line}
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

// ---------- ② one day ----------
function DayView({ url, setUrl, scope }: { url: TcUrl; setUrl: SetUrl; scope: TcScope | null }) {
  const today = todayLocal();
  const date = url.date || today;
  const d = useLoad<TcSupportScopeDay>(`${url.tenant}|${url.account}|${date}`, true, () => tcApi.supportScopeDay({ tenant: url.tenant || undefined, account: url.account || undefined, date }));
  const tenant = scope?.tenants.find((t) => String(t.tenant_id) === url.tenant) ?? null;
  const accounts = tenant ? tenant.accounts : (scope?.tenants.flatMap((t) => t.accounts) ?? []);
  const data = d.data;
  const rows = data ? dayRows(data.items, url.lech) : [];
  const open = (id: number) => setUrl({ turn: String(id), step: "" }, "push");
  const sm = data?.summary;
  return (
    <>
      <div className="gc-card p-4" data-testid="tc-scope-day-filter">
        <div className="flex flex-wrap items-end gap-3">
          <Label text="Doanh nghiệp (tenant)">
            <TenantSelect url={url} setUrl={setUrl} scope={scope} extra={{ account: "" }} />
          </Label>
          <Label text="Số Zalo">
            <SelectMenu size="md" ariaLabel="Số Zalo" value={url.account} disabled={!scope} onChange={(v) => setUrl({ account: v })} options={[{ value: "", label: "Tất cả số" }, ...accounts.map((a) => ({ value: a.account_id, label: a.label }))]} />
          </Label>
          <Label text="Ngày" htmlFor="tc-scope-date">
            <input id="tc-scope-date" type="date" className="gc-input w-full" value={date} max={today} onChange={(e) => setUrl({ date: e.target.value === today ? "" : e.target.value })} />
          </Label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-soft">
          <input type="checkbox" checked={url.lech} onChange={(e) => setUrl({ lech: e.target.checked })} data-testid="tc-scope-lech" />
          Chỉ lượt lệch (lượt B đọc mã ngoài danh sách đã chọn)
        </label>
        {sm && (
          <div className="mt-3 flex flex-wrap gap-2" data-testid="tc-scope-day-summary">
            <Pill tone={sm.read_selected_rate === null ? undefined : sm.read_selected_rate >= 0.9 ? "ok" : "warn"}>đọc đúng mã chọn {fmtRate(sm.read_selected_rate)}</Pill>
            <Pill>
              TB {sm.avg_candidates === null ? "—" : sm.avg_candidates.toLocaleString("vi-VN")} ứng viên → {sm.avg_selected === null ? "—" : sm.avg_selected.toLocaleString("vi-VN")} nạp
            </Pill>
            <Pill>
              {sm.with_scope}/{sm.turns} lượt có Scope
            </Pill>
            <Pill tone={sm.outside_turns ? "bad" : undefined}>{sm.outside_turns} lượt lệch</Pill>
          </div>
        )}
      </div>

      <section className="gc-card p-4" data-testid="tc-scope-day">
        <h3 className="mb-3 text-[16px] font-semibold text-ink">Tra phạm vi — {date.split("-").reverse().join("/")}</h3>
        {!data || !rows.length ? (
          <ScopeState
            error={d.error}
            loading={!data && !d.error}
            onRetry={d.reload}
            empty={
              url.lech && data?.items.length ? (
                <>Không có lượt lệch trong ngày — mọi lượt B đọc trong danh sách đã chọn.</>
              ) : (
                <>
                  Không có lượt nào mang Turn Context trong ngày này.
                  {data && <span className="mt-1 block text-[12px]">Chẩn đoán giữ {data.retention_h} giờ; lượt cũ hơn đã dọn.</span>}
                </>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto max-[760px]:hidden">
              <table className="w-full text-left text-[12.5px]">
                <thead className="text-[12px] text-ink-soft">
                  <tr>
                    {["Lượt", "Giờ", "Số", "Ý định", "Ứng viên → nạp", "Lượt B đọc", "Mã ngoài danh sách", "Context / toàn lượt", "Bám TC"].map((h) => (
                      <th key={h} className="border-b border-line px-1.5 py-1.5 font-medium whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => (
                    <tr key={r.turn_id} onClick={() => open(r.turn_id)} className="cursor-pointer hover:bg-tile">
                      <td className="px-1.5 py-1.5 font-mono text-[12px] font-semibold">{r.turn_id}</td>
                      <td className="px-1.5 py-1.5 whitespace-nowrap text-ink-soft">{fmtTime(r.at)}</td>
                      <td className="px-1.5 py-1.5">{r.account_label}</td>
                      <td className="px-1.5 py-1.5">{r.intent ?? "—"}</td>
                      <td className="px-1.5 py-1.5 whitespace-nowrap">
                        {r.candidates > 0 && <span className="mr-1 inline-block h-2 rounded-full bg-ink align-middle" style={{ width: `${Math.min(64, r.candidates * 6)}px` }} />}
                        {r.candidates} → {r.selected}
                      </td>
                      <td className="px-1.5 py-1.5">{r.selected ? `${r.read_selected}/${r.selected}` : "—"}</td>
                      <td className="px-1.5 py-1.5">{r.outside > 0 ? <Pill tone="bad">{r.outside}</Pill> : r.selected ? "0" : "—"}</td>
                      <td className="px-1.5 py-1.5 whitespace-nowrap">
                        {fmtK(r.tc_tokens)} / {fmtK(r.turn_tokens)}
                      </td>
                      <td className="px-1.5 py-1.5">
                        <Pill tone={r.score === null ? undefined : r.score >= 1 ? "ok" : "warn"}>{r.score === null ? "n/a" : fmtScore(r.score)}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 min-[761px]:hidden">
              {rows.map((r) => (
                <button key={r.turn_id} type="button" onClick={() => open(r.turn_id)} className="w-full rounded-xl border border-line bg-surface p-3 text-left text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-mono">{r.turn_id}</b>
                    <span className="text-ink-soft">{fmtTime(r.at)}</span>
                    {r.outside > 0 && <Pill tone="bad">{r.outside} ngoài</Pill>}
                  </div>
                  <div className="mt-1 text-ink-soft">
                    {r.account_label} · {r.intent ?? "—"} · {r.candidates} → {r.selected} · {fmtK(r.tc_tokens)} / {fmtK(r.turn_tokens)}
                  </div>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-ink-soft">
              {rows.length} lượt{data.scan_capped ? ` · đã đọc ${data.scanned} lượt mới nhất của ngày` : ""}. Bấm một lượt để mở sáu bước.
            </p>
          </>
        )}
      </section>
    </>
  );
}
