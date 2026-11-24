// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC0/LC1 — channel-turn-lifecycle@1 pha AFTER: các móc SAU lượt dùng chung cho mọi kênh
import { getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { bizcityPutPersonTrace } from "./memory-rollup.js";
import { maybeSummarizeThread, type SummarySignalsHook } from "./thread-summarizer.js";

/**
 * Pha AFTER của vòng đời lượt (doc 30 §3): chạy SAU khi câu trả lời đã được nhà cung cấp nhận, nền, nuốt lỗi.
 * Zalo / web / kênh ngoài đều gọi các hàm này - thêm một móc = sửa MỘT chỗ.
 * Phần sổ lượt (`openAgentTurn`/`finish`) vẫn ở từng bộ xử lý vì khác nhau theo kênh (xem doc 30 §7 L0).
 */

export type AfterTurnCtx = {
  accountId: string;
  threadId: string;
  /** "zalo" | "messenger" | web surface ... — ghi vào dấu vết người */
  platform: string;
  role: string;
  /** khóa người (bizcityPersonKeyOf); thiếu ⇒ không ghi dấu vết */
  personKey?: string;
  personName?: string;
  /** nhãn CRM đi cùng lượt tóm tắt (chỉ khách 1-1 có owner agent) */
  signals?: SummarySignalsHook;
  /** seam test / web-turn */
  summarize?: (accountId: string, threadId: string) => Promise<unknown>;
};

/** L4: dấu vết người (tên gọi · vai · kênh đã gặp), không LLM, nền */
export function bizcityAfterTurnPersonTrace(ctx: Pick<AfterTurnCtx, "accountId" | "platform" | "role" | "personKey" | "personName">): void {
  if (!ctx.personKey) return;
  void bizcityPutPersonTrace(ctx.accountId, ctx.personKey, { name: ctx.personName, role: ctx.role, platform: ctx.platform }).catch(() => {});
}

/** L2: tin đã rớt khỏi cửa sổ gộp vào summary (ngưỡng SUMMARY_TRIGGER_MESSAGES); không await, không bao giờ làm hỏng lượt */
export function bizcityAfterTurnSummarize(ctx: Pick<AfterTurnCtx, "accountId" | "threadId" | "signals" | "summarize">): void {
  void Promise.resolve()
    .then(() => (ctx.summarize ? ctx.summarize(ctx.accountId, ctx.threadId) : maybeSummarizeThread(ctx.accountId, ctx.threadId, undefined, ctx.signals)))
    .catch(() => {});
}

/** Tất cả móc sau lượt dùng chung (kênh ngoài gọi hàm này; Zalo/web gọi từng mảnh vì thứ tự gắn với sổ lượt của chúng) */
export function bizcityAfterTurn(ctx: AfterTurnCtx): void {
  bizcityAfterTurnPersonTrace(ctx);
  bizcityAfterTurnSummarize(ctx);
}

/** Cửa sổ lịch sử đưa vào prompt: MỘT số cho mọi kênh (history_limit của tenant, mặc định 20) */
export function bizcityHistoryWindow(accountId: string): number {
  return getTuningForAccount(accountId, "HISTORY_CONTEXT_LIMIT");
}
