/**
 * Tính uptime % theo cửa sổ bất kỳ từ danh sách khoảng `account_presence`
 * (PHASE-0.85 §Z5, S85-A8). Module THUẦN - không chạm DB/env - để test nhanh
 * và để route (Z6) dùng lại không cần mock DB.
 */

export type Interval = { state: "up" | "down" | "unknown"; since: string; until: string | null };

export type UptimeResult = {
  uptime_pct: number;
  disconnects: number;
  longest_down_s: number;
  /** Có khoảng `unknown` (cell tự tắt hẳn) trong cửa sổ này không - UI hiện cảnh báo "thiếu dữ liệu" */
  gaps: boolean;
};

/**
 * `up` vào tử số. `down` không vào tử số, mỗi khoảng `down` cắt trong cửa sổ
 * tính là MỘT lần rớt. `unknown` không vào tử số nhưng CÓ vào mẫu số
 * (`to - from`, luôn cố định bất kể có dữ liệu hay không) và bật `gaps`.
 * Khoảng thời gian KHÔNG có dòng nào phủ (trước dòng đầu tiên, giữa hai
 * dòng nếu có lỗ ghi) cũng tính như `unknown`: không cộng tử số, có cộng mẫu
 * số, bật `gaps` - im lặng dữ liệu và tắt hẳn cell về bản chất là một.
 */
export function computeUptime(intervals: Interval[], from: Date, to: Date): UptimeResult {
  const fromMs = from.getTime();
  const toMs = to.getTime();
  const windowMs = Math.max(0, toMs - fromMs);
  if (windowMs === 0) return { uptime_pct: 0, disconnects: 0, longest_down_s: 0, gaps: false };

  const sorted = [...intervals].sort((a, b) => a.since.localeCompare(b.since));
  let upMs = 0;
  let disconnects = 0;
  let longestDownMs = 0;
  let gaps = false;
  let coveredUntil = fromMs;

  for (const iv of sorted) {
    const s = Math.max(fromMs, Date.parse(iv.since));
    const e = Math.min(toMs, iv.until ? Date.parse(iv.until) : toMs);
    if (e <= s) continue;
    if (s > coveredUntil) gaps = true; // lỗ giữa 2 khoảng (hoặc trước khoảng đầu) - không ai ghi gì trong đoạn này
    coveredUntil = Math.max(coveredUntil, e);

    const dur = e - s;
    if (iv.state === "up") {
      upMs += dur;
    } else if (iv.state === "down") {
      disconnects += 1;
      longestDownMs = Math.max(longestDownMs, dur);
    } else {
      gaps = true;
    }
  }
  if (coveredUntil < toMs) gaps = true; // lỗ sau khoảng cuối tới hết cửa sổ

  return {
    uptime_pct: Math.round((upMs / windowMs) * 10000) / 100,
    disconnects,
    longest_down_s: Math.round(longestDownMs / 1000),
    gaps,
  };
}

/**
 * Cửa sổ yêu cầu bắt đầu trước khi số được tạo ⇒ tính từ lúc tạo (20-LANES
 * §Z5): số chưa tồn tại thì không có gì để "chưa có dữ liệu" - không phải lỗ.
 * Caller (route Z6) gọi hàm này để cắt `from` trước khi đưa vào `computeUptime`.
 */
export function clipWindowStart(from: Date, accountCreatedAt: Date): Date {
  return from < accountCreatedAt ? accountCreatedAt : from;
}
