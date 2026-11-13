/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C6 — tab Thử câu: vai · câu · câu mẫu · khối gợi ý model sẽ nhận · dự đoán `would` + câu nói ·
// JSON. Cùng hàm với ô "Thử với trợ lý" ở site (/wp/scenario/dry-run); chỉ đọc gói đang giữ, không gọi model, không gửi Zalo.
import { useState } from "react";
import { clientMcpApi, type ClientMcpDryRun, type ClientMcpPrincipal } from "../../dashboard-api-client";
import { FilterChips } from "../../shared/client-tree";
import { Badge } from "../../shared/ui-bits";
import { PRINCIPAL_LABEL, STRENGTH_LABEL, TRY_PRESETS, wouldLabel, wouldTone } from "../client-mcp-labels";

export function TryTab({ tenantId, accountId }: { tenantId: number; accountId: string }) {
  const [role, setRole] = useState<ClientMcpPrincipal>("owner");
  const [text, setText] = useState(TRY_PRESETS[0]!.text);
  const [kq, setKq] = useState<ClientMcpDryRun | null>(null);
  const [loi, setLoi] = useState("");
  const [busy, setBusy] = useState(false);

  async function thu(t = text, r = role) {
    if (!t.trim()) return;
    setBusy(true);
    try {
      setKq(await clientMcpApi.dryRun(tenantId, accountId, t.trim(), r));
      setLoi("");
    } catch (e) {
      setLoi(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-client-mcp-tab="try" className="grid gap-4 lg:grid-cols-2">
      <div className="grid content-start gap-3">
        <FilterChips<ClientMcpPrincipal>
          label="Vai người nhắn"
          value={role}
          onChange={(v) => {
            const r = (v || "owner") as ClientMcpPrincipal;
            setRole(r);
            void thu(text, r);
          }}
          options={(["owner", "staff", "guest"] as const).map((p) => ({ value: p, label: PRINCIPAL_LABEL[p] }))}
        />
        <label className="grid gap-1 text-[12px] text-ink-soft">
          Câu nhắn
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500} className="gc-input w-full" data-client-mcp-input="try-text" />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {TRY_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setText(p.text);
                void thu(p.text);
              }}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] text-ink-soft hover:bg-tile"
            >
              {p.label}
            </button>
          ))}
        </div>
        <div>
          <button type="button" onClick={() => void thu()} disabled={busy} className="rounded-lg bg-brand-500 px-4 py-2 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50" data-client-mcp-action="dry-run">
            {busy ? "Đang thử..." : "Thử (không gửi Zalo)"}
          </button>
        </div>
        {loi && <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}
        <p className="text-[12px] leading-relaxed text-ink-soft">
          Cùng công cụ với ô "Thử với trợ lý" ở site (site gọi qua Hub, cell chạy). Chỉ đọc gói, không gọi model, không ghi CRM, không tính hạn mức; tối đa 30 lần/phút/khoá. Câu trả lời là dự đoán theo luật - model vẫn là bên quyết định.
        </p>
      </div>

      <div className="grid content-start gap-3" data-client-mcp-dryrun={kq?.would ?? ""}>
        {kq && (
          <>
            <div className="gc-card px-4 py-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge tone={wouldTone(kq.would)}>{wouldLabel(kq.would)}</Badge>
                <span className="font-mono text-[11px] text-ink-soft">would = {kq.would}</span>
                {kq.pack.version && <span className="font-mono text-[11px] text-ink-soft">gói {kq.pack.version}</span>}
                {kq.code === "pack_missing" && <Badge tone="gray">cell chưa giữ gói kịch bản</Badge>}
              </div>
              <div className="whitespace-pre-wrap rounded-lg bg-tile px-3 py-2 text-[13px] text-ink">{kq.say || "(không có câu dự đoán - trò chuyện bằng Agent Guru)"}</div>
              {kq.matches.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5 text-[12px]">
                  {kq.matches.map((m) => (
                    <span key={m.slug} className="rounded border border-line px-1.5 py-0.5 text-ink-soft">
                      <span className="font-mono text-ink">{m.slug}</span> · {m.score} · {STRENGTH_LABEL[m.strength] ?? m.strength}
                      {m.status === "not_configured" ? " · chưa dùng được" : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-soft/60">Khối gợi ý model sẽ nhận</div>
              <pre className="whitespace-pre-wrap rounded-lg bg-tile px-3 py-2 text-[12px] text-ink" data-client-mcp-hint="1">
                {kq.hint_block || "(không có - model không nhận gợi ý kịch bản)"}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-soft/60">Kết quả dry-run (JSON)</div>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-tile px-3 py-2 text-[12px] text-ink-soft">{JSON.stringify(kq, null, 2)}</pre>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
