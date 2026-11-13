/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:41 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C3 — tab Tools MCP: chip principal (Chủ/Nhân sự/Khách) · bảng tools/list ·
// [Gọi lại tools/list] · [Gọi thử] CHỈ tool đọc. Tool "chỉ hệ thống" = cell tự gọi (CELL_SYSTEM_MCP_TOOLS), không đưa cho model.
import { useCallback, useEffect, useState } from "react";
import { clientMcpApi, type ClientMcpCalls, type ClientMcpPrincipal, type ClientMcpTool, type ClientMcpTools } from "../../dashboard-api-client";
import { FilterChips, fmtNum } from "../../shared/client-tree";
import { Badge, EmptyRow, TableShell } from "../../shared/ui-bits";
import { clockOf, PRINCIPAL_LABEL } from "../client-mcp-labels";

// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — cột Nhóm + Vai (mockup ③): vai site khai trong _meta.bizcity.roles; khách chỉ khi Guru mở
const ROLE_LABEL: Record<string, string> = { owner: "chủ", staff: "NV", customer: "khách (Guru mở)" };
const GROUP_LABEL: Record<string, string> = { knowledge: "knowledge", action: "action" };
const TOOL_NOTE: Record<string, string> = { "commerce.search_products": "trả consult-result@1 · chỉ đọc · ≤ 5 món", "registry.proposal.submit": "cell tự gọi, model không thấy" };

function CallTestBox({ tenantId, accountId, tool, principal, onClose }: { tenantId: number; accountId: string; tool: ClientMcpTool; principal: ClientMcpPrincipal; onClose: () => void }) {
  const [args, setArgs] = useState(() => JSON.stringify(Object.fromEntries(tool.params.filter((p) => p.required).map((p) => [p.name, ""])), null, 2));
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  async function goi() {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(args || "{}") as Record<string, unknown>;
    } catch {
      setOut("Tham số phải là JSON hợp lệ");
      return;
    }
    setBusy(true);
    try {
      const r = await clientMcpApi.callTest(tenantId, accountId, tool.name, parsed, principal);
      setOut(JSON.stringify(r, null, 2));
    } catch (e) {
      setOut(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <tr className="border-b border-line/60 bg-tile/40" data-client-mcp-calltest={tool.name}>
      <td colSpan={8} className="px-4 py-3">
        <div className="mb-1 text-[12px] font-semibold text-ink">Gọi thử {tool.name} (chỉ đọc, qua Hub pipe như lượt thật)</div>
        <textarea value={args} onChange={(e) => setArgs(e.target.value)} rows={4} className="gc-input w-full font-mono text-[12px]" />
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => void goi()} disabled={busy} className="rounded-lg bg-brand-500 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            {busy ? "Đang gọi..." : "Gọi"}
          </button>
          <button type="button" onClick={onClose} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-ink-soft hover:bg-tile">
            Đóng
          </button>
        </div>
        {out && <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-[12px] text-ink-soft">{out}</pre>}
      </td>
    </tr>
  );
}

// [2026-10-12 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 (doc 70 §3.1c) — ngăn "Lần gọi gần nhất": lần gọi MCP thật (do model hoặc do tool của cell),
// tham số đã parse (đã che), số mục, bytes, mã lỗi, as_of, mẫu kết quả nếu số giữ mẫu. Dữ liệu trong RAM của cell: mất khi khởi động lại.
export function LastCallBox({ tenantId, accountId, tool, onClose }: { tenantId: number; accountId: string; tool: string; onClose: () => void }) {
  const [data, setData] = useState<ClientMcpCalls | null>(null);
  const [loi, setLoi] = useState("");
  useEffect(() => {
    clientMcpApi.calls(tenantId, accountId, tool).then(setData).catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId, tool]);
  const last = data?.items[0];
  return (
    <tr className="border-b border-line/60 bg-tile/40" data-client-mcp-lastcall={tool}>
      <td colSpan={8} className="px-4 py-3 text-[13px]">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-semibold text-ink">Lần gọi gần nhất · {tool}</span>
          <button type="button" onClick={onClose} className="text-[12px] text-ink-soft hover:underline">
            Đóng
          </button>
        </div>
        {loi && <div className="text-red-700">{loi}</div>}
        {data && !last && <div className="text-ink-soft">Chưa có lần gọi nào từ lúc cell khởi động (giữ tối đa {data.max} lần gần nhất của số này, chỉ trong bộ nhớ).</div>}
        {last && (
          <div className="grid gap-1.5" data-client-mcp-lastcall-ok={String(last.result.ok)}>
            <div className="text-ink-soft">
              {new Date(last.at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} · {last.guest ? "khách (Guru)" : "chủ / nhân sự"} · lượt <span className="font-mono">{last.turnId.slice(0, 18)}</span> · {last.ms} ms
            </div>
            <div>
              <span className="text-ink-soft">Tham số đã parse: </span>
              <code className="break-all font-mono text-[12px] text-ink" data-client-mcp-lastcall-args>
                {JSON.stringify(last.args)}
              </code>
            </div>
            <div className="text-ink">
              {last.result.ok ? <Badge tone="green">ok</Badge> : <Badge tone="red">{last.result.code ?? "lỗi"}</Badge>}
              <span className="ml-2 text-ink-soft">
                {last.result.items !== undefined ? `${last.result.items} mục · ` : ""}
                {fmtNum(last.result.bytes)} bytes{last.result.as_of ? ` · dữ liệu tính đến ${new Date(last.result.as_of).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}` : ""}
              </span>
            </div>
            {last.sample ? (
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-[12px] text-ink-soft">{last.sample}</pre>
            ) : (
              <div className="text-[12px] text-ink-soft">{last.redacted ? "Nội dung bị ẩn theo chế độ riêng tư của số." : data?.samples_enabled ? "Không có mẫu (lượt khách hoặc gọi lỗi)." : "Số này tắt giữ mẫu kết quả (tuning MCP_CALL_SAMPLES)."}</div>
            )}
            {data && data.items.length > 1 && <div className="text-[12px] text-ink-soft">Trước đó: {data.items.slice(1, 6).map((x) => `${new Date(x.at).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} ${x.result.ok ? "ok" : x.result.code ?? "lỗi"}${x.result.items !== undefined ? ` (${x.result.items})` : ""}`).join(" · ")}</div>}
          </div>
        )}
      </td>
    </tr>
  );
}

export function ToolsTab({ tenantId, accountId, onCount }: { tenantId: number; accountId: string; onCount?: (n: number) => void }) {
  const [principal, setPrincipal] = useState<ClientMcpPrincipal>("owner");
  const [data, setData] = useState<ClientMcpTools | null>(null);
  const [loi, setLoi] = useState("");
  const [moThu, setMoThu] = useState<string | null>(null);
  const [moGoi, setMoGoi] = useState<string | null>(null);

  const tai = useCallback(
    (refresh = false) => {
      clientMcpApi
        .tools(tenantId, accountId, principal, refresh)
        .then((d) => {
          setData(d);
          setLoi("");
          onCount?.(d.tools.length);
        })
        .catch((e: Error) => setLoi(e.message));
    },
    [tenantId, accountId, principal, onCount],
  );
  useEffect(() => tai(false), [tai]);

  return (
    <div data-client-mcp-tab="tools">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <FilterChips<ClientMcpPrincipal>
          label="Xem như:"
          value={principal}
          onChange={(v) => setPrincipal((v || "owner") as ClientMcpPrincipal)}
          options={(["owner", "staff", "guest"] as const).map((p) => ({ value: p, label: PRINCIPAL_LABEL[p] }))}
        />
        <div className="flex items-center gap-2 text-[12px] text-ink-soft">
          <span>
            tools/list lúc {clockOf(data?.listed_at)} · cache {Math.round((data?.ttl_ms ?? 60000) / 1000)} giây
          </span>
          <button type="button" onClick={() => tai(true)} className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-tile" data-client-mcp-action="relist">
            ↻ Gọi lại tools/list
          </button>
        </div>
      </div>

      {loi && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}
      {data && !data.available && (
        <div className="mb-3 rounded-lg border border-line bg-tile px-3 py-2 text-[13px] text-ink-soft">
          {data.reason === "no_staff" ? "Số này chưa có nhân sự nào được chủ cấp chế độ - không có danh sách cho vai Nhân sự." : "Số này chưa có chủ tài khoản (owner agent) - cell không có principal để hỏi tools/list."}
        </div>
      )}
      {data?.ok === false && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">Lần tools/list gần nhất lỗi{data.code ? `: ${data.code}` : ""} - lượt thật trả lời bằng gói (giảm cấp).</div>}

      <TableShell headers={["Tool (tên trên site)", "Loại", "Nhóm", "Vai", "Model thấy?", "Tham số", "Gọi 24h", ""]} minWidth={1040}>
        {data && data.tools.length === 0 && <EmptyRow colSpan={8} text={data.listed_at ? "tools/list trả về rỗng cho vai này" : "Chưa có lần tools/list nào - bấm Gọi lại tools/list"} />}
        {(data?.tools ?? []).flatMap((t) => [
          <tr key={t.name} className="border-b border-line/60 last:border-0" data-client-mcp-tool={t.name} data-client-mcp-visible={t.visible} data-client-mcp-kind={t.kind}>
            <td className="px-4 py-2.5 font-mono text-[13px] text-ink" title={TOOL_NOTE[t.name]}>
              {t.name}
              {t.name === "commerce.search_products" && (
                <span className="ml-1.5 align-middle">
                  <Badge tone="red" dot={false}>
                    mới
                  </Badge>
                </span>
              )}
              {TOOL_NOTE[t.name] && <div className="mt-0.5 font-sans text-[11px] text-ink-soft">{TOOL_NOTE[t.name]}</div>}
            </td>
            <td className="px-4 py-2.5">
              <Badge tone={t.kind === "read" ? "gray" : "amber"} dot={false}>
                {t.kind === "read" ? "đọc" : "ghi"}
              </Badge>
            </td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft" data-client-mcp-tool-group={t.group || ""}>
              {t.visible === "system" ? "hệ thống" : GROUP_LABEL[t.group ?? ""] || "-"}
            </td>
            <td className="px-4 py-2.5 text-[12px] text-ink-soft" data-client-mcp-tool-roles={(t.roles ?? []).join(",")}>
              {t.visible === "system" ? "-" : (t.roles ?? []).length ? (t.roles ?? []).map((r) => ROLE_LABEL[r] ?? r).join(" · ") : "chủ · NV"}
            </td>
            <td className="px-4 py-2.5">{t.visible === "system" ? <Badge tone="gray">chỉ hệ thống</Badge> : <Badge tone="green">có</Badge>}</td>
            <td className="px-4 py-2.5 font-mono text-[12px] text-ink-soft">{t.params.length ? t.params.map((p) => `${p.name}${p.required ? "*" : ""}`).join(", ") : "-"}</td>
            <td className="px-4 py-2.5 tabular-nums text-ink">{fmtNum(t.calls_24h)}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right">
              <button type="button" onClick={() => setMoGoi(moGoi === t.name ? null : t.name)} className="mr-3 text-[13px] font-medium text-ink-soft hover:underline" data-client-mcp-action="last-call">
                Lần gọi gần nhất
              </button>
              {t.can_test && (
                <button type="button" onClick={() => setMoThu(moThu === t.name ? null : t.name)} className="text-[13px] font-medium text-brand-700 hover:underline" data-client-mcp-action="call-test">
                  Gọi thử
                </button>
              )}
            </td>
          </tr>,
          moThu === t.name ? <CallTestBox key={`${t.name}-test`} tenantId={tenantId} accountId={accountId} tool={t} principal={principal} onClose={() => setMoThu(null)} /> : null,
          moGoi === t.name ? <LastCallBox key={`${t.name}-last`} tenantId={tenantId} accountId={accountId} tool={t.name} onClose={() => setMoGoi(null)} /> : null,
        ])}
      </TableShell>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-soft">
        Đúng danh sách cell nhận qua tools/list của Hub pipe cho vai đang chọn. Dòng "chỉ hệ thống" là tool cell tự gọi - không đưa cho model. Khách vãng lai chỉ thấy các tool kiến thức + kịch bản mà Guru mở cho khách. Nút "Gọi thử" chỉ có ở tool đọc; tool ghi không gọi thử ở đây.
      </p>
    </div>
  );
}
