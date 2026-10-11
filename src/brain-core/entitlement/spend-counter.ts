import { getDb } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { brainLogger } from "../log.js";

const log = brainLogger("spend-counter");

/**
 * A2.5 (R-PF-7) - chi tiêu cục bộ GIỮA hai snapshot. Hub chỉ biết chi tiêu tới lúc đẩy snapshot
 * (`budget.remaining_usd`); trong khoảng tới snapshot kế tiếp, cell tự cộng `cost_usd` của từng lời
 * gọi và tự dừng khi vượt.
 *
 * PHASE-0.85 §Z3 (S85-A4): BỀN qua restart (trước đây chỉ RAM, mất khi cell khởi động lại giữa ngày).
 * Giữ NGUYÊN chữ ký API cũ (`resetSpend`/`addSpend`/`spentSince` đồng bộ) - hai chỗ gọi `spentSince`
 * (store.ts `evaluate()`, tenant-tool-policy.ts) không await được từ vị trí gọi. Ghi DB CHẠY NỀN
 * (fire-and-forget, RAM là sự thật ngay lập tức); đọc lại từ DB khi cache RAM TRỐNG cho tenant đó
 * (`hydrateSpend`, gọi từ `evaluate()` - luôn chạy TRƯỚC mỗi lượt nên cache đã ấm khi `spentSince` cần
 * đọc đồng bộ ở bước sau, đúng nếp `peekSnapshot` đã dùng).
 */

const spent = new Map<number, { since: string; usd: number }>();
const hydrated = new Set<number>();

function persist(tenantId: number, since: string, usd: number): void {
  if (!since) return;
  const db = getDb();
  db.run(
    upsertSql(
      {
        table: "tenant_spend",
        insert: ["tenant_id", "snapshot_updated_at", "spent_usd"],
        conflict: ["tenant_id", "snapshot_updated_at"],
        update: { spent_usd: "EXCLUDED.spent_usd" },
      },
      db.dialect,
    ),
    [tenantId, since, usd],
  ).catch((err) => log.error({ err, tenantId }, "Không ghi được tenant_spend - RAM vẫn đúng, sẽ mất khi restart"));
}

/** Snapshot mới (updated_at khác) ⇒ bắt đầu đếm lại từ 0 */
export function resetSpend(tenantId: number, snapshotUpdatedAt: string): void {
  spent.set(tenantId, { since: snapshotUpdatedAt, usd: 0 });
  hydrated.add(tenantId); // reset tường minh coi như đã "nạp" - không cần đọc DB lại cho bản snapshot này
  persist(tenantId, snapshotUpdatedAt, 0);
}

export function addSpend(tenantId: number, usd: number | null | undefined): void {
  if (tenantId <= 0 || !usd || !Number.isFinite(usd) || usd <= 0) return;
  const cur = spent.get(tenantId) ?? { since: "", usd: 0 };
  cur.usd += usd;
  spent.set(tenantId, cur);
  persist(tenantId, cur.since, cur.usd);
}

/**
 * Nạp lại từ DB nếu tenant này CHƯA từng nạp trong tiến trình hiện tại (lần đầu sau khi restart).
 * Gọi từ `evaluate()` (store.ts) - luôn TRƯỚC `spentSince` trong cùng lượt, nên cache đã ấm khi
 * `toolDecisionForTenant` (tenant-tool-policy.ts) đọc đồng bộ ở bước sau.
 */
export async function hydrateSpend(tenantId: number, snapshotUpdatedAt: string): Promise<number> {
  if (hydrated.has(tenantId)) {
    return spentSince(tenantId, snapshotUpdatedAt);
  }
  hydrated.add(tenantId);
  const row = await getDb().get<{ spent_usd: number }>(
    "SELECT spent_usd FROM tenant_spend WHERE tenant_id = ? AND snapshot_updated_at = ?",
    [tenantId, snapshotUpdatedAt],
  );
  const usd = Number(row?.spent_usd ?? 0);
  // Không ghi đè nếu RAM đã có gì đó mới hơn (lượt khác đã cộng chi tiêu trong lúc câu SELECT này chạy)
  const cur = spent.get(tenantId);
  if (!cur || cur.since !== snapshotUpdatedAt) {
    spent.set(tenantId, { since: snapshotUpdatedAt, usd });
  }
  return spentSince(tenantId, snapshotUpdatedAt);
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
  hydrated.clear();
}
