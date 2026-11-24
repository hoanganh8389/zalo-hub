import type { CapReason } from "./capability.js";

/**
 * PHASE-0.89 S89-Q3 - the sentence a user/model/panel gets for a quota flag the Hub pushed. Pure (no env/DB): the timezone
 * is a parameter. The cell never counts quotas; it only repeats what the Hub's snapshot says.
 */

/** "00:00 ngày 06/10/2026" in `tz` (null when `iso` is not a date) */
export function formatResetTime(iso: string | undefined, tz = "Asia/Ho_Chi_Minh"): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23" }).formatToParts(new Date(ms));
  } catch {
    return null;
  }
  const p = (t: string): string => parts.find((x) => x.type === t)?.value ?? "";
  return `${p("hour")}:${p("minute")} ngày ${p("day")}/${p("month")}/${p("year")}`;
}

/** Vietnamese text of `quota_reached` (label optional), with the reset time when the snapshot gave one */
export function quotaReachedText(resetsAt: string | undefined, label?: string, tz?: string): string {
  const what = label ? `công cụ "${label}"` : "công cụ này";
  const at = formatResetTime(resetsAt, tz);
  return `Hạn mức trong ngày của ${what} đã dùng hết${at ? `, sẽ mở lại lúc ${at}` : ", sẽ mở lại vào ngày mới"}. Nói thật với người dùng là hôm nay chưa dùng thêm được.`;
}

/** Text for a denied capability when the reason has a user-facing sentence of its own (today only `quota_reached`); else null */
export function capReasonText(reason: CapReason, resetsAt?: string, label?: string, tz?: string): string | null {
  return reason === "quota_reached" ? quotaReachedText(resetsAt, label, tz) : null;
}
