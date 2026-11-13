/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U1 (mockup ①, D128-3) — "⑥ Registry" of the Điều phối page.
//
// ONE table: who can do work for a tenant — the cell's executors, the site tools the owner last listed, client skills with delegation, the Gate
// Engine and the reviewer — with the derived "loại việc" (work kind) that decides the road, and whether the background-job planner can use it
// (and why not). Filter by work kind; type a tenant to add its site tools and skills. Read-only. Effects depend on VALUES only (the 11:16 fix:
// a hook-returned object in deps refetched forever).
import { useEffect, useState } from "react";
import { opsApi, type RegistryView, type WorkKind } from "../ops-api-client";
import { useUrlFilters } from "../shared/client-tree";
import { Badge } from "../shared/ui-bits";
import { AgentAvatar, agentName } from "../shared/agent-avatar"; // [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON

const KIND_LABEL: Record<WorkKind, string> = {
  executor: "Executor trực tiếp",
  subagent: "Subagent chuyên biệt",
  hermes: "Hermes + subagent",
  workflow: "Workflow Runner (skill)",
  gate: "Gate Engine",
  evaluation: "Evaluation Agent",
};
const KIND_HINT: Record<WorkKind, string> = {
  executor: "đọc dữ liệu · gọi API · ghi sổ ⇒ lượt thường gọi tool",
  subagent: "trích xuất · phân loại · chuẩn hoá ⇒ một mắt xích có schema",
  hermes: "nghiên cứu · làm tệp ⇒ việc nền có planner",
  workflow: "quy trình cố định có skill (delegation)",
  gate: "kiểm cấu trúc · quyền · bằng chứng · nghiệp vụ · duyệt — mã",
  evaluation: "soát chất lượng theo rubric — model",
};
const KINDS = Object.keys(KIND_LABEL) as WorkKind[];
const SOURCE: Record<string, string> = { builtin: "cell", mcp: "MCP site", skill: "skill client", cell_code: "mã cell" };
const WHY: Record<string, string> = { mcp_only: "MCP · chưa vào việc nền", excluded: "không chạy trong việc nền", not_a_tool: "không phải tool" };
const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-ink-soft";
const td = "border-b border-line/60 px-3 py-2 align-top";

export function RegistryPanel() {
  const f = useUrlFilters();
  const tenant = f.get("tenant");
  const kind = f.get("kind") as WorkKind | "";
  const q = f.get("q");
  const [d, setD] = useState<RegistryView | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stale = false;
    setD(null);
    setErr("");
    opsApi
      .registry(tenant || undefined)
      .then((r) => {
        if (!stale) setD(r);
      })
      .catch((e: Error) => {
        if (!stale) setErr(e.message);
      });
    return () => {
      stale = true;
    };
  }, [tenant]);
  const rows = (d?.rows ?? []).filter((r) => (!kind || r.work_kind === kind) && (!q || `${r.id} ${r.label} ${r.group ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div data-ops="registry">
      <p className="mb-3 text-[13px] text-ink-soft">
        Một bảng, ba nguồn: executor của cell (<code>contracts/executors</code>), tool MCP của site mà chủ số đã liệt kê gần nhất (bộ nhớ đệm — trang này không gọi site), skill của client có <code>delegation</code>; cộng hai tầng mã mọi bước việc nền đi qua. Cột <b>Loại việc</b> do mã suy (ghi đè được bằng <code>work_kind</code> trong JSON executor) và quyết định đường đi.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label>
          Tenant <input value={tenant} placeholder="chỉ cell" onChange={(e) => f.set({ tenant: e.target.value.replace(/\D/g, "") })} className="w-24 rounded border border-line px-2 py-1" />
        </label>
        <input value={q} placeholder="Tìm (id, nhãn, nhóm)" onChange={(e) => f.set({ q: e.target.value })} className="w-52 rounded border border-line px-2 py-1" />
      </div>
      <div className="mb-3 flex flex-wrap gap-2 text-[12px]" role="group" aria-label="Lọc loại việc">
        <button type="button" aria-pressed={!kind} onClick={() => f.set({ kind: null })} className={`rounded-full border px-3 py-1 ${!kind ? "border-ink bg-ink text-white" : "border-line text-ink-soft hover:bg-tile"}`}>
          Tất cả{d ? ` (${d.rows.length})` : ""}
        </button>
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} title={KIND_HINT[k]} onClick={() => f.set({ kind: kind === k ? null : k })} className={`rounded-full border px-3 py-1 ${kind === k ? "border-brand-600 bg-brand-600 text-white" : "border-line text-ink-soft hover:bg-tile"}`}>
            {KIND_LABEL[k]}
            {d ? ` (${d.counts[k]})` : ""}
          </button>
        ))}
      </div>
      {err && <div className="gc-card mb-4 px-4 py-3.5">Không tải được: {err}</div>}
      {!d && !err && <div className="gc-card mb-4 px-4 py-3.5">Đang tải…</div>}
      {d && (
        <>
          <p className="mb-2 text-[12px] text-ink-soft" data-ops="registry-sources">
            {d.sources.builtin} executor cell · {d.sources.mcp} tool MCP · {d.sources.skill} skill có delegation ·{" "}
            {d.sources.mcp_cache === "no_tenant" ? "chưa chọn tenant (chỉ cell)" : d.sources.mcp_cache === "empty" ? "tool MCP: chưa có danh sách trong bộ nhớ đệm — một lượt của chủ số sẽ nạp" : "tool MCP: theo lần liệt kê gần nhất"}
          </p>
          <div className="gc-card mb-4 overflow-x-auto px-0 py-0">
            <table className="w-full text-[13px]" data-ops="registry-table">
              <thead>
                <tr>
                  {["Executor / tool", "Agent làm", "Nguồn", "Nhóm", "Rủi ro", "Loại việc", "Đầu ra (schema)", "Bằng chứng", "Vào việc nền?"].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.source}:${r.id}`}>
                    <td className={`${td} max-w-[320px]`}>
                      <div className="font-mono text-[12px] text-ink">{r.id}</div>
                      <div className="text-[12px] text-ink-soft">{r.label}</div>
                    </td>
                    {/* [2026-10-23 08:02 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — which agent runs this row (group ⇒ worker; the rubric reviewer = evaluator; Gate Engine is code, no agent) */}
                    <td className={`${td} whitespace-nowrap`}>
                      {r.work_kind === "gate" ? (
                        <span className="text-[12px] text-ink-soft">mã (không agent)</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <AgentAvatar role={r.work_kind === "evaluation" ? "evaluator" : r.group} size={24} />
                          <span className="text-[12px]">{agentName(r.work_kind === "evaluation" ? "evaluator" : r.group)}</span>
                        </span>
                      )}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{SOURCE[r.source] ?? r.source}</td>
                    <td className={td}>{r.group ?? "—"}</td>
                    <td className={td}>{r.risk ?? "—"}</td>
                    <td className={`${td} whitespace-nowrap`} title={KIND_HINT[r.work_kind]}>
                      {KIND_LABEL[r.work_kind]}
                    </td>
                    <td className={`${td} font-mono text-[12px]`}>{r.schema_id ?? "—"}</td>
                    <td className={`${td} text-[12px]`}>{r.evidence.length ? r.evidence.join(" · ") : "—"}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.in_quest ? <Badge tone="green">có</Badge> : <Badge tone="gray">{WHY[r.why_not ?? ""] ?? "không"}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
