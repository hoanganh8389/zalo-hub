import { getDb } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { dayKey } from "./day-key.js";

/**
 * Bộ đếm BỀN theo (tenant, ngày, tool) - PHASE-0.85 §Z3 (S85-A4), thay bộ đếm RAM trước đây (mất khi
 * restart). Mỗi lời gọi `addUnits` CỘNG DỒN ở tầng SQL (`units = units + EXCLUDED.units`) - đúng dưới
 * ghi đồng thời, không đọc-sửa-ghi hai bước. `unitsToday` cache RAM 10 s (đủ ngắn để quota per_day
 * không lệch quá xa dưới tải cao, đủ dài để tránh dội DB mỗi lần model gọi tool liên tục).
 */

const CACHE_MS = 10_000;
const cache = new Map<string, { units: number; at: number }>();

function cacheKey(tenantId: number, day: string, tool: string): string {
  return `${tenantId}:${day}:${tool}`;
}

export async function addUnits(t: {
  tenantId: number;
  tool: string;
  units: number;
  isError: boolean;
  now: Date;
  tz: string;
}): Promise<void> {
  const day = dayKey(t.now, t.tz);
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "tenant_usage_counters",
        insert: ["tenant_id", "day", "tool", "units", "requests", "errors"],
        conflict: ["tenant_id", "day", "tool"],
        update: {
          units: "units + EXCLUDED.units",
          requests: "requests + EXCLUDED.requests",
          errors: "errors + EXCLUDED.errors",
        },
      },
      db.dialect,
    ),
    [t.tenantId, day, t.tool, t.units, 1, t.isError ? 1 : 0],
  );
  // Xoá cache thay vì tự cộng vào - `addUnits` có thể chạy song song ở nhiều tiến trình cell (nhiều số
  // trên cùng CSDL, D-L29), tự cộng RAM ở đây sẽ lệch với giá trị DB thật của tiến trình khác.
  cache.delete(cacheKey(t.tenantId, day, t.tool));
}

/** Tổng `units` đã dùng trong ngày (múi giờ `tz`) - đọc cache RAM trước, hết hạn mới chạm DB. */
export async function unitsToday(tenantId: number, tool: string, now: Date, tz: string): Promise<number> {
  const day = dayKey(now, tz);
  const key = cacheKey(tenantId, day, tool);
  const hit = cache.get(key);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.units;

  const row = await getDb().get<{ units: number }>(
    "SELECT units FROM tenant_usage_counters WHERE tenant_id = ? AND day = ? AND tool = ?",
    [tenantId, day, tool],
  );
  const units = Number(row?.units ?? 0);
  cache.set(key, { units, at: now.getTime() });
  return units;
}

/** Chỉ dùng cho test - buộc lần đọc kế tiếp chạm DB thay vì trả cache cũ */
export function resetUnitsCache(): void {
  cache.clear();
}

const threadCache = new Map<string, { units: number; at: number }>();

function threadCacheKey(tenantId: number, accountId: string, threadId: string, tool: string, day: string): string {
  return `${tenantId}:${accountId}:${threadId}:${tool}:${day}`;
}

/**
 * Tổng `units` MỘT KHÁCH (thread) đã dùng trong ngày - PHASE-0.85 §Z4.4 (S85-A4, đóng TODO của Z3):
 * đọc thẳng từ `tool_usage` (đã có 1 dòng/lời gọi từ Z4) qua index `idx_tu_thread`, thay bộ đếm RAM
 * tạm của Z3. Cùng cơ chế cache RAM 10s với `unitsToday`.
 */
export async function threadUnitsToday(
  tenantId: number,
  accountId: string,
  threadId: string,
  tool: string,
  now: Date,
  tz: string,
): Promise<number> {
  const day = dayKey(now, tz);
  const key = threadCacheKey(tenantId, accountId, threadId, tool, day);
  const hit = threadCache.get(key);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.units;

  const row = await getDb().get<{ units: number }>(
    "SELECT COALESCE(SUM(units), 0) AS units FROM tool_usage WHERE tenant_id = ? AND account_id = ? AND thread_id = ? AND tool = ? AND day = ?",
    [tenantId, accountId, threadId, tool, day],
  );
  const units = Number(row?.units ?? 0);
  threadCache.set(key, { units, at: now.getTime() });
  return units;
}

/** Chỉ dùng cho test */
export function resetThreadUnitsCache(): void {
  threadCache.clear();
}
