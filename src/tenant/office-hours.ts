import { DateTime } from "luxon";
import type { OfficeHours } from "../config/account-store.js";

/**
 * Guard giờ trực (1c-6, D-L17): ngoài giờ ⇒ bot im (chỉ ghi history), kể cả
 * lượt theo lịch. Module THUẦN - nhận `now` + zone để test không cần giả đồng hồ.
 *
 * `days` nhận cả khoá số (0 = CN … 6 = T7, theo JS `getDay`) lẫn tên
 * (`mon`…`sun`) - WP gửi dạng nào cũng hiểu. Khoảng `["08:00","17:00"]` tính
 * theo giờ địa phương của `timezone` (mặc định BOT_TIMEZONE).
 */

const TEN_NGAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function phutCua(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const p = Number(m[2]);
  if (h < 0 || h > 24 || p < 0 || p > 59) return null;
  return h * 60 + p;
}

function khoangCuaNgay(oh: OfficeHours, weekday: number): [string, string][] {
  for (const [k, v] of Object.entries(oh.days ?? {})) {
    const kk = k.trim().toLowerCase();
    const n = /^\d$/.test(kk) ? Number(kk) : TEN_NGAY[kk.slice(0, 3)];
    if (n === weekday && Array.isArray(v)) return v;
  }
  return [];
}

/**
 * Đang trong giờ trực không. `officeHours` null hoặc `enabled=false` ⇒ luôn
 * trực. Ngày không có khoảng nào ⇒ nghỉ cả ngày. Khoảng qua đêm (22:00–02:00)
 * hiểu là tới 02:00 hôm sau.
 */
export function isWithinOfficeHours(
  officeHours: OfficeHours | null | undefined,
  now: Date,
  defaultZone: string,
): boolean {
  if (!officeHours || !officeHours.enabled) return true;
  const zone = officeHours.timezone || defaultZone;
  const dt = DateTime.fromJSDate(now, { zone });
  if (!dt.isValid) return true;
  // luxon: weekday 1 = Mon … 7 = Sun ⇒ JS getDay
  const weekday = dt.weekday % 7;
  const phut = dt.hour * 60 + dt.minute;

  const homNay = khoangCuaNgay(officeHours, weekday);
  for (const [a, b] of homNay) {
    const ta = phutCua(a);
    const tb = phutCua(b);
    if (ta === null || tb === null) continue;
    if (ta <= tb ? phut >= ta && phut < tb : phut >= ta) return true;
  }
  // Khoảng qua đêm của hôm QUA còn kéo sang sáng nay
  const homQua = khoangCuaNgay(officeHours, (weekday + 6) % 7);
  for (const [a, b] of homQua) {
    const ta = phutCua(a);
    const tb = phutCua(b);
    if (ta === null || tb === null || ta <= tb) continue;
    if (phut < tb) return true;
  }
  return false;
}
