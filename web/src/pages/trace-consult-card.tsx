/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2 — thẻ "Tư vấn" của Trace agent (mockup ④, lane CU §3) từ `meta.consult`:
// thanh 5 bước (Hỏi · Hiểu · Tìm · Khớp · Gợi ý) đạt tới đâu + bảng ứng viên (ref, điểm, basis, kết quả) + ngưỡng + tool tiếp theo. Không câu hỏi/đáp, không UID.
import type { TraceConsultMeta } from "../dashboard-api-client";
import { Badge } from "../shared/ui-bits";
import { candidateVerdict, CONSULT_STEPS } from "./consult-labels";

function stepNote(i: number, m: TraceConsultMeta): string {
  if (i === 0) return m.questions_asked ? ` · ${m.questions_asked} câu/1 tin` : "";
  if (i === 1) return m.restated ? " · đã có nhu cầu" : "";
  if (i === 2) return ` · ${(m.ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} s`;
  if (i === 3) return ` · ngưỡng ${m.threshold}`;
  return m.picked.length ? ` · ${m.picked.length} món` : "";
}

export function TraceConsultCard({ consult: m }: { consult: TraceConsultMeta }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3.5" data-client-mcp-trace="consult" data-consult-step={m.step_reached}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">Mới</span>
        <span className="text-[13px] font-semibold text-ink">Tư vấn</span>
        <span className="text-[11px] text-ink-soft">
          miền {m.domain} · <span className="font-mono">{m.tool}</span>
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {CONSULT_STEPS.map((s, i) => (
          <span key={s} className={`min-w-[70px] flex-1 rounded-lg border px-2 py-1 text-center text-[12px] ${i < m.step_reached ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line text-ink-soft"}`}>
            {i + 1} {s}
            {i < m.step_reached ? stepNote(i, m) : ""}
          </span>
        ))}
      </div>
      {m.candidates.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
                <th className="px-2 py-1.5 font-semibold">Ứng viên</th>
                <th className="px-2 py-1.5 font-semibold">Điểm</th>
                <th className="px-2 py-1.5" />
                <th className="px-2 py-1.5 font-semibold">Basis</th>
                <th className="px-2 py-1.5 font-semibold">Kết quả</th>
              </tr>
            </thead>
            <tbody>
              {m.candidates.map((c) => {
                const v = candidateVerdict(c, m.threshold, m.picked);
                return (
                  <tr key={c.ref} className="border-b border-line/60 last:border-0" data-consult-candidate={c.ref}>
                    <td className="px-2 py-1.5 font-mono text-ink">{c.ref}</td>
                    <td className="px-2 py-1.5 tabular-nums text-ink">{c.score}</td>
                    <td className="px-2 py-1.5">
                      <div className="h-2 min-w-20 overflow-hidden rounded bg-brand-100">
                        <div className="h-full bg-brand-500" style={{ width: `${Math.max(0, Math.min(100, c.score))}%` }} />
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-ink-soft">{c.basis || "-"}</td>
                    <td className="px-2 py-1.5">
                      <Badge tone={v.tone} dot={false}>
                        {v.label}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-1.5 text-[12px] text-ink-soft">
        Tool tiếp theo: <b className="text-ink">{m.next_tool || "none"}</b> · ngưỡng {m.threshold}
        {m.picked.length ? ` · đã gợi ý ${m.picked.join(", ")}` : " · chưa món nào qua ngưỡng - bot hỏi thêm một câu"}
      </div>
    </div>
  );
}
