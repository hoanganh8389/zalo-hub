// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 vòng 4 (doc 66) — tra một số điện thoại trên Zalo (zca findUser) khi danh bạ không có.
import type { API } from "zca-js";
import { getTuningForAccount, botTimeZone } from "../config/runtime-tuning-settings.js";
import { tryReserveProactiveSlot } from "../scheduler/proactive-send-counter-store.js";
import { createLogger } from "../shared/logger.js";
import { todayKey } from "../shared/zone-time.js";

const log = createLogger("outreach-phone-lookup");

/** Hàng bộ đếm trần tra số - dùng lại bảng proactive_send_counters, thread_id giả không trùng UID nào */
export const PHONE_LOOKUP_COUNTER = "*phone-lookup";

export type PhoneLookupHit = { uid: string; name: string };
/** `hit` = null ⇒ Zalo không có người dùng với số này (hoặc người đó tắt tìm theo số); `capped` ⇒ hết trần hôm nay; `off` ⇒ đã tắt; `error` ⇒ lỗi mạng/phiên */
export type PhoneLookupResult = { status: "found"; hit: PhoneLookupHit } | { status: "none" | "capped" | "off" | "error" };

/** Cùng một số hỏi lại trong 10 phút (chủ gõ lại, model gọi lại) không tốn thêm lượt và không thêm request tới Zalo */
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; result: PhoneLookupResult }>();

export function resetPhoneLookupCache(): void {
  cache.clear();
}

/** Số VN → dạng 0xxxxxxxxx mà `findUser` nhận ("+84 973 878 338" → "0973878338") */
export function toLocalPhone(digits: string): string {
  const d = digits.replace(/\D/g, "");
  if (d.startsWith("84") && d.length >= 11) return `0${d.slice(2)}`;
  return d.startsWith("0") ? d : `0${d}`;
}

/**
 * Hỏi Zalo số điện thoại này là ai. CHỈ TÌM - không gửi, không kết bạn. Có trần/ngày (OUTREACH_PHONE_LOOKUPS_PER_DAY) giành NGUYÊN TỬ,
 * có đệm 10 phút, không bao giờ ném. Kết quả không tự thành bạn bè hay thread: người tìm được vẫn là "chưa từng nhắn" nên KHÔNG gửi được
 * (D120-16) - cell chỉ báo cho chủ biết "đã thấy người này trên Zalo".
 * `find` tiêm vào để test không gọi Zalo thật.
 */
export async function lookupPhoneOnZalo(
  p: { accountId: string; phoneDigits: string; now: Date },
  find: (local: string) => Promise<{ uid?: string; display_name?: string; zalo_name?: string } | undefined | null>,
): Promise<PhoneLookupResult> {
  try {
    const max = getTuningForAccount(p.accountId, "OUTREACH_PHONE_LOOKUPS_PER_DAY");
    if (max <= 0) return { status: "off" };
    const local = toLocalPhone(p.phoneDigits);
    if (local.length < 9 || local.length > 12) return { status: "none" };
    const key = `${p.accountId}:${local}`;
    const cached = cache.get(key);
    if (cached && p.now.getTime() - cached.at < CACHE_TTL_MS) return cached.result;
    const dayKey = todayKey(botTimeZone(), p.now);
    if (!(await tryReserveProactiveSlot(p.accountId, PHONE_LOOKUP_COUNTER, dayKey, max))) return { status: "capped" };
    let result: PhoneLookupResult;
    try {
      const u = await find(local);
      const uid = String(u?.uid ?? "");
      result = /^\d{3,32}$/.test(uid) ? { status: "found", hit: { uid, name: String(u?.display_name || u?.zalo_name || "").slice(0, 120) || "(không tên)" } } : { status: "none" };
    } catch (err) {
      // Zalo trả lỗi khi số không có tài khoản / người đó tắt tìm theo số - coi là "không thấy", không phải lỗi hệ thống
      log.info({ accountId: p.accountId, err: err instanceof Error ? err.message : String(err) }, "Tra số trên Zalo không ra người");
      result = { status: "none" };
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: p.now.getTime(), result });
    return result;
  } catch (err) {
    log.warn({ accountId: p.accountId, err }, "Tra số trên Zalo lỗi");
    return { status: "error" };
  }
}

/** Bọc API thật của zca-js thành hàm `find` */
export const zaloFinder = (api: API) => (local: string) => api.findUser(local) as Promise<{ uid?: string; display_name?: string; zalo_name?: string }>;
