/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 (mockup ②) — "⑦ Worker" of the Điều phối page: the eight worker roles of worker-registry@1
// (read only — a role is code, AC-17), each with WHY it is a worker (its real benefit), goal, output schemas, tools, bounds and the gates it must pass, plus how
// many background steps that role took in the window and how many ended verified. Effects depend on values only.
import { useEffect, useState } from "react";
import { num, opsApi, type DispatchSummary, type WorkerView } from "../ops-api-client";
import { useUrlFilters } from "../shared/client-tree";
import { AgentAvatar, agentName } from "../shared/agent-avatar"; // [2026-10-23 08:01 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON

// [2026-10-23 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-4 (R-DISPATCH D-8, doc 32 §B1) — the dispatch rule on top of the page: four code questions ⇒ three roads,
// with how many background steps took each road in the window and why the agent ones did (the first "no")
const WHY: Record<string, string> = { q1_input: "thiếu tham số (phải tìm / sinh ra)", q2_tool: "không có đúng một tool", q3_allowed: "không gọi thẳng được (R2/R3, chưa nối, không quyền)", q4_checkable: "mã không kiểm được", tool_failed: "tool hỏng 2 lần ⇒ leo thang", dispatch_off: "DISPATCH=off", input_unresolved: "địa chỉ tham số không giải được" };
function DispatchRule({ d }: { d: DispatchSummary | undefined }) {
  const q = (n: string, t: string, hint: string) => (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-tile px-3 py-2 text-[13px]">
      <b className="w-7 text-brand-600">{n}</b>
      <span>{t}</span>
      <span className="ml-auto text-[12px] text-ink-soft">{hint}</span>
    </div>
  );
  const why = Object.entries(d?.why ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="gc-card mb-4 px-4 py-3.5" data-testid="wk-dispatch">
      <div className="mb-2 text-[13px] font-semibold">Luật điều phối (R-DISPATCH) — mã trả lời, không model</div>
      <div className="grid gap-1.5">
        {q("Q1", "Đủ tham số?", "có trong câu · tệp · sổ · kết quả bước trước")}
        {q("Q2", "Biết đúng một tool?", "một năng lực, hoặc skill mà mọi bước là tool")}
        {q("Q3", "Được phép gọi thẳng?", "R0/R1 · đã nối · có quyền")}
        {q("Q4", "Kiểm được bằng mã?", "biên nhận tool · dòng sổ · phiên bản tệp")}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-ink px-3 py-2" data-testid="wk-branch-direct">
          <div className="font-semibold">⚡ Tool thẳng</div>
          <div className="text-[12px] text-ink-soft">4 câu "có" · 1 lời gọi · không người soát</div>
          <div className="mt-1 text-[20px] font-bold tabular-nums">{num(d?.direct ?? 0)}</div>
        </div>
        <div className="rounded-xl border border-line px-3 py-2" data-testid="wk-branch-workflow">
          <div className="font-semibold">⛓ Workflow</div>
          <div className="text-[12px] text-ink-soft">chuỗi đã xác định · 0 model giữa bước</div>
          <div className="mt-1 text-[20px] font-bold tabular-nums">{num(d?.workflow ?? 0)}</div>
        </div>
        <div className="rounded-xl border border-brand-600 px-3 py-2" data-testid="wk-branch-agent">
          <div className="font-semibold">Trợ lý con (vai)</div>
          <div className="text-[12px] text-ink-soft">một câu "chưa" ⇒ vai theo câu đó · có người soát</div>
          <div className="mt-1 text-[20px] font-bold tabular-nums">{num(d?.agent ?? 0)}</div>
          {why.length > 0 && <div className="mt-1 text-[12px] text-ink-soft">vì: {why.map(([k, n]) => `${WHY[k] ?? k} (${n})`).join(" · ")}</div>}
        </div>
      </div>
      <p className="mt-2 text-[12px] text-ink-soft">Bước ⚡ hỏng kiểm 2 lần thì leo thang sang trợ lý con ({num(d?.escalated ?? 0)} lần) — không bao giờ ngược lại. Bước cũ (trước PHASE-0.130) tính là trợ lý con.</p>
    </div>
  );
}

const BENEFIT: Record<string, string> = { expertise: "chuyên môn riêng", context: "ngữ cảnh riêng", parallel: "chạy song song được", verify: "đầu ra cần kiểm riêng" };
const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top text-[12px]";

export function WorkerPanel() {
  const f = useUrlFilters();
  const days = Number(f.get("days") || 1);
  const tenant = f.get("tenant");
  const [d, setD] = useState<WorkerView | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stale = false;
    setD(null);
    setErr("");
    opsApi
      .workers(days, tenant || undefined)
      .then((r) => {
        if (!stale) setD(r);
      })
      .catch((e: Error) => {
        if (!stale) setErr(e.message);
      });
    return () => {
      stale = true;
    };
  }, [days, tenant]);
  return (
    <div data-ops="workers">
      <p className="mb-3 text-[13px] text-ink-soft">
        Worker = <b>vai + hợp đồng</b>, không phải một agent có bộ nhớ riêng. Một vai chỉ được khai khi có ít nhất một lợi ích thật (chuyên môn · ngữ cảnh · song song · cần kiểm riêng). Vai cố định trong mã; planner chỉ chọn trong danh sách này.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Trong{" "}
          <select value={String(days)} onChange={(e) => f.set({ days: e.target.value === "1" ? null : e.target.value })} className="rounded border border-line px-2 py-1">
            {[1, 7, 30].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "hôm nay (24 giờ)" : `${n} ngày`}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tenant <input value={tenant} placeholder="tất cả" onChange={(e) => f.set({ tenant: e.target.value.replace(/\D/g, "") })} className="w-24 rounded border border-line px-2 py-1" />
        </label>
      </div>
      {err && <div className="gc-card mb-4 px-4 py-3.5">Không tải được: {err}</div>}
      {!d && !err && <div className="gc-card mb-4 px-4 py-3.5">Đang tải…</div>}
      {d && <DispatchRule d={d.dispatch} />}
      {d && (
        <div className="gc-card mb-4 overflow-x-auto px-0 py-0">
          <table className="w-full text-[13px]" data-ops="workers-table">
            <thead>
              <tr>
                {["Worker", "Khi nào tôi được gọi", "Vì sao là worker", "Mục tiêu", "Đầu ra (schema)", "Công cụ", "Ranh giới", "Cổng", "Bước", "Đạt"].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.rows.map((w) => (
                <tr key={w.id}>
                  <td className={`${td} text-ink`}>
                    {/* [2026-10-23 08:01 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the role's robot + its Vietnamese name, id below */}
                    <div className="flex items-center gap-2">
                      <AgentAvatar role={w.id} size={36} />
                      <div>
                        <div className="font-semibold">{agentName(w.id)}</div>
                        <div className="font-mono text-[11px] text-ink-soft">{w.id}</div>
                      </div>
                    </div>
                  </td>
                  <td className={`${td} max-w-[260px]`} data-testid={`wk-called-when-${w.id}`}>{w.called_when || "—"}</td>
                  <td className={td}>{w.benefit.length ? w.benefit.map((b) => BENEFIT[b] ?? b).join(" · ") : <span className="text-ink-soft">— (đường trực tiếp, không phải worker việc nền)</span>}</td>
                  <td className={`${td} max-w-[240px]`}>{w.goal}</td>
                  <td className={`${td} font-mono`}>{w.output_schemas.join(" · ") || "—"}</td>
                  <td className={td}>{w.tools_from}</td>
                  <td className={`${td} max-w-[260px] text-ink-soft`}>{w.bounds.join(" · ")}</td>
                  <td className={`${td} font-mono`}>{w.gates.join(" ") || "—"}</td>
                  <td className={`${td} tabular-nums`}>{num(w.steps)}</td>
                  <td className={`${td} tabular-nums`}>{num(w.verified)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
