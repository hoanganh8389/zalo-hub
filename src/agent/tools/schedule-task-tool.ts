import { tool } from "ai";
import { createLogger } from "../../shared/logger.js";
import { doCancel, doCreate, doCreateMany, doList, doSetEnabled, doUpdate } from "./schedule-task-actions.js";
import { SCHEDULE_TASK_DESCRIPTION } from "./schedule-task-tool-description.js";
import { scheduleTaskInputSchema } from "./schedule-task-tool-schema.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import type { ToolContext } from "./index.js";

/**
 * Tool cho model tự đặt/xem/sửa/hủy lịch nhắc hoặc lịch chạy agent qua hội
 * thoại (mục 7, `thiet-ke-scheduler.md`). Logic từng action nằm ở
 * `schedule-task-actions.ts`, schema Zod ở `schedule-task-tool-schema.ts` -
 * tách ra để file này chỉ còn phần wiring `tool()`, không lẫn "làm như thế
 * nào" vào "tool này là gì".
 *
 * PHẠM VI THREAD nằm ở TẦNG STORE (`scheduled-job-store.ts`), không phải ở
 * đây: mọi hàm get/update/delete của store đã tự ràng buộc
 * `(accountId, threadId)` trong SQL WHERE, nên dù logic action ở đây có lỡ
 * quên kiểm gì thì store vẫn chặn được IDOR.
 *
 * `runsInScheduledTurn: false` (khai ở `tool-catalog-action.ts`) - luật số 1
 * của Hermes: job không được đẻ job.
 */
const log = createLogger("schedule-task");

/** a direct code call of the cell flow (toolCallId "cell-flow-…", set only by agent-loop flow deps; never a model call: the schema strips the key) that already holds the owner's explicit order */
const systemConfirmed = (input: unknown, opts: unknown): boolean =>
  !!input && typeof input === "object" && (input as { system_confirmed?: unknown }).system_confirmed === true && String((opts as { toolCallId?: unknown } | undefined)?.toolCallId ?? "").startsWith("cell-flow-");

export function createScheduleTaskTool(ctx: ToolContext) {
  return tool({
    description: SCHEDULE_TASK_DESCRIPTION,
    inputSchema: scheduleTaskInputSchema,
    execute: async (input, opts) => {
      try {
        switch (input.action) {
          // `await` bắt buộc: các action giờ chạy async trên cổng DB, không
          // await thì lỗi SQL bay qua try/catch này thành unhandled rejection
          case "create":
            return await doCreate(ctx, input);
          case "create_many":
            return await doCreateMany(ctx, input.items, input.invalid); // [2026-10-26 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14
          case "list":
            return await doList(ctx, input.scope ?? "thread"); // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B10
          // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9 — cancel / update show a confirm card first (D145-10). `system_confirmed` is
          // NOT in the schema: a model call is parsed by inputSchema (unknown keys stripped), so only a direct code call (outreach-flow "huỷ nhắc", which
          // already has the owner's explicit order) can carry it and skip the card.
          case "cancel":
            return await doCancel(ctx, input.id, { confirmToken: input.confirm_token, system: systemConfirmed(input, opts) });
          case "update":
            return await doUpdate(ctx, input, { system: systemConfirmed(input, opts) });
          case "pause":
          case "resume":
            return await doSetEnabled(ctx, input.id, input.action === "resume");
        }
      } catch (err) {
        // Trả thông báo cho model diễn giải, không throw ra agent loop - cùng
        // luật với web_search/read_image (lỗi hạ tầng không được giết cả lượt)
        const reason = err instanceof Error ? err.message : String(err);
        log.error({ err, action: input.action }, "Tool schedule_task lỗi");
        return ketQuaLoi(
          `Thao tác lịch hẹn thất bại (${reason}). Nói thật với người dùng, đừng coi như đã làm xong.`,
        );
      }
    },
  });
}
