/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — trang Tư vấn (mockup ①, lane CU §1): chọn client · số · 7/30 ngày · ngưỡng hiện hành (chỉ đọc) ·
// 4 ô chỉ số đổi màu khi lệch đích · 3 bảng khoảng trống · đề xuất đã gửi chủ. Nguồn consult_traces (băm, 30 ngày) - không UID, tên, SĐT. Light-only, token brand-*.
import { useEffect, useState, type ReactNode } from "react";
import { consultApi, type ConsultGaps, type ConsultProposal, type ConsultSummary } from "../consult-api-client";
import { clientMcpApi, type ClientMcpRow } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { fmtNum, useUrlFilters } from "../shared/client-tree";
import { IconStethoscope } from "../shared/dashboard-icons";
import { Badge } from "../shared/ui-bits";
import { consultKpiState, needKeys, pct, PROPOSAL_KIND_LABEL, proposalStatus, type ConsultKpiKey } from "./consult-labels";

function Kpi({ k, label, value, sub, state }: { k: string; label: string; value: string; sub: string; state: "good" | "bad" | "none" }) {
  const color = state === "good" ? "text-emerald-700" : state === "bad" ? "text-brand-700" : "text-ink";
  return (
    <div className="gc-card grid gap-1 px-4 py-3.5" data-consult-kpi={k} data-consult-kpi-state={state}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">{label}</span>
      <span className={`text-[26px] font-bold leading-none tabular-nums ${color}`}>{value}</span>
      <span className="text-[12px] text-ink-soft">{sub}</span>
    </div>
  );
}

function Card({ gap, title, headers, empty, children }: { gap: string; title: string; headers: string[]; empty: boolean; children: ReactNode }) {
  return (
    <div className="gc-card overflow-x-auto p-4" data-consult-gap={gap}>
      <h3 className="mb-2 text-[15px] font-semibold text-ink">{title}</h3>
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-soft">
            {headers.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-2 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {empty ? (
            <tr>
              <td colSpan={headers.length} className="px-2 py-3 text-ink-soft">
                Chưa có mục nào trong cửa sổ này
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  );
}

const td = "border-b border-line/60 px-2 py-2 align-top";

export function ConsultPage() {
  const f = useUrlFilters();
  const [clients, setClients] = useState<ClientMcpRow[]>([]);
  const [sum, setSum] = useState<ConsultSummary | null>(null);
  const [gaps, setGaps] = useState<ConsultGaps | null>(null);
  const [props, setProps] = useState<ConsultProposal[]>([]);
  const [loi, setLoi] = useState("");

  useEffect(() => {
    clientMcpApi
      .list()
      .then((r) => setClients(r.clients))
      .catch((e: Error) => setLoi(e.message));
  }, []);

  const tenantId = Number(f.get("tenant")) || clients.find((c) => c.numbers.length > 0)?.tenant_id || clients[0]?.tenant_id || 0;
  const accountId = f.get("account");
  const days = f.get("days") === "30" ? 30 : 7;
  const client = clients.find((c) => c.tenant_id === tenantId);

  useEffect(() => {
    if (!tenantId) return;
    Promise.all([consultApi.summary(tenantId, accountId || undefined, days), consultApi.gaps(tenantId, accountId || undefined, days), consultApi.proposals(tenantId)])
      .then(([s, g, p]) => {
        setSum(s);
        setGaps(g);
        setProps(p.proposals);
        setLoi("");
      })
      .catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId, days]);

  const st = (k: ConsultKpiKey) => (sum ? consultKpiState(k, sum[k], sum.targets[k], sum.sessions) : "none");

  return (
    <div data-consult-page="1">
      <PageHeader icon={IconStethoscope} title="Tư vấn" subtitle="Vết tư vấn kiểu bác sĩ (băm, giữ 30 ngày) · khoảng trống · đề xuất cho chủ duyệt. Không có UID, tên, SĐT." />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select className="gc-input w-auto" value={tenantId || ""} onChange={(e) => f.set({ tenant: e.target.value, account: "" })} aria-label="Chọn client" data-consult-select="client">
          {clients.map((c) => (
            <option key={c.tenant_id} value={c.tenant_id}>
              {c.client.key} · {c.client.domain || "chưa rõ domain"}
            </option>
          ))}
        </select>
        <select className="gc-input w-auto" value={accountId} onChange={(e) => f.set({ account: e.target.value })} aria-label="Chọn số" data-consult-select="number">
          <option value="">Tất cả số</option>
          {(client?.numbers ?? []).map((n) => (
            <option key={n.account_id} value={n.account_id}>
              {n.label}
            </option>
          ))}
        </select>
        <select className="gc-input w-auto" value={days} onChange={(e) => f.set({ days: e.target.value === "30" ? "30" : "" })} aria-label="Cửa sổ" data-consult-select="days">
          <option value={7}>7 ngày</option>
          <option value={30}>30 ngày</option>
        </select>
        {sum && (
          <span className="text-[12px] text-ink-soft" data-consult-threshold={sum.threshold.min_score}>
            Ngưỡng gợi ý: <b className="text-ink">{sum.threshold.min_score}</b> {sum.threshold.source === "default" ? "(mặc định)" : ""} - chỉnh ở Bot Studio của site
          </span>
        )}
      </div>

      {loi && <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">{loi}</div>}
      {!loi && clients.length === 0 && <p className="text-[13px] text-ink-soft">Chưa có client nào trên cell.</p>}

      {sum && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-consult-kpis="1">
          <Kpi k="questions_before_first_suggestion" label="Câu hỏi trước gợi ý đầu" value={sum.questions_before_first_suggestion.toLocaleString("vi-VN")} sub={`đích ≤ ${sum.targets.questions_before_first_suggestion} · ${fmtNum(sum.suggested_sessions)} phiên có gợi ý`} state={st("questions_before_first_suggestion")} />
          <Kpi k="chosen_rate" label="Gợi ý được chọn" value={pct(sum.chosen_rate)} sub={`đích ≥ ${pct(sum.targets.chosen_rate)}`} state={st("chosen_rate")} />
          <Kpi k="no_match_rate" label="Không khớp" value={pct(sum.no_match_rate)} sub={`đích ≤ ${pct(sum.targets.no_match_rate)} · ${fmtNum(sum.sessions)} phiên`} state={st("no_match_rate")} />
          <Kpi k="proposals_week" label="Đề xuất tuần này" value={fmtNum(sum.proposals_week)} sub={`${fmtNum(sum.proposals_by_status.pending)} chờ · ${fmtNum(sum.proposals_by_status.blocked)} site chặn`} state="none" />
        </div>
      )}

      {gaps && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card gap="no_match" title="Nhu cầu không khớp" headers={["Nhóm", "Khoá nhu cầu", "Lần"]} empty={gaps.no_match.length === 0}>
            {gaps.no_match.map((g, i) => (
              <tr key={i}>
                <td className={td}>{g.group}</td>
                <td className={`${td} text-ink-soft`}>{needKeys(g.need_keys)}</td>
                <td className={`${td} tabular-nums`}>{fmtNum(g.count)}</td>
              </tr>
            ))}
          </Card>
          <Card gap="missing_ask" title="Câu khách phải tự nói" headers={["Nhóm", "Điều khách tự nói (khoá)", "Lần"]} empty={gaps.missing_ask.length === 0}>
            {gaps.missing_ask.map((g, i) => (
              <tr key={i}>
                <td className={td}>{g.group}</td>
                <td className={`${td} text-ink-soft`}>{needKeys([g.ask])}</td>
                <td className={`${td} tabular-nums`}>{fmtNum(g.count)}</td>
              </tr>
            ))}
          </Card>
          <Card gap="declined" title="Gợi ý hay bị từ chối" headers={["Món", "Gợi ý", "Chọn", ""]} empty={gaps.declined.length === 0}>
            {gaps.declined.map((d) => (
              <tr key={d.ref}>
                <td className={`${td} font-mono`}>{d.ref}</td>
                <td className={`${td} tabular-nums`}>{fmtNum(d.suggested)}</td>
                <td className={`${td} tabular-nums`}>{fmtNum(d.chosen)}</td>
                <td className={td}>
                  <div className="h-2 min-w-20 overflow-hidden rounded bg-brand-100" title={`được chọn ${pct(1 - d.declined_rate)}`}>
                    <div className="h-full bg-brand-500" style={{ width: pct(1 - d.declined_rate) }} />
                  </div>
                </td>
              </tr>
            ))}
          </Card>
          <Card gap="proposals" title="Đề xuất đã gửi chủ" headers={["Loại", "Đích", "Trạng thái", "Gửi lúc"]} empty={props.length === 0}>
            {props.map((p, i) => {
              const s = proposalStatus(p.status);
              return (
                <tr key={i} data-consult-proposal={p.status}>
                  <td className={td}>{PROPOSAL_KIND_LABEL[p.kind] ?? p.kind}</td>
                  <td className={td}>{p.target_label}</td>
                  <td className={td}>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </td>
                  <td className={`${td} text-ink-soft`}>{new Date(p.sent_at).toLocaleString("vi-VN")}</td>
                </tr>
              );
            })}
          </Card>
        </div>
      )}
      <p className="mt-3 text-[12px] leading-relaxed text-ink-soft">
        Cell chỉ soạn nháp từ khoảng trống lặp ≥ 3 lần (tối đa 5 đề xuất/ngày) và gửi về site; chủ duyệt ở Automation › Năng lực trợ lý › Đề xuất. Trạng thái là lúc site nhận - cell không tự sửa site.
      </p>
    </div>
  );
}
