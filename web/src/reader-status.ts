// [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 (owner 07/12: "không có trạng thái nào để theo dõi việc đã đẩy thành công về zalo-hub để chạy ocr") — the reader's view of one
// tenant, in words, for the doc-reads page. Pure (no DOM, no fetch): unit-tested from the cell's node tests. Codes stay visible next to the words (R-ERR).
export type EntryMetaTenantStat = { tenant_id: number; at?: string; pending_total: number | null; none_total: number | null; failed_total: number | null; queued?: number; outcomes?: Record<string, number>; via?: "number" | "web_home"; plan_closed?: string; nudged_at?: string };
export const PLAN_REASON_VI: Record<string, string> = {
  snapshot_missing: "Hub chưa gửi quyền gói của key này tới máy đọc",
  snapshot_expired: "quyền gói trên máy đọc đã quá hạn, chờ Hub gửi lại",
  key_inactive: "key không còn hiệu lực",
  budget_exhausted: "gói đã hết ngân sách",
  plan_expired: "gói đã hết hạn",
};
export function readerStatusText(stat: EntryMetaTenantStat | null, everyMin: number, now = Date.now()): { tone: "ok" | "warn" | "bad"; text: string } {
  if (!stat) return { tone: "warn", text: `Máy đọc chưa quét Kho của tenant này từ lúc khởi động: tenant chưa có số Zalo sẵn sàng và chưa có web home có chủ (site chưa đẩy, hoặc chưa ai được giao chế độ trợ lý). Nhịp quét ${everyMin} phút.` };
  const ago = (iso?: string) => (iso ? `${Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))} phút trước` : "—");
  const via = stat.via === "web_home" ? "qua web home (Kho của chủ site)" : "qua số Zalo";
  const parts = [`Quét ${via} lúc ${ago(stat.at)}`, `chờ đọc ${stat.pending_total ?? "—"}`, `vừa xếp hàng ${stat.queued ?? 0}`];
  if (stat.failed_total) parts.push(`lỗi ${stat.failed_total}`);
  parts.push(stat.nudged_at ? `site báo có tệp mới ${ago(stat.nudged_at)}` : "site chưa báo tệp mới (chờ nhịp quét)");
  if (stat.plan_closed) return { tone: "bad", text: `Không đọc được: ${PLAN_REASON_VI[stat.plan_closed] ?? "gói từ chối"} (${stat.plan_closed}). ${parts.join(" · ")}` };
  return { tone: "ok", text: parts.join(" · ") };
}
