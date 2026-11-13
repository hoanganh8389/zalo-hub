import { dayKey } from "../usage/day-key.js";
import { threadUnitsToday } from "../usage/counters.js";
import { toolsOfCapability } from "../providers/capability-keys.js";
import type { ToolCapability } from "./schema.js";

/**
 * PHASE-0.139 S139-HB16 - `per_thread_day` ("/khách/ngày", Nhóm 3 of the plan form) enforced by the CELL, per customer thread
 * per local day (the snapshot's `tz`, default `USAGE_TZ`). The Hub cannot do it (its `tool_usage` events carry no thread, R-B2B2C).
 *
 * Two sources are combined with `max` (never summed, so a call is never counted twice):
 *   1. durable - `tool_usage` rows of the thread (`threadUnitsToday`, restart-safe, the SAME units the cell reports to the Hub as
 *      `tool_usage` events; cached 10 s);
 *   2. in-process - one reserved unit per ADMITTED call (`reserveThreadCall`), which closes the 10 s cache lag and the window between
 *      admit and `recordToolUsage`, and covers tools that never write `tool_usage`. A call that fails gives its unit back (`releaseThreadCall`).
 * The in-process part is lost on restart (the durable part is not). Owner / staff / system principals are never limited.
 */

export const PER_CUSTOMER_DAY_REACHED = "per_customer_day_reached" as const;

const MAX_ENTRIES = 5_000;
const counts = new Map<string, number>();

export type ThreadDayId = { tenantId: number; accountId: string; threadId: string; capKey: string; now: Date; tz: string };

function keyOf(i: ThreadDayId): string {
  return `${i.tenantId}|${i.accountId}|${i.threadId}|${i.capKey}|${dayKey(i.now, i.tz)}`;
}

/** The limit that applies: a positive finite number, else undefined (missing / null / 0 / negative = no limit) */
export function threadDayLimitOf(cap: ToolCapability | null | undefined): number | undefined {
  const n = cap?.per_thread_day;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
}

export type ThreadDayDecision = { ok: true } | { ok: false; code: typeof PER_CUSTOMER_DAY_REACHED; limit: number; used: number; message: string; hint: string };

/** Read-only check (R-ERROR-UX denial: code + Vietnamese message + hint). `label` is the tool name shown to the model. */
/** `slot`: the number `reserveThreadCall` returned for THIS call (1 = first of the day) - reserve-then-check means parallel calls get distinct slots and cannot overshoot; omitted ⇒ plain read of the count */
export async function checkThreadDay(i: ThreadDayId & { limit: number; label: string; slot?: number }): Promise<ThreadDayDecision> {
  let durable = 0;
  for (const tool of toolsOfCapability(i.capKey)) durable += await threadUnitsToday(i.tenantId, i.accountId, i.threadId, tool, i.now, i.tz);
  const used = Math.max(i.slot !== undefined ? i.slot - 1 : (counts.get(keyOf(i)) ?? 0), durable);
  if (used < i.limit) return { ok: true };
  return {
    ok: false,
    code: PER_CUSTOMER_DAY_REACHED,
    limit: i.limit,
    used,
    message: `Khách này đã dùng hết ${i.limit} lượt "${i.label}" trong hôm nay theo gói dịch vụ.`,
    hint: "Nói thật với khách là hôm nay đã hết lượt cho việc này, mời khách quay lại vào ngày mai; vẫn có thể giúp bằng cách khác không cần công cụ này.",
  };
}

/** Reserve one unit at admit time; returns this call's slot number. Bounded: past MAX_ENTRIES the oldest keys (insertion order) go first. */
export function reserveThreadCall(i: ThreadDayId): number {
  const k = keyOf(i);
  const slot = (counts.get(k) ?? 0) + 1;
  counts.set(k, slot);
  if (counts.size > MAX_ENTRIES) {
    const today = `|${dayKey(i.now, i.tz)}`;
    for (const key of [...counts.keys()]) if (!key.endsWith(today)) counts.delete(key); // other days first
    for (const key of counts.keys()) {
      if (counts.size <= MAX_ENTRIES * 0.9) break;
      counts.delete(key); // then oldest-inserted
    }
  }
  return slot;
}

export function releaseThreadCall(i: ThreadDayId): void {
  const k = keyOf(i);
  const n = counts.get(k);
  if (n === undefined) return;
  if (n <= 1) counts.delete(k);
  else counts.set(k, n - 1);
}

/** Tests only */
export function resetThreadDayCounts(): void {
  counts.clear();
}
export function threadDayCountsSize(): number {
  return counts.size;
}
