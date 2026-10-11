import { getDb } from "../../db/index.js";
import { env } from "../../config/env.js";
import { startDailyTask } from "../../shared/daily-task-schedule.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("usage-retention");

/**
 * Dọn dữ liệu vận hành PHASE-0.85 cũ hơn `USAGE_RETENTION_DAYS` (D85-8, §Z7) -
 * cùng nhịp dọn media/trace (`media-store.ts`), chạy lúc khởi động + mỗi 24h.
 *
 * CHỈ xoá dòng đã ĐÓNG/HOÀN TẤT - không bao giờ xoá khoảng `account_presence`
 * đang mở (`until IS NULL`) hay cảnh báo đang mở (`resolved_at IS NULL`), dù
 * `since` của nó cũ hơn cutoff: dòng đang mở là trạng thái HIỆN TẠI, xoá đi thì
 * `computeUptime`/`/wp/brain/alerts` mất luôn manh mối gần nhất.
 *
 * `tenant_usage_counters` KHÔNG dọn ở đây - bảng nhỏ (tenant × ngày × tool),
 * giữ cố định 400 ngày qua job RIÊNG (`pruneUsageCounters`) vì cửa sổ giữ khác
 * hẳn `tool_usage` (D85-8: "tenant_usage_counters giữ 400 ngày (nhỏ)").
 */
const COUNTERS_RETENTION_DAYS = 400;

export async function pruneUsageData(retentionDays = env.USAGE_RETENTION_DAYS): Promise<{
  toolUsage: number;
  presence: number;
  alerts: number;
  counters: number;
}> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const cutoffCounters = new Date(Date.now() - COUNTERS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const db = getDb();
  const toolUsage = (await db.run("DELETE FROM tool_usage WHERE created_at < ?", [cutoff])).changes;
  const presence = (await db.run("DELETE FROM account_presence WHERE until IS NOT NULL AND until < ?", [cutoff])).changes;
  const alerts = (await db.run("DELETE FROM tenant_alerts WHERE resolved_at IS NOT NULL AND resolved_at < ?", [cutoff])).changes;
  const counters = (await db.run("DELETE FROM tenant_usage_counters WHERE day < ?", [cutoffCounters])).changes;
  return { toolUsage, presence, alerts, counters };
}

/** Dọn ngay lúc gọi + lặp lại mỗi 24h - cùng nếp `startMediaCleanupSchedule` */
export function startUsageRetentionSchedule(): void {
  startDailyTask("usage-retention", () => {
    void pruneUsageData()
      .then((r) => {
        if (r.toolUsage > 0 || r.presence > 0 || r.alerts > 0 || r.counters > 0) {
          log.info(r, "Đã dọn dữ liệu vận hành PHASE-0.85 hết hạn");
        }
      })
      .catch((err) => log.error({ err }, "Dọn dữ liệu vận hành lỗi - bỏ qua lượt này"));
  });
}
