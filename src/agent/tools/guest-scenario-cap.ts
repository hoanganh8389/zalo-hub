/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-4 — trần theo SỐ cho lượt khách gọi `automation.run_scenario`
import { botTimeZone, getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { refundProactiveSlot, tryReserveProactiveSlot } from "../../scheduler/proactive-send-counter-store.js";
import { todayKey } from "../../shared/zone-time.js";

/**
 * Mặc định 100 lần/ngày/số (`AUTOMATION_GUEST_RUNS_PER_DAY`, đè theo account như mọi trần khác). Đếm bền qua restart trong
 * `proactive_send_counters` bằng một "thread" tổng hợp của số (không trùng thread_id Zalo thật nào: UID Zalo chỉ có chữ số).
 * Giành suất NGUYÊN TỬ trước khi gọi site (hai khách cùng lúc không vượt trần), hoàn suất khi site không nhận thành công ⇒
 * chỉ lần gọi site thành công mới bị đếm. Lưới đỡ của cell; trần/người (R-APA-5) vẫn do site giữ.
 */
export const BIZCITY_GUEST_SCENARIO_CAP_THREAD = "#automation_guest_run";

/** Câu khách nhận khi số đã đủ trần hôm nay */
export const BIZCITY_GUEST_SCENARIO_CAP_TEXT = "Hôm nay cửa hàng đã nhận đủ yêu cầu tự động, bạn thử lại ngày mai nhé.";

export type BizCityGuestScenarioSlot = { ok: true; release: () => Promise<void> } | { ok: false };

/** Giành một suất của ngày cho số `accountId`; hết suất ⇒ `{ok:false}` (KHÔNG gọi site) */
export async function bizcityReserveGuestScenarioRun(accountId: string, now: Date = new Date(), timeZone: string = botTimeZone()): Promise<BizCityGuestScenarioSlot> {
  const day = todayKey(timeZone, now);
  const max = getTuningForAccount(accountId, "AUTOMATION_GUEST_RUNS_PER_DAY");
  if (!(await tryReserveProactiveSlot(accountId, BIZCITY_GUEST_SCENARIO_CAP_THREAD, day, max))) return { ok: false };
  return { ok: true, release: () => refundProactiveSlot(accountId, BIZCITY_GUEST_SCENARIO_CAP_THREAD, day) };
}
