/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C1 (doc 30 ③, A1) — tab Cấu hình: the 8 Turn Context keys of ONE scope (cell default or this number),
// source + updated time per key, cross warnings (preserve > max, budget < 500), two locked invariants shown disabled with their reason, "Kiểm tra cấu hình" (server
// validate, no write), "Xem trước XML", "Lưu" ⇒ a sheet with before → after, then one PATCH (audited). Typing is a draft (no save on blur/Enter). Ladder D132-6 read-only.
import { useEffect, useMemo, useState } from "react";
import { tcApi, tcErrorOf, type TcConfig, type TcConfigItem, type TcError } from "../turn-context-api";
import { ToggleKnob } from "../shared/ui-bits";
import { modalButton, ToolModalShell } from "./tool-settings-modal-shell";
import { RouteChip, Skeleton, TcErrorBox, fmtTime, type TcUrl } from "./turn-context-shared";

// null = "gỡ ghi đè của số này" (marked only; written by the sheet)
type Draft = Record<string, number | boolean | null>;
const shown = (i: TcConfigItem, d: Draft): number | boolean => (d[i.key] === null ? i.cell_value : (d[i.key] ?? i.value));
type Val = { kind: "ok" | "bad" | "warn"; text: string };

const LADDER: { say: string; cond: string; route: string }[] = [
  { say: "\"tóm tắt cho anh\"", cond: "có <Attachment TL-…@vN>", route: "direct:read_document" },
  { say: "\"nhắc anh trước hạn thanh toán\"", cond: "Document + hạn đã đọc (trang)", route: "direct:schedule_task" },
  { say: "\"bản đó đâu?\" · \"gửi bản mới nhất\"", cond: "References TL- cùng root_ref", route: "direct:send_document" },
  { say: "\"việc hôm trước đến đâu?\" · \"làm tiếp\"", cond: "ActiveJobs ≥ 1", route: "status:journal_get" },
  { say: "\"nghiên cứu, so sánh nhiều nguồn rồi sửa kết luận\"", cond: "kind=multi, việc mở", route: "planner" },
];

function localWarnings(items: TcConfigItem[], d: Draft): string[] {
  const n = (k: string) => Number(shown(items.find((i) => i.key === k)!, d));
  const w: string[] = [];
  if (n("TURN_CONTEXT_PRESERVE_LATEST") > n("TURN_CONTEXT_MAX_RECENT")) w.push("\"Luôn giữ tin mới nhất\" đang lớn hơn \"Số tin trong Turn Context\" — server sẽ từ chối khi lưu.");
  if (n("TURN_CONTEXT_TOKEN_BUDGET") < 500) w.push("Ngân sách dưới 500 token — server sẽ từ chối khi lưu.");
  for (const i of items) {
    const v = d[i.key];
    if (i.kind === "number" && typeof v === "number" && (Number.isNaN(v) || (i.min !== null && v < i.min) || (i.max !== null && v > i.max))) w.push(`${i.label}: phải trong khoảng ${i.min}–${i.max}.`);
  }
  return w;
}

export function TurnContextConfigTab({ url, setUrl, onPreview, others }: { url: TcUrl; setUrl: (p: Partial<TcUrl>, m?: "push" | "replace") => void; onPreview: () => void; others?: React.ReactNode }) {
  const numberScope = url.scope === "number" && !!url.account;
  const [cfg, setCfg] = useState<TcConfig | null>(null);
  const [err, setErr] = useState<TcError | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [val, setVal] = useState<Val | null>(null);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheetErr, setSheetErr] = useState<TcError | null>(null);

  const load = () => {
    setErr(null);
    setCfg(null);
    tcApi
      .config(numberScope ? url.account : undefined)
      .then((c) => {
        setCfg(c);
        setDraft({});
        setVal(null);
      })
      .catch((e) => setErr(tcErrorOf(e)));
  };
  useEffect(load, [numberScope, url.account]); // eslint-disable-line react-hooks/exhaustive-deps

  // a draft equal to the stored value is no change; null (drop override) is a change only where an override exists
  const changed = useMemo(() => (cfg ? cfg.items.filter((i) => (draft[i.key] === null ? i.source === "number override" : draft[i.key] !== undefined && draft[i.key] !== i.value)) : []), [cfg, draft]);
  const warnings = cfg ? localWarnings(cfg.items, draft) : [];

  async function checkServer() {
    if (!cfg) return;
    setBusy(true);
    try {
      await tcApi.saveConfig({ account: numberScope ? url.account : null, values: Object.fromEntries(changed.map((i) => [i.key, draft[i.key] ?? null])), validate_only: true });
      setVal({ kind: "ok", text: "✓ Hợp lệ. File chỉ đi bằng mã TL- + bản; nội dung đọc qua read_document khi cần." });
    } catch (e) {
      const x = tcErrorOf(e);
      setVal(x.code === "body_invalid" && changed.length === 0 ? { kind: "ok", text: "✓ Cấu hình hiện tại hợp lệ (chưa có thay đổi)." } : { kind: "bad", text: `${x.message} ${x.hint}` });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!cfg || changed.length === 0) return;
    setBusy(true);
    setSheetErr(null);
    try {
      const r = await tcApi.saveConfig({ account: numberScope ? url.account : null, values: Object.fromEntries(changed.map((i) => [i.key, draft[i.key] ?? null])) });
      setCfg(r);
      setDraft({});
      setSheet(false);
      setVal({ kind: "ok", text: `✓ Đã lưu ${changed.length} thay đổi (${numberScope ? "riêng số này" : "mặc định chung"}).` });
    } catch (e) {
      setSheetErr(tcErrorOf(e));
    } finally {
      setBusy(false);
    }
  }

  const editable = cfg?.items.filter((i) => !i.read_only) ?? [];
  const numbers = editable.filter((i) => i.kind === "number");
  const switches = editable.filter((i) => i.kind === "boolean");
  const diagRedact = cfg?.items.find((i) => i.read_only);

  return (
    <div className="space-y-4">
      <section className="gc-card p-5" data-testid="tc-config">
        {/* [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C1 — scope: cell default vs this number (number override needs a number chosen in filter ①) */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-ink">Cấu hình hiệu lực</h3>
            <p className="mt-0.5 text-[12px] text-ink-soft">Nhóm tuning `context` · mặc định chung (mọi số trên cell) → ghi đè theo số.</p>
          </div>
          <div className="flex rounded-lg border border-line bg-tile p-0.5 text-[13px]" role="tablist" aria-label="Phạm vi cấu hình">
            <button type="button" role="tab" aria-selected={!numberScope} onClick={() => setUrl({ scope: "default" })} className={`rounded-md px-3 py-1 ${!numberScope ? "bg-surface font-semibold text-ink shadow-sm" : "text-ink-soft"}`}>
              Mặc định chung
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={numberScope}
              disabled={!url.account}
              title={url.account ? "" : "Chọn một số Zalo ở thanh lọc ① trước"}
              onClick={() => setUrl({ scope: "number" })}
              className={`rounded-md px-3 py-1 disabled:opacity-50 ${numberScope ? "bg-surface font-semibold text-ink shadow-sm" : "text-ink-soft"}`}
            >
              Riêng số đang chọn
            </button>
          </div>
        </div>

        {err ? (
          <TcErrorBox error={err} onRetry={load} />
        ) : !cfg ? (
          <Skeleton rows={5} />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {numbers.map((i) => {
                const v = shown(i, draft);
                return (
                  <div key={i.key}>
                    <label className="mb-1 flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-ink" htmlFor={`tc-${i.key}`}>
                      {i.label}
                      <SourceTag i={i} numberScope={numberScope} marked={draft[i.key] === null} onDrop={() => setDraft((d) => ({ ...d, [i.key]: null }))} />
                    </label>
                    <input
                      id={`tc-${i.key}`}
                      type="number"
                      className="gc-input w-full"
                      min={i.min ?? undefined}
                      max={i.max ?? undefined}
                      value={String(v)}
                      onChange={(e) => setDraft((d) => ({ ...d, [i.key]: e.target.value === "" ? Number.NaN : Number(e.target.value) }))}
                    />
                    <p className="mt-1 text-[12px] leading-[1.5] text-ink-soft">
                      {i.min}–{i.max} {i.unit ?? ""}. {i.hint}
                    </p>
                  </div>
                );
              })}
              <div>
                <label className="mb-1 block text-[13px] font-medium text-ink" htmlFor="tc-format">
                  Định dạng
                </label>
                <input id="tc-format" className="gc-input w-full" value="turn-context@1 (XML)" disabled />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
              {switches.map((i) => {
                const on = Boolean(shown(i, draft));
                return (
                  <div key={i.key} className="flex items-center gap-2 text-[13px] text-ink">
                    <button type="button" aria-label={i.label} aria-pressed={on} onClick={() => setDraft((d) => ({ ...d, [i.key]: !on }))}>
                      <ToggleKnob on={on} />
                    </button>
                    {i.label}
                    <SourceTag i={i} numberScope={numberScope} marked={draft[i.key] === null} onDrop={() => setDraft((d) => ({ ...d, [i.key]: null }))} />
                  </div>
                );
              })}
              <Locked label="File chỉ là mã tham chiếu" reason="bất biến (TC-3): nội dung file không bao giờ vào XML" />
              {diagRedact && <Locked label="Che chẩn đoán" reason="bất biến v1: chẩn đoán chỉ có mã và số đếm" />}
            </div>

            {warnings.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-2.5 text-[13px] leading-[1.6] text-amber-700" role="status">
                {warnings.map((w) => (
                  <div key={w}>⚠ {w}</div>
                ))}
              </div>
            )}
            {val && (
              <div className={`mt-4 rounded-xl px-4 py-2.5 text-[13px] ${val.kind === "ok" ? "border border-emerald-100 bg-emerald-50 text-emerald-700" : "border border-red-100 bg-red-50 text-red-700"}`} role="status">
                {val.text}
              </div>
            )}

            {/* sticky action bar — stays in view on a phone (R-SETTINGS-4L) */}
            <div className="sticky bottom-0 -mx-5 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/95 px-5 pt-3 pb-1 backdrop-blur">
              <span className="mr-auto text-[12px] text-ink-soft">
                Lớp 2 · quản trị cell · {changed.length ? `${changed.length} thay đổi chưa lưu` : "chưa có thay đổi"}
              </span>
              <button type="button" className={modalButton.secondary} disabled={busy} onClick={() => void checkServer()}>
                Kiểm tra cấu hình
              </button>
              <button type="button" className={modalButton.secondary} disabled={!url.account || !url.thread} title={url.account && url.thread ? "" : "Chọn số và cuộc trò chuyện ở thanh lọc ①"} onClick={onPreview}>
                Xem trước XML
              </button>
              <button type="button" className={modalButton.primary} disabled={busy || changed.length === 0 || warnings.length > 0} onClick={() => setSheet(true)}>
                Lưu
              </button>
            </div>
          </>
        )}
      </section>

      <section className="gc-card p-5">
        <h3 className="text-[16px] font-semibold text-ink">Thang điều phối đọc từ Turn Context</h3>
        <p className="mt-0.5 mb-3 text-[12px] text-ink-soft">D132-6 — đủ mã tham chiếu ⇒ đi thẳng một tool, không mở planner. Chỉ để đọc.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[12px] text-ink-soft">
              <tr>
                <th className="py-2 pr-3 font-medium">Câu của chủ</th>
                <th className="py-2 pr-3 font-medium">Điều kiện trong XML</th>
                <th className="py-2 font-medium">Đường</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {LADDER.map((l) => (
                <tr key={l.route}>
                  <td className="py-2 pr-3 text-ink">{l.say}</td>
                  <td className="py-2 pr-3 font-mono text-[12px] text-ink-soft">{l.cond}</td>
                  <td className="py-2">
                    <RouteChip route={l.route} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {others}

      {sheet && cfg && (
        <ToolModalShell
          title="Lưu cấu hình Turn Context"
          subtitle={numberScope ? `Riêng số ${cfg.account?.label ?? url.account} — đè lên mặc định chung.` : "Mặc định chung — áp cho mọi số chưa có ghi đè riêng."}
          onClose={() => !busy && setSheet(false)}
          footer={
            <>
              <button type="button" className={modalButton.cancel} disabled={busy} onClick={() => setSheet(false)}>
                Huỷ
              </button>
              <button type="button" className={modalButton.primary} disabled={busy} onClick={() => void save()}>
                {busy ? "Đang lưu…" : `Lưu ${changed.length} thay đổi`}
              </button>
            </>
          }
        >
          <div className="rounded-xl bg-tile px-4 py-3 text-[13px]">
            {changed.map((i) => (
              <div key={i.key} className="flex justify-between gap-3 py-1">
                <span className="text-ink">{i.label}</span>
                <span className="font-mono text-ink-soft">
                  {String(i.value)} → <b className="text-ink">{draft[i.key] === null ? `${String(i.cell_value)} (gỡ ghi đè)` : String(draft[i.key])}</b>
                </span>
              </div>
            ))}
          </div>
          {sheetErr && <TcErrorBox error={sheetErr} />}
        </ToolModalShell>
      )}
    </div>
  );
}

function SourceTag({ i, numberScope, marked, onDrop }: { i: TcConfigItem; numberScope: boolean; marked: boolean; onDrop: () => void }) {
  const own = i.source === "number override";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${own ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-tile text-ink-soft"}`}>
      {marked ? "sẽ gỡ ghi đè" : own ? "riêng số này" : numberScope ? "theo mặc định chung" : "mặc định chung"}
      {i.updated_at ? ` · ${fmtTime(i.updated_at)}` : ""}
      {own && numberScope && !marked && (
        <button type="button" onClick={onDrop} className="ml-1 underline" title="Đánh dấu gỡ ghi đè (lưu qua nút Lưu)">
          gỡ
        </button>
      )}
    </span>
  );
}

function Locked({ label, reason }: { label: string; reason: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-ink-soft" title={reason}>
      <span className="pointer-events-none opacity-50" aria-disabled="true">
        <ToggleKnob on />
      </span>
      {label} <span className="text-[12px] text-ink-soft/80">— {reason}</span>
    </div>
  );
}
