/**
 * A2.5 (R-PF-7) - chi tiêu cục bộ GIỮA hai snapshot. Hub chỉ biết chi tiêu tới lúc đẩy snapshot (`budget.remaining_usd`);
 * trong khoảng tới snapshot kế tiếp, cell tự cộng `cost_usd` của từng lời gọi và tự dừng khi vượt. Chỉ ở RAM: restart
 * là về 0 - chấp nhận vì Hub đẩy snapshot mới theo nhịp và khi đổi gói (S81-H3); lệch tối đa một khoảng giữa hai lần đẩy.
 */

const spent = new Map<number, { since: string; usd: number }>();

/** Snapshot mới (updated_at khác) ⇒ bắt đầu đếm lại từ 0 */
export function resetSpend(tenantId: number, snapshotUpdatedAt: string): void {
  spent.set(tenantId, { since: snapshotUpdatedAt, usd: 0 });
}

export function addSpend(tenantId: number, usd: number | null | undefined): void {
  if (tenantId <= 0 || !usd || !Number.isFinite(usd) || usd <= 0) return;
  const cur = spent.get(tenantId) ?? { since: "", usd: 0 };
  cur.usd += usd;
  spent.set(tenantId, cur);
}

/** Đã tiêu bao nhiêu từ snapshot `snapshotUpdatedAt`; snapshot khác bản đang đếm ⇒ 0 */
export function spentSince(tenantId: number, snapshotUpdatedAt: string): number {
  const cur = spent.get(tenantId);
  if (!cur) return 0;
  // Bản đếm chưa gắn snapshot nào (cost ghi trước khi cổng đọc snapshot) vẫn tính cho snapshot hiện tại
  if (cur.since && cur.since !== snapshotUpdatedAt) return 0;
  return cur.usd;
}

export function resetSpendCounters(): void {
  spent.clear();
}
