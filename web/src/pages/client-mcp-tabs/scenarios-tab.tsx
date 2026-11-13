/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C5 — tab Kịch bản: gói automation đang giữ · dòng cam "site báo bản mới" ·
// ScenarioDrawer (input giàu, missing[], dòng gợi ý) KHÔNG có nút sửa - site là nguồn duy nhất (giống R-GURU-SOURCE).
import { useCallback, useEffect, useState } from "react";
import { clientMcpApi, type ClientMcpScenario, type ClientMcpScenarios } from "../../dashboard-api-client";
import { fmtNum } from "../../shared/client-tree";
import { Badge, EmptyRow, TableShell } from "../../shared/ui-bits";
import { clockOf, inputSourceLabel } from "../client-mcp-labels";

function ScenarioDrawer({ s, domain, onClose }: { s: ClientMcpScenario; domain: string; onClose: () => void }) {
  const required = s.inputs.filter((i) => i.required).map((i) => i.name);
  const hint =
    s.status === "not_configured"
      ? `- «${s.name}» (\`${s.slug}\`) — CHƯA DÙNG ĐƯỢC: ${s.missing.map((m) => m.label).join(" ")} Nói thật, không gọi.`
      : `- «${s.name}» (\`${s.slug}\`)${s.target ? ` — đăng vào: ${s.target.label}` : ""}${required.length ? ` — cần: ${required.join(", ")}` : ""}${s.effects.includes("publish_shop") ? " — tác động ra ngoài: đọc lại và hỏi xác nhận" : ""}`;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/30" onClick={onClose} data-client-mcp-drawer={s.slug}>
      <aside className="h-full w-full max-w-xl overflow-y-auto bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[17px] font-semibold text-ink">{s.name}</h3>
            <p className="font-mono text-[12px] text-ink-soft">{s.slug}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-line px-3 py-1 text-[13px] text-ink-soft hover:bg-tile">
            Đóng
          </button>
        </div>
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-ink-soft">Trạng thái</dt>
          <dd>{s.status === "usable" ? <Badge tone="green">dùng được</Badge> : <Badge tone="amber">chưa dùng được</Badge>}</dd>
          <dt className="text-ink-soft">Vai</dt>
          <dd className="text-ink">{s.roles.join(", ") || "-"}</dd>
          <dt className="text-ink-soft">Ai dùng</dt>
          <dd className="text-ink">{s.audience === "guest" ? "Khách vãng lai" : "Chủ & nhân sự"}</dd>
          <dt className="text-ink-soft">Tác động</dt>
          <dd className="text-ink">{s.effects.join(", ") || "-"}</dd>
          <dt className="text-ink-soft">Từ khoá</dt>
          <dd className="text-ink">{s.keywords.join(" · ") || "-"}</dd>
          <dt className="text-ink-soft">Kênh đăng</dt>
          <dd className="text-ink">{s.target?.label ?? "-"}</dd>
          <dt className="text-ink-soft">rev</dt>
          <dd className="font-mono text-ink">{s.item_rev || "-"}</dd>
        </dl>
        {s.missing.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            {s.missing.map((m) => (
              <div key={m.key}>
                ⚠ {m.label} <span className="text-[11px] text-amber-700">({m.who_fixes === "owner" ? "chủ sửa" : m.who_fixes === "staff" ? "nhân sự sửa" : "site sửa"})</span>
              </div>
            ))}
          </div>
        )}
        <h4 className="mb-1.5 mt-4 text-[12px] font-semibold uppercase tracking-wider text-ink-soft">Input</h4>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-ink-soft">
                <th className="px-2 py-1.5">Tên</th>
                <th className="px-2 py-1.5">Nhãn</th>
                <th className="px-2 py-1.5">Kiểu</th>
                <th className="px-2 py-1.5">Bắt buộc</th>
                <th className="px-2 py-1.5">Nguồn</th>
                <th className="px-2 py-1.5">Câu hỏi</th>
              </tr>
            </thead>
            <tbody>
              {s.inputs.map((i) => (
                <tr key={i.name} className="border-b border-line/60 last:border-0">
                  <td className="px-2 py-1.5 font-mono text-ink">{i.name}</td>
                  <td className="px-2 py-1.5 text-ink">{i.label ?? "-"}</td>
                  <td className="px-2 py-1.5 text-ink-soft">{i.type ?? "-"}</td>
                  <td className="px-2 py-1.5">{i.required ? "✓" : ""}</td>
                  <td className="px-2 py-1.5 text-ink-soft">{inputSourceLabel(i.source)}</td>
                  <td className="px-2 py-1.5 text-ink-soft">{i.ask ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h4 className="mb-1.5 mt-4 text-[12px] font-semibold uppercase tracking-wider text-ink-soft">Dòng gợi ý model nhận khi khớp</h4>
        <pre className="whitespace-pre-wrap rounded-lg bg-tile px-3 py-2 text-[12px] text-ink">{hint}</pre>
        <p className="mt-4 text-[12px] text-ink-soft">
          Muốn sửa? Mở Automation › Năng lực trợ lý trên {domain || "website của client"}. Cell không sửa kịch bản.
        </p>
      </aside>
    </div>
  );
}

export function ScenariosTab({ tenantId, accountId, domain, onPull, onCount }: { tenantId: number; accountId: string; domain: string; onPull: () => Promise<void>; onCount?: (n: number) => void }) {
  const [data, setData] = useState<ClientMcpScenarios | null>(null);
  const [loi, setLoi] = useState("");
  const [mo, setMo] = useState<ClientMcpScenario | null>(null);

  const tai = useCallback(() => {
    clientMcpApi
      .scenarios(tenantId, accountId)
      .then((d) => {
        setData(d);
        setLoi("");
        onCount?.(d.items.length);
      })
      .catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId, onCount]);
  useEffect(tai, [tai]);

  return (
    <div data-client-mcp-tab="scenarios">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <span className="font-semibold text-ink">
          Kịch bản Automation {data?.pack ? <span className="font-mono text-ink-soft">(gói automation {data.pack.version}, kéo {clockOf(data.pack.fetched_at)})</span> : null}
        </span>
        {data?.site_newer && (
          <span className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-amber-900" data-client-mcp-site-newer="1">
            Site đã báo bản mới - cell còn giữ bản cũ
            <button type="button" onClick={() => void onPull().then(tai)} className="rounded-md border border-amber-200 bg-surface px-2 py-0.5 text-[12px] font-medium text-amber-900 hover:bg-amber-100">
              Tải lại gói
            </button>
          </span>
        )}
      </div>
      {loi && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}
      {data?.code === "pack_missing" && (
        <div className="mb-3 rounded-lg border border-line bg-tile px-3 py-2 text-[13px] text-ink-soft">Cell chưa giữ gói automation của số này (site chưa có Automation, hoặc chưa kéo lần nào).</div>
      )}
      <TableShell headers={["Slug", "Tên", "Trạng thái", "Vai", "Từ khoá", "Input", "Tác động", "rev", "Khớp 24h"]} minWidth={1080}>
        {data && data.items.length === 0 && <EmptyRow colSpan={9} text="Không có kịch bản nào trong gói" />}
        {(data?.items ?? []).map((s) => (
          <tr key={s.slug} onClick={() => setMo(s)} className="cursor-pointer border-b border-line/60 last:border-0 hover:bg-tile/40" data-client-mcp-scenario={s.slug} data-client-mcp-scenario-status={s.status}>
            <td className="px-4 py-2.5 font-mono text-[13px] text-ink">{s.slug}</td>
            <td className="px-4 py-2.5 text-[13px] text-ink">{s.name}</td>
            <td className="px-4 py-2.5">{s.status === "usable" ? <Badge tone="green">dùng được</Badge> : <Badge tone="amber">chưa dùng được</Badge>}</td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft">{s.roles.join(", ")}</td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft">{s.keywords.slice(0, 3).join(" · ")}</td>
            <td className="px-4 py-2.5 font-mono text-[12px] text-ink-soft">{s.inputs.map((i) => `${i.name}${i.required ? "*" : ""}`).join(", ")}</td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft">{s.effects.join(", ")}</td>
            <td className="px-4 py-2.5 font-mono text-[12px] text-ink-soft">{s.item_rev || "-"}</td>
            <td className="px-4 py-2.5 tabular-nums text-ink">{fmtNum(s.matches_24h)}</td>
          </tr>
        ))}
      </TableShell>
      <p className="mt-3 text-[12px] text-ink-soft">Bấm một dòng ⇒ ngăn chi tiết: input đầy đủ, thiếu gì, câu gợi ý đúng như model sẽ nhận. Không có nút sửa - site là nguồn duy nhất.</p>
      {mo && <ScenarioDrawer s={mo} domain={domain} onClose={() => setMo(null)} />}
    </div>
  );
}
