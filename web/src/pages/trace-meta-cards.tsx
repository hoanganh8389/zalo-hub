/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C8 — hai bước mới của Trace agent (mockup khung C): "Gợi ý kịch bản"
// (gói, bản, điểm, strength, dự đoán, cảnh báo "site đã báo bản mới SAU lượt này") + "Gói đã đọc trong lượt"; kèm thang tóm tắt (S94-MEM-2).
// Chỉ đọc `meta` của lượt - không câu nhắn, không id. Lượt cũ không có meta ⇒ không vẽ gì.
import type { TraceTurnMeta } from "../dashboard-api-client";
import { STRENGTH_LABEL, wouldLabel } from "./client-mcp-labels";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — thẻ "Tư vấn" (meta.consult)
import { TraceConsultCard } from "./trace-consult-card";

function MoiTag() {
  return <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">Mới</span>;
}

const gio = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString("vi-VN") : "-");

export function TraceMetaCards({ meta }: { meta: TraceTurnMeta | null | undefined }) {
  if (!meta) return null;
  const h = meta.scenario_hint;
  const pk = meta.scenario_pack;
  return (
    <>
      {meta.consult && <TraceConsultCard consult={meta.consult} />}
      {/* [2026-10-11 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — lượt này đã giao việc nghiên cứu sâu */}
      {meta.harness_jobs && meta.harness_jobs.length > 0 && (
        <div className="rounded-xl border border-line bg-surface p-3.5" data-trace="harness_jobs">
          <div className="text-[13px] font-semibold text-ink">Đã giao nghiên cứu sâu</div>
          <ul className="mt-1 space-y-0.5 text-[12px] text-ink-soft">
            {meta.harness_jobs.map((j) => (
              <li key={j.job_id}>
                <span className="font-mono">{j.job_id}</span> · {j.kind ?? ""} · {j.status}
                {j.code ? <span className="font-mono"> · {j.code}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {h && (
        <div className="rounded-xl border border-line bg-surface p-3.5" data-client-mcp-trace="scenario_hint" data-client-mcp-would={h.would}>
          <div className="flex flex-wrap items-center gap-2">
            <MoiTag />
            <span className="text-[13px] font-semibold text-ink">Gợi ý kịch bản</span>
            <span className="text-[11px] text-ink-soft">
              gói automation {pk?.version || h.pack_version || "-"}
              {pk?.fetched_at ? ` (kéo ${gio(pk.fetched_at)})` : ""}
            </span>
          </div>
          <div className="mt-2 text-[12px] text-ink">
            Dự đoán theo luật: <span className="font-semibold">{wouldLabel(h.would)}</span>
            {h.publish_intent && <span className="ml-1 text-ink-soft">· có ý định đăng{h.channels.length ? ` lên ${h.channels.join(", ")}` : " (chưa nói kênh)"}</span>}
          </div>
          {h.matches.length > 0 ? (
            <div className="mt-1.5 grid gap-1">
              {h.matches.map((m) => (
                <div key={m.slug} className={`rounded-lg px-2.5 py-1.5 text-[12px] ${m.strength === "name" ? "bg-amber-50 text-amber-900" : "bg-tile text-ink"}`}>
                  <span className="font-mono">{m.slug}</span> · điểm {m.score} · {STRENGTH_LABEL[m.strength] ?? m.strength}
                  {m.status === "not_configured" ? " · chưa dùng được" : ""}
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-1.5 text-[12px] text-ink-soft">Không kịch bản nào khớp - model không nhận khối gợi ý.</div>
          )}
          <div className="mt-1.5 text-[11px] text-ink-soft">Dự đoán theo luật - model vẫn là bên quyết định (xem các step bên dưới).</div>
          {pk?.site_newer_after_turn && (
            <div className="mt-2 rounded-lg border border-amber-100 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900" data-client-mcp-trace-site-newer="1">
              ⚠ Site đã báo bản mới lúc {gio(pk.site_newer_at)} (sau lượt này) - xem tab Kịch bản ở trang Client &amp; MCP.
            </div>
          )}
        </div>
      )}
      {meta.packs_read && meta.packs_read.length > 0 && (
        <div className="rounded-xl border border-line bg-surface p-3.5" data-client-mcp-trace="packs_read">
          <div className="flex flex-wrap items-center gap-2">
            <MoiTag />
            <span className="text-[13px] font-semibold text-ink">Gói đã đọc trong lượt</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
            {meta.packs_read.map((p, i) => (
              <span key={`${p.kind}-${i}`} className="rounded border border-line px-1.5 py-0.5 text-ink-soft">
                <span className="font-mono text-ink">{p.kind}</span> {p.version}
              </span>
            ))}
          </div>
        </div>
      )}
      {meta.ladder && (
        <div className="rounded-xl border border-line bg-surface p-3.5" data-client-mcp-trace="ladder">
          <div className="flex flex-wrap items-center gap-2">
            <MoiTag />
            <span className="text-[13px] font-semibold text-ink">Thang tóm tắt đã nạp</span>
            <span className="text-[11px] text-ink-soft">{meta.ladder.chars.toLocaleString("vi-VN")} ký tự</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
            {Object.entries(meta.ladder.levels).map(([lv, on]) => (
              <span key={lv} className={`rounded px-1.5 py-0.5 ${on ? "bg-emerald-50 text-emerald-700" : "bg-tile text-ink-soft"}`}>
                {lv} {on ? "có" : "không"}
              </span>
            ))}
            {meta.ladder.dropped.length > 0 && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">bỏ vì ngân sách: {meta.ladder.dropped.join(", ")}</span>}
          </div>
        </div>
      )}
    </>
  );
}
