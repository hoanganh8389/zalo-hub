/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C1/C3/C4 (doc 30, mockup PHASE-0.132-turn-context-mockup.html) — the `context` group of the Cấu hình page:
// filter ① (tenant → số → cuộc trò chuyện → thời gian), counters ②, tabs Cấu hình · Inspector · Kiểm thử. Every choice lives in the URL (R-ROUTE): a tab or a turn pushes
// history, a filter replaces it. No new page, no new route of the SPA: /tuning/context?tab=…&tenant=…&account=…&thread=…&turn=….
import { useCallback, useEffect, useState } from "react";
import { tcApi, tcErrorOf, type TcError, type TcRebuild, type TcScope, type TcTurns } from "../turn-context-api";
import { SelectMenu } from "../shared/select-menu";
import { TurnContextConfigTab } from "./turn-context-config-tab";
import { TurnContextInspectorTab } from "./turn-context-inspector-tab";
import { TurnContextTestsTab } from "./turn-context-tests-tab";
import { TurnContextSupportTab } from "./turn-context-support-tab"; // [2026-10-24 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — tab "Tra lượt" (doc 35)
import { TurnContextScopeTab } from "./turn-context-scope-tab"; // [2026-10-25 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — tab "Tra phạm vi" (doc 50 §9)
import { periodFrom, useTcUrl, type TcTab } from "./turn-context-shared";

const PAGE = 25;
const TAB_LABEL: { id: TcTab; label: string; testid: string }[] = [
  { id: "config", label: "Cấu hình", testid: "tc-tab-config" },
  { id: "inspector", label: "Inspector", testid: "tc-tab-inspector" },
  { id: "tests", label: "Kiểm thử Small Win", testid: "tc-tab-tests" },
  { id: "support", label: "Tra lượt", testid: "tc-tab-support" }, // [2026-10-24 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — support trace (doc 35)
  { id: "scope", label: "Tra phạm vi", testid: "tc-tab-scope" }, // [2026-10-25 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — one turn TC ⇒ Journal ⇒ Scope ⇒ pass B ⇒ Context
];

export function TurnContextPanel({ others }: { others?: React.ReactNode }) {
  const [url, setUrl] = useTcUrl();
  const [scope, setScope] = useState<TcScope | null>(null);
  const [scopeErr, setScopeErr] = useState<TcError | null>(null);
  const [turns, setTurns] = useState<TcTurns | null>(null);
  const [turnsErr, setTurnsErr] = useState<TcError | null>(null);
  const [preview, setPreview] = useState<{ busy: boolean; result: TcRebuild | null; error: TcError | null } | null>(null);

  useEffect(() => {
    tcApi
      .scope()
      .then(setScope)
      .catch((e) => setScopeErr(tcErrorOf(e)));
  }, []);

  // [2026-10-25 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — "Tra phạm vi" has its own filters and routes too: no page filter, no turns list behind it
  const support = url.tab === "support" || url.tab === "scope";
  const loadTurns = useCallback(() => {
    // [2026-10-24 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — the support tab reads its own routes; no turns list behind it
    if (support) return;
    setTurns(null);
    setTurnsErr(null);
    tcApi
      .turns({ tenant: url.tenant || undefined, account: url.account || undefined, thread: url.thread || undefined, from: periodFrom(url.period), limit: PAGE, offset: url.page * PAGE })
      .then(setTurns)
      .catch((e) => setTurnsErr(tcErrorOf(e)));
  }, [support, url.tenant, url.account, url.thread, url.period, url.page]);
  useEffect(loadTurns, [loadTurns]);

  const tenant = scope?.tenants.find((t) => String(t.tenant_id) === url.tenant) ?? null;
  const accounts = tenant ? tenant.accounts : (scope?.tenants.flatMap((t) => t.accounts) ?? []);

  async function runPreview() {
    if (!url.account || !url.thread) return;
    const tenantId = scope?.tenants.find((t) => t.accounts.some((a) => a.account_id === url.account))?.tenant_id;
    if (tenantId === undefined) return;
    setUrl({ tab: "inspector" }, "push");
    setPreview({ busy: true, result: null, error: null });
    try {
      setPreview({ busy: false, result: await tcApi.preview({ tenantId, accountId: url.account, threadId: url.thread }), error: null });
    } catch (e) {
      setPreview({ busy: false, result: null, error: tcErrorOf(e) });
    }
  }

  const c = turns?.counters;
  return (
    <div className="min-w-0 flex-1 space-y-4">
      <div className="rounded-2xl border border-line bg-surface/95 p-5">
        <h2 className="text-[19px] font-semibold text-ink">Ngữ cảnh &amp; Trí nhớ</h2>
        <p className="mt-1 text-[13px] leading-[1.7] text-ink-soft">Turn Context của từng doanh nghiệp, từng số Zalo — để trợ lý nhớ đúng việc, đúng file, đúng người.</p>

        {/* ① filter — tenant → số → cuộc trò chuyện → thời gian, all in the URL */}
        {/* [2026-10-24 05:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 — hidden on "Tra lượt": that tab has its own search bar (tenant · số / tên · giờ) */}
        {!support && (
        <>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Doanh nghiệp (tenant)">
            <SelectMenu
              size="md"
              ariaLabel="Doanh nghiệp"
              value={url.tenant}
              disabled={!scope}
              onChange={(v) => setUrl({ tenant: v, account: "", thread: "", turn: "", page: 0, scope: "default" })}
              options={[{ value: "", label: "Tất cả doanh nghiệp" }, ...(scope?.tenants ?? []).map((t) => ({ value: String(t.tenant_id), label: t.label }))]}
            />
          </Field>
          <Field label="Số Zalo">
            <SelectMenu
              size="md"
              ariaLabel="Số Zalo"
              value={url.account}
              disabled={!scope}
              onChange={(v) => setUrl({ account: v, thread: "", turn: "", page: 0, ...(v ? {} : { scope: "default" as const }) })}
              options={[{ value: "", label: "Tất cả số" }, ...accounts.map((a) => ({ value: a.account_id, label: a.label }))]}
            />
          </Field>
          <Field label="Cuộc trò chuyện">
            <SelectMenu
              size="md"
              ariaLabel="Cuộc trò chuyện"
              value={url.thread}
              disabled={!url.account}
              onChange={(v) => setUrl({ thread: v, turn: "", page: 0 })}
              options={[{ value: "", label: url.account ? "Tất cả" : "Chọn số trước" }, ...(url.account ? (turns?.threads ?? []) : []).map((t) => ({ value: t.thread_id, label: `${t.label} · ${t.turns} lượt` })), ...(url.thread && !turns?.threads.some((t) => t.thread_id === url.thread) ? [{ value: url.thread, label: url.thread.slice(-6) }] : [])]}
            />
          </Field>
          <Field label="Thời gian">
            <SelectMenu
              size="md"
              ariaLabel="Thời gian"
              value={url.period}
              onChange={(v) => setUrl({ period: v as typeof url.period, page: 0 })}
              options={[
                { value: "all", label: "Trong thời gian giữ" },
                { value: "24h", label: "24 giờ qua" },
                { value: "7d", label: "7 ngày" },
              ]}
            />
          </Field>
        </div>
        {scopeErr && <p className="mt-2 text-[12px] text-red-700">{scopeErr.message} {scopeErr.hint}</p>}

        {/* ② counters */}
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat value={c ? String(c.turns) : "…"} label="Turn Context trong bộ lọc" />
          <Stat value={c ? String(c.jobs_latest) : "…"} label={c && c.jobs_incomplete ? `Việc đang chạy (lượt mới nhất) · ${c.jobs_incomplete} lượt chưa kiểm được` : "Việc đang chạy (lượt mới nhất)"} />
          <Stat value={c ? `${c.direct}/${c.turns}` : "…"} label="Lượt đi thẳng một tool" />
          <Stat value={c ? String(c.file_content_bytes) : "0"} label="Byte nội dung file trong XML (bất biến)" locked />
        </div>
        </>
        )}

        <div className="mt-5 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
          {TAB_LABEL.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-testid={t.testid}
              aria-selected={url.tab === t.id}
              onClick={() => setUrl({ tab: t.id }, "push")}
              className={`-mb-px border-b-2 px-3 py-2 text-[14px] whitespace-nowrap ${url.tab === t.id ? "border-brand-500 font-semibold text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {url.tab === "config" && <TurnContextConfigTab url={url} setUrl={setUrl} onPreview={() => void runPreview()} others={others} />}
      {url.tab === "inspector" && <TurnContextInspectorTab url={url} setUrl={setUrl} turns={turns} turnsErr={turnsErr} onReload={loadTurns} preview={preview} />}
      {url.tab === "tests" && <TurnContextTestsTab />}
      {url.tab === "support" && <TurnContextSupportTab url={url} setUrl={setUrl} scope={scope} scopeErr={scopeErr} />}
      {/* [2026-10-25 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — tab "Tra phạm vi" */}
      {url.tab === "scope" && <TurnContextScopeTab url={url} setUrl={setUrl} scope={scope} scopeErr={scopeErr} />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[12px] font-medium text-ink-soft">{label}</div>
      {children}
    </div>
  );
}

function Stat({ value, label, locked }: { value: string; label: string; locked?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${locked ? "border-brand-100 bg-brand-50/50" : "border-line bg-tile/50"}`}>
      <div className={`text-[22px] font-semibold leading-none ${locked ? "text-brand-600" : "text-ink"}`}>{value}</div>
      <div className="mt-1.5 text-[12px] leading-[1.4] text-ink-soft">{label}</div>
    </div>
  );
}
