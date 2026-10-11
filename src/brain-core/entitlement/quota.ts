import { threadUnitsToday, unitsToday } from "../usage/counters.js";
import type { ToolCapability } from "./schema.js";

/**
 * Quota theo capability (PHASE-0.85 §Z3/§Z4.4, S85-A4): `per_day` và `per_thread_day` đều đọc từ sổ
 * bền (`tenant_usage_counters`/`tool_usage`) - Z3 dựng `per_day` trước, Z4.4 đóng TODO của Z3 bằng
 * cách trỏ `per_thread_day` sang `tool_usage` (mới có dữ liệu từ Z4) thay bộ đếm RAM tạm ban đầu.
 *
 * KHÔNG tự ghi nhận ở đây (khác bản Z3 - đã bỏ nhánh "ghi nhận lạc quan lúc kiểm"): `checkQuota` giờ
 * CHỈ ĐỌC, việc GHI là của `recordToolUsage`/`meterTool` (tool-usage.ts) SAU khi lời gọi thật thành
 * công - đúng thứ tự nhân quả (kiểm trước khi gọi, ghi sau khi gọi), và tránh đếm hai lần một tool
 * gọi tool bị chặn ở bước khác rồi không bao giờ chạy tới `meterTool`.
 */

export type QuotaDecision =
  | { ok: true }
  | { ok: false; code: "tool_quota_reached"; scope: "day" | "thread_day"; limit: number; used: number };

export async function checkQuota(input: {
  tenantId: number;
  accountId: string;
  threadId: string;
  tool: string;
  wantUnits: number;
  cap: ToolCapability;
  now: Date;
  tz: string;
}): Promise<QuotaDecision> {
  if (typeof input.cap.per_day === "number") {
    const used = await unitsToday(input.tenantId, input.tool, input.now, input.tz);
    if (used + input.wantUnits > input.cap.per_day) {
      return { ok: false, code: "tool_quota_reached", scope: "day", limit: input.cap.per_day, used };
    }
  }

  if (typeof input.cap.per_thread_day === "number") {
    const used = await threadUnitsToday(input.tenantId, input.accountId, input.threadId, input.tool, input.now, input.tz);
    if (used + input.wantUnits > input.cap.per_thread_day) {
      return { ok: false, code: "tool_quota_reached", scope: "thread_day", limit: input.cap.per_thread_day, used };
    }
  }

  return { ok: true };
}
