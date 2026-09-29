import type { AccountConfig } from "../config/account-store.js";
import { botTimeZone } from "../config/runtime-tuning-settings.js";
import { isThreadPaused } from "../conversation/thread-store.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { isWithinOfficeHours } from "../tenant/office-hours.js";
import { tenantDeniedReason } from "../tenant/on-behalf-backoff.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * Các cổng chặn bot TRẢ LỜI (chạy SAU `shouldRespond`, chỉ khi nó bảo trả lời)
 * do PHASE-0.80 thêm - tin vẫn ghi history và vẫn forward về CRM
 * (`bot_skipped_reason` mang lý do). Thứ tự = rẻ trước, DB sau.
 *
 *   - `mode_manual`          account ở chế độ nhân viên trả lời (01 §5.5). PHASE-0.81 D-S81-3: `hybrid` ("Chỉ gợi ý")
 *                            = manual trên cell tới khi cell có đường nháp-về-CRM - không bao giờ tự trả lời.
 *   - `ai_disabled`          Hub tắt AI cho số vượt hạn mức (D-L36)
 *   - `ai_denied:<reason>`   PHASE-0.81 A2.4 (R-PF-7, R-BC-4): tenant không có snapshot C-1 còn hạn / `allowed:false` /
 *                            hết ngân sách (`snapshot_missing|snapshot_expired|<reason>|budget_exhausted`); hoặc đang lùi
 *                            sau một lần bị từ chối (10 §6)
 *   - `outside_office_hours` ngoài giờ trực (1c-6, D-L17)
 *   - `paused_manual_reply`  nhân viên vừa gõ tay trên thread (1a-7)
 *
 * Trả `null` = được trả lời.
 */
export async function lyDoChanBot(
  account: Pick<AccountConfig, "id" | "mode" | "aiEnabled" | "officeHours"> & { tenantId?: number },
  threadId: string,
  now = new Date(),
): Promise<string | null> {
  if (account.mode === "manual" || account.mode === "hybrid") return "mode_manual";
  if (!account.aiEnabled) return "ai_disabled";
  const tenantId = account.tenantId ?? tenantIdOf(account.id);
  if (tenantId > 0) {
    const quyen = await evaluate(tenantId, now.getTime());
    if (!quyen.ok) return `ai_denied:${quyen.reason}`;
  }
  const denied = tenantDeniedReason(account.id, now.getTime());
  if (denied) return `ai_denied:${denied}`;
  if (!isWithinOfficeHours(account.officeHours, now, botTimeZone())) return "outside_office_hours";
  if (await isThreadPaused(account.id, threadId, now.getTime())) return "paused_manual_reply";
  return null;
}
