import { streamText } from "ai";
import { chayStream } from "../agent/stream-text-result.js";
import { createLogger } from "../shared/logger.js";
import { getDb } from "../db/index.js";
import { getThreadSummary, setThreadSummary } from "./thread-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";

const log = createLogger("thread-summarizer");

/**
 * Memory lớp 2 (compaction thu nhỏ của OpenClaw): tin cũ rớt khỏi cửa sổ replay
 * được gộp dần vào 1 summary per thread, inject lại vào system prompt - hội thoại
 * dài vẫn giữ được mạch mà không phình prompt.
 *
 * Chạy SAU khi bot đã trả lời (fire-and-forget) nên không làm chậm phản hồi;
 * lỗi summary không được phá lượt chat.
 */

type BacklogRow = { id: number; role: string; sender_name: string | null; content: string };

/**
 * Phần thuần (test được không cần LLM): gom tin đã rớt khỏi window mà summary
 * chưa phủ. `fromScratch: true` (dùng cho "Backup sâu") bỏ qua oldSummary/coversTo
 * ĐANG LƯU - tóm lại từ tin đầu tiên ngoài cửa sổ replay.
 */
export async function collectSummaryBacklog(
  accountId: string,
  threadId: string,
  opts?: { fromScratch?: boolean },
): Promise<{ backlog: BacklogRow[]; oldSummary: string; coversTo: number }> {
  const stored = await getThreadSummary(accountId, threadId);
  const oldSummary = opts?.fromScratch ? "" : stored.summary;
  const coversTo = opts?.fromScratch ? 0 : stored.coversTo;

  // Tin thứ N mới nhất - mọi tin có id nhỏ hơn là "ngoài cửa sổ replay"
  const windowStart = await getDb().get<{ id: number }>(
    "SELECT id FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?",
    [accountId, threadId, getTuning("HISTORY_CONTEXT_LIMIT") - 1],
  );
  if (!windowStart) return { backlog: [], oldSummary, coversTo };

  const backlog = await getDb().all<BacklogRow>(
    `SELECT id, role, sender_name, content FROM messages
     WHERE account_id = ? AND thread_id = ? AND id > ? AND id < ?
     ORDER BY id`,
    [accountId, threadId, coversTo, windowStart.id],
  );
  return { backlog: backlog.map((b) => ({ ...b, id: Number(b.id) })), oldSummary, coversTo };
}

export type SummaryGenerator = (prompt: string, ctx: { accountId: string; threadId: string }) => Promise<string>;

const defaultGenerator: SummaryGenerator = async (prompt, ctx) => {
  // Import động để tránh vòng import (llm-provider -> ... -> thread-store).
  // Model phân giải theo AGENT của account (PHASE-0.80): thread của tenant phải
  // tóm tắt bằng đường on-behalf, không được dùng khoá của cell.
  // PHASE-0.81 A3.5a: tenant = tenant của ACCOUNT, mục đích `summary` (model/trần/mức nghĩ của C-2), tôn trọng snapshot
  // C-1 (không quyền ⇒ không tóm tắt - ném để maybeSummarizeThread nuốt), ghi usage có chi phí (C-3).
  const { resolveLanguageModel, resolveReasoningOptions } = await import("../agent/llm-provider.js");
  const { getAccount } = await import("../config/account-store.js");
  const { getAgentForAccount } = await import("../config/agent-store.js");
  const { tenantOfTurn } = await import("../brain-core/tenant-of-turn.js");
  const { evaluate } = await import("../brain-core/entitlement/store.js");
  const { BrainDeniedError } = await import("../brain-core/llm/errors.js");
  const { tenantOutputCap } = await import("../brain-core/llm/tenant-model.js");
  const { sumUsage } = await import("../brain-core/usage/read-usage.js");
  const { recordSideCallUsage } = await import("../brain-core/usage/record.js");
  const account = await getAccount(ctx.accountId);
  const agent = await getAgentForAccount(account?.agentId ?? "");
  const tenantId = account ? tenantOfTurn(account, agent) : 0;
  if (tenantId > 0) {
    const quyen = await evaluate(tenantId);
    if (!quyen.ok) throw new BrainDeniedError(quyen.reason);
  }
  const override = { ...agent, tenantId, purpose: "summary" };
  const batDau = Date.now();
  const result = await chayStream(
    (onError) =>
      streamText({
        model: resolveLanguageModel(override, { accountId: ctx.accountId, threadId: ctx.threadId }),
        prompt,
        maxOutputTokens: tenantOutputCap(tenantId, "summary", 1024),
        ...(tenantId > 0 ? { providerOptions: resolveReasoningOptions(override) } : {}),
        maxRetries: 1,
        onError,
      }),
    (loi) => log.warn({ err: loi }, "streamText phát lỗi khi tóm tắt thread"),
  );
  if (tenantId > 0) {
    await recordSideCallUsage({ tenantId, accountId: ctx.accountId, purpose: "summary", model: result.response.modelId, usage: sumUsage(result.steps), startedAt: batDau });
  }
  return result.text.trim();
};

export function buildSummaryPrompt(oldSummary: string, backlog: BacklogRow[]): string {
  const lines = backlog.map((m) => {
    const name = m.role === "assistant" ? "Bot" : (m.sender_name ?? "Người dùng");
    return `${name}: ${m.content}`;
  });
  return [
    "Bạn đang duy trì bản tóm tắt một cuộc hội thoại Zalo dài để bot nhớ mạch chuyện.",
    "Gộp TÓM TẮT HIỆN TẠI và ĐOẠN HỘI THOẠI MỚI thành tóm tắt mới, tiếng Việt, tối đa 300 từ.",
    "Giữ: tên người, quyết định, sở thích, việc đã hứa, thông tin cá nhân quan trọng. Bỏ: chào hỏi xã giao.",
    "Chỉ trả về nội dung tóm tắt, không mở bài.",
    "",
    `TÓM TẮT HIỆN TẠI:\n${oldSummary || "(chưa có)"}`,
    "",
    `ĐOẠN HỘI THOẠI MỚI:\n${lines.join("\n")}`,
  ].join("\n");
}

/** Gọi sau mỗi lượt trả lời. Chỉ tốn 1 LLM call khi backlog đủ lớn. */
export async function maybeSummarizeThread(
  accountId: string,
  threadId: string,
  generate: SummaryGenerator = defaultGenerator,
): Promise<boolean> {
  try {
    const { backlog, oldSummary } = await collectSummaryBacklog(accountId, threadId);
    if (backlog.length < getTuning("SUMMARY_TRIGGER_MESSAGES")) return false;

    const newSummary = await generate(buildSummaryPrompt(oldSummary, backlog), { accountId, threadId });
    if (!newSummary) return false;

    await setThreadSummary(accountId, threadId, newSummary, backlog[backlog.length - 1]!.id);
    log.debug({ accountId, threadId, folded: backlog.length }, "Đã gộp tin cũ vào summary");
    return true;
  } catch (err) {
    // Summary hỏng không được ảnh hưởng lượt chat - lần sau thử lại
    log.warn({ accountId, threadId, err }, "Tóm tắt thread thất bại - bỏ qua");
    return false;
  }
}

/**
 * "Backup sâu" (nút dashboard): tóm tắt lại TOÀN BỘ backlog từ đầu. KHÔNG tự
 * ghi DB - caller (`memory-backup.ts`) quyết định ghi vào `memories` hay
 * `threads.summary`.
 */
export async function regenerateThreadSummaryFromScratch(
  accountId: string,
  threadId: string,
  generate: SummaryGenerator = defaultGenerator,
): Promise<{ summary: string; coversTo: number } | null> {
  const { backlog, oldSummary } = await collectSummaryBacklog(accountId, threadId, { fromScratch: true });
  if (backlog.length === 0) return null;

  const summary = await generate(buildSummaryPrompt(oldSummary, backlog), { accountId, threadId });
  if (!summary) return null;

  return { summary, coversTo: backlog[backlog.length - 1]!.id };
}
