/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 11:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C4 — tab Gói dữ liệu: loại · chế độ · của ai · bản · tính đến · kéo lúc · mục · trạng thái ·
// thanh dung lượng / trần của client · [Xem] 20 mục đầu đã che theo tenant-redact · [Tải lại] (= kéo cả số, như nút đầu trang).
import { useCallback, useEffect, useState } from "react";
import { clientMcpApi, type ClientMcpPacks } from "../../dashboard-api-client";
import { fmtNum } from "../../shared/client-tree";
import { Badge, EmptyRow, TableShell } from "../../shared/ui-bits";
import { clockOf, fmtBytes, notebookCardsText, PACK_SCOPE_LABEL, packStatus, pctOf, type NotebookCardRow } from "../client-mcp-labels";

export function PacksTab({ tenantId, accountId, onPull, onCount }: { tenantId: number; accountId: string; onPull: () => Promise<void>; onCount?: (n: number) => void }) {
  const [data, setData] = useState<ClientMcpPacks | null>(null);
  const [loi, setLoi] = useState("");
  const [mau, setMau] = useState<{ kind: string; text: string } | null>(null);

  const tai = useCallback(() => {
    clientMcpApi
      .packs(tenantId, accountId)
      .then((d) => {
        setData(d);
        setLoi("");
        onCount?.(d.items.length);
      })
      .catch((e: Error) => setLoi(e.message));
  }, [tenantId, accountId, onCount]);
  useEffect(tai, [tai]);

  async function xem(kind: string) {
    if (mau?.kind === kind) return setMau(null);
    try {
      const r = await clientMcpApi.packSample(tenantId, accountId, kind);
      // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — catalog_map: "Xem mẫu" = 3 nhóm đầu (bản đồ nhóm, không có món)
      const n = kind === "catalog_map" ? 3 : 20;
      // [2026-10-12 01:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P32 — notebook_meta: thẻ sổ (chủ đề + tags + trạng thái skeleton) trước JSON
      const cards = kind === "notebook_meta" && !r.redacted ? `${notebookCardsText(r.items as NotebookCardRow[])}\n\n` : "";
      setMau({ kind, text: `${r.redacted ? "Đã che dữ liệu riêng của client (S81-X1a). " : ""}${cards}${fmtNum(Math.min(n, r.total))} / ${fmtNum(r.total)} ${kind === "catalog_map" ? "nhóm" : "mục"} đầu:\n${JSON.stringify(r.items.slice(0, n), null, 2)}` });
    } catch (e) {
      setMau({ kind, text: e instanceof Error ? e.message : String(e) });
    }
  }

  const used = data?.tenant_bytes ?? 0;
  const cap = data?.cap_bytes ?? 0;
  const pct = pctOf(used, cap);

  return (
    <div data-client-mcp-tab="packs">
      <div className="mb-3 gc-card px-4 py-3" data-client-mcp-budget={pct}>
        <div className="mb-1.5 flex justify-between text-[12px] text-ink-soft">
          <span>Gói dữ liệu cell đang giữ của client</span>
          <span className="tabular-nums">
            {fmtBytes(used)} / {fmtBytes(cap)}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-tile">
          <div className={`h-full rounded-full ${pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} />
        </div>
      </div>

      {loi && <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-700">{loi}</div>}

      <TableShell headers={["Gói", "Chế độ", "Của ai", "Bản", "Dữ liệu tính đến", "Kéo lúc", "Mục", "Trạng thái", ""]} minWidth={980}>
        {data && data.items.length === 0 && data.missing.length === 0 && <EmptyRow colSpan={9} text="Cell chưa giữ gói nào của số này" />}
        {(data?.items ?? []).flatMap((p) => {
          const st = packStatus(p.status);
          const isMap = p.kind === "catalog_map"; // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU1 — dòng bản đồ nhóm hàng (mockup ②)
          return [
            <tr key={`${p.kind}-${p.scope}`} className={`border-b border-line/60 last:border-0 ${isMap ? "bg-brand-50/60" : ""}`} data-client-mcp-pack={p.kind} data-client-mcp-pack-status={p.status}>
              <td className="px-4 py-2.5 font-mono text-[13px] text-ink">
                {p.kind}
                {isMap && (
                  <span className="ml-1.5 align-middle">
                    <Badge tone="red" dot={false}>
                      mới
                    </Badge>
                  </span>
                )}
              </td>
              <td className="px-4 py-2.5 text-[13px] text-ink-soft">{p.mode}</td>
              <td className="px-4 py-2.5 text-[13px] text-ink-soft">{PACK_SCOPE_LABEL[p.scope] ?? p.scope}</td>
              <td className="px-4 py-2.5 font-mono text-[12px] text-ink">{p.version || "-"}</td>
              <td className="px-4 py-2.5 text-[12px] text-ink-soft">{clockOf(p.as_of)}</td>
              <td className="px-4 py-2.5 text-[12px] text-ink-soft">{clockOf(p.fetched_at)}</td>
              <td className="px-4 py-2.5 tabular-nums text-ink" {...(isMap ? { "data-catalog-map-groups": p.items } : {})}>
                {fmtNum(p.items)} {isMap ? "nhóm " : ""}
                <span className="text-[11px] text-ink-soft">
                  · {fmtBytes(p.bytes)}
                  {p.cap ? ` / ${fmtBytes(p.cap)}` : ""}
                </span>
              </td>
              <td className="px-4 py-2.5">
                <Badge tone={st.tone}>{st.label}</Badge>
              </td>
              <td className="px-4 py-2.5 text-right">
                {p.status === "site_newer" ? (
                  <button type="button" onClick={() => void onPull().then(tai)} className="text-[13px] font-medium text-brand-700 hover:underline">
                    Tải lại
                  </button>
                ) : (
                  <button type="button" onClick={() => void xem(p.kind)} className="text-[13px] font-medium text-brand-700 hover:underline" data-client-mcp-action="pack-sample">
                    {isMap ? "Xem mẫu" : "Xem"}
                  </button>
                )}
              </td>
            </tr>,
            mau?.kind === p.kind ? (
              <tr key={`${p.kind}-mau`} className="border-b border-line/60 bg-tile/40">
                <td colSpan={9} className="px-4 py-3">
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-[12px] text-ink-soft">{mau.text}</pre>
                </td>
              </tr>
            ) : null,
          ];
        })}
        {(data?.missing ?? []).map((m) => {
          const st = packStatus(m.status);
          return (
            <tr key={`miss-${m.kind}`} className="border-b border-line/60 text-ink-soft last:border-0" data-client-mcp-pack={m.kind} data-client-mcp-pack-status={m.status}>
              <td className="px-4 py-2.5 font-mono text-[13px]">{m.kind}</td>
              <td className="px-4 py-2.5 text-[13px]">{m.mode}</td>
              <td className="px-4 py-2.5">-</td>
              <td className="px-4 py-2.5">-</td>
              <td className="px-4 py-2.5">-</td>
              <td className="px-4 py-2.5">-</td>
              <td className="px-4 py-2.5">0</td>
              <td className="px-4 py-2.5">
                <Badge tone={st.tone}>{st.label}</Badge>
              </td>
              <td />
            </tr>
          );
        })}
      </TableShell>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-soft">
        Trạng thái lấy từ báo cáo kéo gói gần nhất: mới · không đổi · vượt trần (giữ bản cũ) · gói sai chủ (không lưu) · Hub không trả lời. "Xem" mở 20 mục đầu, đã che dữ liệu riêng của client.
        {(data?.items ?? []).some((p) => p.kind === "catalog_map") && " Gói catalog_map là bản đồ nhóm hàng (≤ 200 nhóm, ≤ 32 KB, không chứa món); chỉ tóm tắt cấp 1 (≤ 1,5 KB) vào prompt khi lượt có ý định sản phẩm."}
      </p>
    </div>
  );
}
