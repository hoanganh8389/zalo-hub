/**
 * "Ngày" cho quota `per_day`/`per_thread_day` của tenant (PHASE-0.85 §Z3, S85-A4) - tính theo múi giờ
 * của SITE tenant (snapshot Hub gửi `tz`, mặc định `USAGE_TZ` env = `Asia/Ho_Chi_Minh`, D85-6), KHÔNG
 * theo giờ máy chủ cell. `Intl.DateTimeFormat` đã có sẵn trong Node, không thêm thư viện (đúng luật
 * "0 dependency mới" của phase này).
 */

const cache = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    cache.set(tz, f);
  }
  return f;
}

/** `YYYY-MM-DD` của `now` ở múi giờ `tz`. `tz` không hợp lệ ⇒ ném lỗi rõ ràng (fail loud, không âm thầm về UTC). */
export function dayKey(now: Date, tz: string): string {
  // en-CA formats as YYYY-MM-DD directly - tránh tự ráp lại từ parts (dễ lệch dấu phân cách theo locale).
  return formatter(tz).format(now);
}
