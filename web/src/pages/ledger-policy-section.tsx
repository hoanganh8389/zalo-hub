/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 03:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C5/C7 — khối "Chính sách token": mốc chung đang chạy, bảng tenant (Đặt riêng /
// Theo chung), lịch sử mốc chỉ đọc lọc theo tenant. Mỗi lần chỉnh = MỘT mốc mới có hiệu lực từ bây giờ; hàng sổ đã ghi giữ nguyên.
// Bấm hai lần ⇒ một mốc: nút khoá khi đang gửi + server từ chối mốc cùng phạm vi trong 5 s (409).
import { useCallback, useEffect, useState } from "react";
import { ledgerApi, type EffectivePolicy, type PoliciesResponse } from "../ledger-api-client";
import { ClientLabel, useUrlFilters } from "../shared/client-tree";
import { useConfirmDialog } from "../shared/confirm-dialog";
import { Badge, formatTime } from "../shared/ui-bits";

type Draft = { scope: "global" | "tenant"; tenantId?: number; label: string; markup: string; rate: string; note: string; follow?: boolean };

const sourceLabel = (e: EffectivePolicy) => (e.source === "tenant" ? "riêng" : e.source === "global" ? (e.follow_global ? "theo chung" : "chung") : "chưa có mốc");

export function LedgerPolicySection() {
  const f = useUrlFilters();
  const [data, setData] = useState<PoliciesResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loi, setLoi] = useState("");
  const [ok, setOk] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const filterTenant = f.get("ptenant");

  const load = useCallback(() => {
    ledgerApi
      .policies()
      .then((r) => {
        setData(r);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, []);
  useEffect(load, [load]);

  const open = (d: Draft) => {
    setOk("");
    setLoi("");
    setDraft(d);
  };

  const submit = async () => {
    if (!draft || busy) return;
    const who = draft.scope === "global" ? "MỌI tenant đang theo mốc chung" : `chỉ ${draft.label}`;
    const what = draft.follow ? "về theo mốc chung" : `token bonus ${draft.markup} %, tỷ giá ${draft.rate}`;
    const yes = await confirm({
      title: "Tạo mốc chính sách mới",
      message: `${who} đổi ${what}, có hiệu lực từ bây giờ (${new Date().toLocaleString("vi-VN")}). Các hàng sổ đã ghi giữ nguyên; tenant khác không đổi.`,
      confirmLabel: "Tạo mốc",
      tone: "normal",
    });
    if (!yes) return;
    setBusy(true);
    try {
      await ledgerApi.createPolicy(
        draft.follow
          ? { scope: "tenant", tenant_id: draft.tenantId, follow_global: true, note: draft.note }
          : { scope: draft.scope, ...(draft.scope === "tenant" ? { tenant_id: draft.tenantId } : {}), markup_pct: Number(draft.markup.replace(",", ".")), usd_vnd_rate: Number(draft.rate.replace(/[.\s]/g, "").replace(",", ".")), note: draft.note },
      );
      setOk("Đã tạo mốc mới.");
      setDraft(null);
      load();
    } catch (e) {
      setLoi((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return loi ? <p className="text-[13px] text-red-700">{loi}</p> : <p className="text-[13px] text-ink-soft">Đang tải…</p>;
  const g = data.global;
  const history = data.policies.filter((p) => !filterTenant || (filterTenant === "global" ? p.scope === "global" : String(p.tenant_id) === filterTenant));

  return (
    <div className="grid gap-4" data-ledger-policy="1">
      {confirmDialog}
      {loi && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {ok && <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-700">{ok}</div>}

      <div className="gc-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">Mốc chung đang chạy</div>
          <div className="mt-1 text-[20px] font-bold text-ink">
            {g.source === "none" ? "Chưa có mốc (0 %)" : `${g.markup_pct.toLocaleString("vi-VN")} % · ${g.usd_vnd_rate?.toLocaleString("vi-VN") ?? "—"} ₫/$`}
          </div>
          {g.since && <div className="text-[12px] text-ink-soft">từ {formatTime(g.since)}</div>}
        </div>
        <button type="button" className="rounded-lg bg-brand-500 px-4 py-2 text-[13px] font-semibold text-white hover:bg-brand-600" onClick={() => open({ scope: "global", label: "mốc chung", markup: String(g.markup_pct || 30), rate: String(g.usd_vnd_rate ?? 26500), note: "" })}>
          Điều chỉnh mốc chung
        </button>
      </div>

      {draft && (
        <div className="gc-card grid gap-3 p-4" data-ledger-policy-form={draft.scope}>
          <div className="text-[14px] font-semibold text-ink">{draft.follow ? `Về theo mốc chung · ${draft.label}` : draft.scope === "global" ? "Mốc chung mới" : `Đặt riêng · ${draft.label}`}</div>
          {!draft.follow && (
            <div className="flex flex-wrap gap-3">
              <label className="grid gap-1 text-[12px] text-ink-soft">
                Token bonus (%) 0…200
                <input className="gc-input w-32" inputMode="decimal" value={draft.markup} onChange={(e) => setDraft({ ...draft, markup: e.target.value })} />
              </label>
              <label className="grid gap-1 text-[12px] text-ink-soft">
                Tỷ giá cell (₫ / $)
                <input className="gc-input w-36" inputMode="decimal" value={draft.rate} onChange={(e) => setDraft({ ...draft, rate: e.target.value })} />
              </label>
            </div>
          )}
          <label className="grid gap-1 text-[12px] text-ink-soft">
            Ghi chú (vì sao chỉnh)
            <input className="gc-input" value={draft.note} maxLength={500} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          <p className="text-[12px] text-ink-soft">Có hiệu lực từ lúc bấm. Mốc cũ và các hàng sổ đã ghi không đổi.</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} className="rounded-lg bg-brand-500 px-4 py-2 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50" onClick={() => void submit()}>
              {busy ? "Đang tạo…" : "Tạo mốc"}
            </button>
            <button type="button" className="rounded-lg border border-line px-4 py-2 text-[13px] hover:bg-tile" onClick={() => setDraft(null)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      <div className="gc-card overflow-x-auto p-0">
        <div className="px-4 pt-4 text-[15px] font-semibold text-ink">Theo tenant</div>
        <table className="mt-2 w-full min-w-[760px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
              {["Client", "Mốc đang áp", "Từ lúc", "Nguồn", ""].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.tenants.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-3 text-ink-soft">
                  Chưa có tenant nào trên cell.
                </td>
              </tr>
            )}
            {data.tenants.map((t) => {
              const label = t.client?.label ?? `k-${t.tenant_id}`;
              return (
                <tr key={t.tenant_id} className="border-b border-line/60" data-ledger-policy-tenant={t.tenant_id}>
                  <td className="px-3 py-2">
                    <ClientLabel client={t.client} tenantId={t.tenant_id} />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{t.effective.source === "none" ? "0 %" : `${t.effective.markup_pct.toLocaleString("vi-VN")} %`}</td>
                  <td className="px-3 py-2 text-ink-soft">{t.effective.since ? formatTime(t.effective.since) : "—"}</td>
                  <td className="px-3 py-2">
                    <Badge tone={t.effective.source === "tenant" ? "blue" : "gray"} dot={false}>
                      {sourceLabel(t.effective)}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button type="button" className="mr-2 rounded-lg border border-line px-2.5 py-1 text-[12px] hover:bg-tile" onClick={() => open({ scope: "tenant", tenantId: t.tenant_id, label, markup: String(t.effective.markup_pct), rate: String(t.effective.usd_vnd_rate ?? g.usd_vnd_rate ?? 26500), note: "" })}>
                      Đặt riêng
                    </button>
                    <button
                      type="button"
                      disabled={t.effective.source !== "tenant" || g.source === "none"}
                      className="rounded-lg border border-line px-2.5 py-1 text-[12px] hover:bg-tile disabled:opacity-40"
                      onClick={() => open({ scope: "tenant", tenantId: t.tenant_id, label, markup: "", rate: "", note: "", follow: true })}
                    >
                      Theo chung
                    </button>
                    <button type="button" className="ml-2 text-[12px] text-ink-soft underline-offset-2 hover:underline" onClick={() => f.set({ ptenant: String(t.tenant_id) })}>
                      lịch sử
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="gc-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
          <span className="text-[15px] font-semibold text-ink">Lịch sử mốc (chỉ đọc)</span>
          <select className="gc-input w-auto py-1" value={filterTenant} onChange={(e) => f.set({ ptenant: e.target.value })} aria-label="Lọc lịch sử theo tenant">
            <option value="">Mọi phạm vi</option>
            <option value="global">Chung</option>
            {data.tenants.map((t) => (
              <option key={t.tenant_id} value={String(t.tenant_id)}>
                {t.client?.label ?? `k-${t.tenant_id}`}
              </option>
            ))}
          </select>
        </div>
        <table className="mt-2 w-full min-w-[860px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
              {["#", "Phạm vi", "Bonus", "Tỷ giá", "Hiệu lực từ", "Tạo lúc", "Ghi chú"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {history.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-3 text-ink-soft">
                  Chưa có mốc nào - lượt nào cũng tính 0 % cho tới khi tạo mốc đầu tiên (S107-O2).
                </td>
              </tr>
            )}
            {history.map((p) => (
              <tr key={p.id} className="border-b border-line/60">
                <td className="px-3 py-2 font-mono text-ink-soft">{p.id}</td>
                <td className="px-3 py-2">{p.scope === "global" ? "Chung" : p.tenant_label || `k-${p.tenant_id}`}</td>
                <td className="px-3 py-2 tabular-nums">{p.follow_global ? <span className="text-ink-soft">theo chung</span> : `${p.markup_pct.toLocaleString("vi-VN")} %`}</td>
                <td className="px-3 py-2 tabular-nums">{p.follow_global ? "—" : (p.usd_vnd_rate?.toLocaleString("vi-VN") ?? "—")}</td>
                <td className="px-3 py-2">{formatTime(p.effective_from)}</td>
                <td className="px-3 py-2 text-ink-soft">{formatTime(p.created_at)}</td>
                <td className="px-3 py-2 text-ink-soft">{p.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
