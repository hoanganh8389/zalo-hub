/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 seam SEAM-5
// [2026-10-08 01:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B4 — nhật ký đồng bộ client ⇄ cell (doc 50 §3 tab "Nhật ký đồng bộ"): site báo đổi
// nhận được · kết quả kéo gói · kết quả tools/list. Bộ nhớ vòng trong tiến trình (như mcp-health, luật chủ "không bảng mới
// chỉ để xem"): 200 dòng/số, 7 ngày; restart là mất - chấp nhận. Không nội dung gói, không token, không hash người.

// [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — + job_result / job_due (thư của Lịch site: kết quả kịch bản, việc tới hạn). Thư đi theo KHOÁ (client), không theo số ⇒ ghi dưới
// `accountId = "*"` (BIZCITY_CLIENT_WIDE) và tab Log của mọi số trong client đều thấy.
export type BizcityClientSyncKind = "invalidate" | "pack_sync" | "tools_list" | "job_result" | "job_due";
export const BIZCITY_CLIENT_WIDE = "*";
export type BizcityClientSyncEntry = {
  at: string;
  kind: BizcityClientSyncKind;
  /** invalidate: kinds + reason · pack_sync: code + pulled/unchanged/errors/capped · tools_list: ok + tools + code */
  detail: Record<string, unknown>;
  ok: boolean;
};

export const CLIENT_SYNC_LOG_ROWS = 200;
export const CLIENT_SYNC_LOG_DAYS = 7;

const ring = new Map<string, BizcityClientSyncEntry[]>();
const keyOf = (tenantId: number, accountId: string) => `${tenantId}|${accountId}`;

export function bizcityNoteClientSync(tenantId: number, accountId: string, entry: Omit<BizcityClientSyncEntry, "at"> & { at?: string }): void {
  if (tenantId <= 0 || !accountId) return;
  const k = keyOf(tenantId, accountId);
  const list = ring.get(k) ?? [];
  list.push({ at: entry.at ?? new Date().toISOString(), kind: entry.kind, detail: entry.detail, ok: entry.ok });
  const cut = new Date(Date.now() - CLIENT_SYNC_LOG_DAYS * 86_400_000).toISOString();
  const kept = list.filter((e) => e.at >= cut);
  ring.set(k, kept.length > CLIENT_SYNC_LOG_ROWS ? kept.slice(kept.length - CLIENT_SYNC_LOG_ROWS) : kept);
}

/** Mới nhất trước; `kind` để lọc theo tab */
export function bizcityClientSyncLog(tenantId: number, accountId: string, o: { kind?: BizcityClientSyncKind; limit?: number } = {}): BizcityClientSyncEntry[] {
  const own = ring.get(keyOf(tenantId, accountId)) ?? [];
  // [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — dòng của cả client (thư Lịch) xen theo thời gian
  const wide = accountId === BIZCITY_CLIENT_WIDE ? [] : (ring.get(keyOf(tenantId, BIZCITY_CLIENT_WIDE)) ?? []);
  const list = wide.length ? [...own, ...wide].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) : own;
  const filtered = o.kind ? list.filter((e) => e.kind === o.kind) : list;
  const n = Math.min(CLIENT_SYNC_LOG_ROWS, Math.max(1, o.limit ?? 100));
  return filtered.slice(-n).reverse();
}

/** Lần cuối của mỗi loại cho một số (ô tổng của trang Client & MCP) */
export function bizcityClientSyncLast(tenantId: number, accountId: string): Partial<Record<BizcityClientSyncKind, BizcityClientSyncEntry>> {
  const out: Partial<Record<BizcityClientSyncKind, BizcityClientSyncEntry>> = {};
  for (const e of ring.get(keyOf(tenantId, accountId)) ?? []) out[e.kind] = e;
  return out;
}

/** Số đang có "site báo đổi" mà lần kéo sau đó chưa ok (⇒ chip "Cần xem") */
export function bizcityClientSyncPending(tenantId: number, accountId: string): boolean {
  const list = ring.get(keyOf(tenantId, accountId)) ?? [];
  let pending = false;
  for (const e of list) {
    if (e.kind === "invalidate") pending = true;
    else if (e.kind === "pack_sync" && e.ok) pending = false;
  }
  return pending;
}

export function bizcityResetClientSyncLogForTest(): void {
  ring.clear();
}
