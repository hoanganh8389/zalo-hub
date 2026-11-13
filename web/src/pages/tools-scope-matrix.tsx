// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 A1–A9 — trang Tools theo phạm vi: tab Zalo / Kênh khác, cột Chủ · Khách · Nhóm,
// Quản lý nhóm + Trợ lý nhóm tách riêng; bấm ô chỉ đánh dấu, lưu qua sheet (R-CONFIG-MATRIX, R-SETTINGS-4L). Mockup: docs/phases/PHASE-001-CELL-DIEU-PHOI-GON/mockups/.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { ToolCatalogItem } from "../dashboard-api-client";
import { foldForSearch } from "../shared/fold-for-search";
import { Badge, ToggleKnob } from "../shared/ui-bits";
import { modalButton, ToolModalShell } from "./tool-settings-modal-shell";
import type { ScopeFrame } from "./tools-scope-model";
import { applyChanges, cellOf, isOff, normalizeTab, riskyTurnOn, rowMatches, sectionsOf, TABS, type CtxId, type Filter } from "./tools-matrix-model";

const RISK_TONE: Record<string, "green" | "blue" | "amber" | "red"> = { R0: "green", R1: "blue", R2: "amber", R3: "red" };
const FILTERS: { id: Filter; label: string }[] = [
  { id: "on", label: "Đang bật" },
  { id: "off", label: "Đã tắt" },
  { id: "locked", label: "Khoá / chưa dùng được" },
];

export function ToolsScopeMatrix({
  tools,
  disabledTools,
  frame,
  accountLabel,
  agentOff,
  onSave,
  renderRow,
}: {
  tools: ToolCatalogItem[];
  disabledTools: string[];
  frame: ScopeFrame | null;
  accountLabel: string;
  /** tool agent của số đã tắt (lớp agent thắng công tắc ở đây) */
  agentOff: ReadonlySet<string>;
  onSave: (next: string[]) => Promise<void>;
  /** nhãn phụ + nút Settings của một dòng (giữ nguyên từ trang cũ) */
  renderRow: (tool: ToolCatalogItem) => { badges: ReactNode; actions: ReactNode; title?: ReactNode; below?: ReactNode };
}) {
  const [sp, setSp] = useSearchParams();
  const tab = normalizeTab(sp.get("tab"));
  const q = sp.get("q") ?? "";
  const filters = useMemo(() => new Set((sp.get("f") ?? "").split(",").filter((x): x is Filter => FILTERS.some((f) => f.id === x))), [sp]);
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: k !== "tab" });
  };
  const [dirty, setDirty] = useState<Map<string, boolean>>(new Map());
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [mobileCol, setMobileCol] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // đổi số ⇒ bỏ các ô đã đánh dấu của số cũ
  useEffect(() => setDirty(new Map()), [accountLabel]);
  useEffect(() => setMobileCol(0), [tab]);

  const cols = TABS.find((t) => t.id === tab)!.cols;
  const sections = sectionsOf(tools, tab, frame);
  const toolByKey = new Map(tools.map((t) => [t.key, t]));
  const onAt = (key: string, ctx: CtxId) => {
    const d = dirty.get(`${key}|${ctx}`);
    return d ?? !isOff(disabledTools, key, ctx);
  };
  const flip = (key: string, ctx: CtxId) => {
    const id = `${key}|${ctx}`;
    const orig = !isOff(disabledTools, key, ctx);
    const next = new Map(dirty);
    const now = !(next.get(id) ?? orig);
    if (now === orig) next.delete(id);
    else next.set(id, now);
    setDirty(next);
  };
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await onSave(applyChanges(disabledTools, dirty, tools));
      setDirty(new Map());
      setSheet(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const colHide = (i: number) => (i === mobileCol ? "" : "max-sm:hidden");

  return (
    <div data-testid="tools-scope-matrix" data-tab={tab}>
      <div className="mb-3 flex gap-1 border-b border-line" role="tablist" aria-label="Kênh">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setParam("tab", t.id === "zalo" ? "" : t.id)}
            className={`-mb-px border-b-2 px-3.5 py-2.5 text-[14px] font-semibold ${tab === t.id ? "border-brand-500 text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}
          >
            {t.label} <span className="text-[12px] font-normal text-ink-soft">· {t.note}</span>
          </button>
        ))}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setParam("q", e.target.value)}
          placeholder="Tìm công cụ…"
          aria-label="Tìm công cụ"
          className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] sm:w-60"
        />
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filters.has(f.id)}
            onClick={() => {
              const n = new Set(filters);
              if (n.has(f.id)) n.delete(f.id);
              else n.add(f.id);
              setParam("f", [...n].join(","));
            }}
            className={`rounded-full border px-3 py-1 text-[12.5px] ${filters.has(f.id) ? "border-ink bg-ink text-white" : "border-line text-ink-soft hover:bg-tile"}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {cols.length > 1 && (
        <div className="mb-2 inline-flex rounded-xl border border-line p-0.5 text-[13px] sm:hidden" role="tablist" aria-label="Chọn cột">
          {cols.map((c, i) => (
            <button key={c.id} type="button" role="tab" aria-selected={i === mobileCol} onClick={() => setMobileCol(i)} className={`rounded-lg px-3 py-1.5 ${i === mobileCol ? "bg-ink text-white" : "text-ink-soft"}`}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      <p className="mb-3 text-[12px] text-ink-soft">
        Bật / tắt theo kênh và theo người đang nói chuyện. 🔒 = khoá có lý do · — = không áp dụng ở phạm vi này · viền xanh = đã đổi, chưa lưu. Công cụ tắt ở một ô thì model không thấy nó trong lượt đó.
      </p>

      <div className="gc-card max-h-[70vh] overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 border-b border-line bg-tile px-4 py-2 text-left font-semibold text-ink-soft">Công cụ</th>
              <th className="sticky top-0 z-20 border-b border-line bg-tile px-2 py-2 text-left font-semibold text-ink-soft max-sm:hidden">Bậc</th>
              {cols.map((c, i) => (
                <th key={c.id} className={`sticky top-0 z-20 w-32 border-b border-line bg-tile px-2 py-2 text-center font-semibold text-ink-soft ${colHide(i)}`}>
                  {c.label}
                  <div className="text-[11px] font-normal">{c.note}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => {
              const rows = s.items.filter((t) => rowMatches(t, tab, disabledTools, q, filters, foldForSearch));
              if (!rows.length) return null;
              const isClosed = closed.has(s.id);
              return [
                <tr key={`g-${s.id}`} data-section={s.id}>
                  <td colSpan={2 + cols.length} className={`sticky left-0 border-b border-line px-4 py-2 font-semibold ${s.special ? "bg-indigo-50" : "bg-tile/60"}`}>
                    <button
                      type="button"
                      onClick={() => {
                        const n = new Set(closed);
                        if (n.has(s.id)) n.delete(s.id);
                        else n.add(s.id);
                        setClosed(n);
                      }}
                      aria-expanded={!isClosed}
                      className="text-left"
                    >
                      {isClosed ? "▸" : "▾"} {s.label} <span className="text-[12px] font-normal text-ink-soft">· {rows.length} công cụ{s.note ? ` · ${s.note}` : ""}</span>
                    </button>
                  </td>
                </tr>,
                ...(isClosed
                  ? []
                  : rows.map((t) => {
                      const tool = toolByKey.get(t.key)!;
                      const r = renderRow(tool);
                      return (
                        <tr key={t.key} data-tool={t.key}>
                          <td className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {r.title ?? <span className="font-medium text-ink">{tool.label}</span>}
                              <code className="rounded bg-tile px-1.5 py-0.5 text-[11px] text-ink-soft">{tool.key}</code>
                              {r.badges}
                              {!tool.available && <Badge tone="amber">Chưa dùng được</Badge>}
                              {agentOff.has(tool.key) && <Badge tone="amber">Agent đang tắt</Badge>}
                              {r.actions}
                            </div>
                            {r.below}
                            {!tool.available && tool.unavailableHint && <p className="mt-0.5 text-[12px] text-amber-700">{tool.unavailableHint}</p>}
                          </td>
                          <td className="border-b border-line px-2 py-2.5 max-sm:hidden">{tool.risk ? <Badge tone={RISK_TONE[tool.risk] ?? "gray"} dot={false}>{tool.risk}</Badge> : null}</td>
                          {cols.map((c, i) => {
                            const cell = cellOf(tool, c.id);
                            const d = dirty.has(`${t.key}|${c.id}`);
                            return (
                              <td key={c.id} className={`border-b border-line px-2 py-2.5 text-center ${colHide(i)}`} data-ctx={c.id} data-cell={cell}>
                                {cell === "na" ? (
                                  <span className="text-ink-soft/60" title="Không áp dụng ở phạm vi này">—</span>
                                ) : cell === "owner_only" ? (
                                  <span className="rounded-lg bg-tile px-2 py-0.5 text-[11.5px] text-ink-soft" title="Khoá — chỉ chủ / nhân sự dùng được, khách không bao giờ có">🔒 chỉ chủ</span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => flip(t.key, c.id)}
                                    aria-pressed={onAt(t.key, c.id)}
                                    aria-label={`${tool.label} – ${c.label}`}
                                    title={tool.available ? undefined : tool.unavailableHint}
                                    className={`rounded-full ${d ? "outline outline-2 outline-offset-2 outline-blue-500" : ""} ${tool.available ? "" : "opacity-50"}`}
                                  >
                                    <ToggleKnob on={onAt(t.key, c.id)} />
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })),
              ];
            })}
          </tbody>
        </table>
        {tools.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-ink-soft" data-state="loading">Đang tải công cụ của số…</p>}
        {tools.length > 0 && !sections.some((s) => s.items.some((t) => rowMatches(t, tab, disabledTools, q, filters, foldForSearch))) && (
          <p className="px-4 py-8 text-center text-[13px] text-ink-soft">Không có công cụ khớp tìm kiếm / bộ lọc.</p>
        )}
      </div>

      {dirty.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-center gap-3 bg-ink px-4 py-3 text-[13px] text-white" data-testid="tools-dirty-bar">
          <span>{dirty.size} thay đổi chưa lưu</span>
          <button type="button" onClick={() => setDirty(new Map())} className="rounded-lg border border-neutral-600 px-3 py-1.5">
            Bỏ
          </button>
          <button type="button" onClick={() => setSheet(true)} className="rounded-lg bg-brand-500 px-3 py-1.5 font-semibold">
            Xem &amp; lưu
          </button>
        </div>
      )}

      {sheet && (
        <ToolModalShell
          title={`Lưu ${dirty.size} công tắc`}
          subtitle={`Số "${accountLabel}". Ô bật / tắt theo kênh và người đang nói chuyện.`}
          onClose={() => !busy && setSheet(false)}
          footer={
            <>
              <button type="button" className={modalButton.cancel} disabled={busy} onClick={() => setSheet(false)}>
                Huỷ
              </button>
              <button type="button" className={modalButton.primary} disabled={busy} onClick={save}>
                {busy ? "Đang lưu…" : "Lưu"}
              </button>
            </>
          }
        >
          {riskyTurnOn(dirty, tools) && (
            <div className="rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">
              Có công cụ R2 / R3 (gửi ra ngoài, quản trị nhóm, tiền) sắp được BẬT. Kiểm lại phạm vi trước khi lưu.
            </div>
          )}
          {[...dirty].map(([id, on]) => {
            const [key, ctx] = id.split("|") as [string, CtxId];
            const tool = toolByKey.get(key);
            const col = TABS.flatMap((t) => t.cols.map((c) => ({ ...c, tab: t.label }))).find((c) => c.id === ctx);
            return (
              <div key={id} className="rounded-xl bg-tile px-3 py-2 text-[13px]">
                <b>{tool?.label ?? key}</b> <code className="text-[11px] text-ink-soft">{key}</code>
                <div className="text-ink-soft">
                  {col?.tab} · {col?.label}: {on ? <span className="font-semibold text-red-600">tắt</span> : <span className="font-semibold text-emerald-700">bật</span>} →{" "}
                  {on ? <span className="font-semibold text-emerald-700">bật</span> : <span className="font-semibold text-red-600">tắt</span>}
                </div>
              </div>
            );
          })}
          {err && (
            <div className="rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-700" role="alert">
              Chưa lưu được: {err}. Kiểm lại kết nối rồi bấm Lưu lần nữa.
            </div>
          )}
        </ToolModalShell>
      )}
    </div>
  );
}
