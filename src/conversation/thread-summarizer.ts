import { streamText } from "ai";
import { chayStream } from "../agent/stream-text-result.js";
import { createLogger } from "../shared/logger.js";
import { getDb } from "../db/index.js";
import { getThreadSummary, getThreadType, setThreadSummary } from "./thread-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { bizcityParseSignals, SIGNAL_PROMPT_LINES, type BizCitySignals } from "./summary-signals.js"; // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6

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
  // [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G4) — tenant 0 (chủ cell) cũng vào sổ cái; không còn chặn `tenantId > 0`
  await recordSideCallUsage({ tenantId, accountId: ctx.accountId, purpose: "summary", model: result.response.modelId, usage: sumUsage(result.steps), startedAt: batDau });
  return result.text.trim();
};

/** [2026-10-08 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-3 — generator mặc định (agent của số, mục đích `summary`) cho cuộn lên / cuộn gọn dùng chung */
export const defaultSummaryGenerator: SummaryGenerator = (prompt, ctx) => defaultGenerator(prompt, ctx);

export type SummaryKind = "dm" | "group";

/**
 * [2026-10-08 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-3 (doc 20 D94-33) — prompt theo tầng: chat 1-1 (như cũ) hoặc NHÓM (mục đích nhóm,
 * ai hay hỏi gì theo tên gọi, quyết định, việc chờ; tin nhắc tới bot được nhấn; KHÔNG ghi SĐT/email/địa chỉ - Q94-8).
 */
/** [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — `signals:true` (chat 1-1 của KHÁCH) ⇒ thêm 3 dòng nhãn cuối, cùng một lần gọi model */
export function buildSummaryPrompt(oldSummary: string, backlog: BacklogRow[], kind: SummaryKind = "dm", opts: { signals?: boolean } = {}): string {
  const lines = backlog.map((m) => {
    const name = m.role === "assistant" ? "Bot" : (m.sender_name ?? "Người dùng");
    return `${name}: ${m.content}`;
  });
  const head =
    kind === "group"
      ? [
          "Bạn đang duy trì bản tóm tắt một NHÓM chat Zalo để bot nhớ mạch chuyện của cả nhóm.",
          "Gộp TÓM TẮT HIỆN TẠI và ĐOẠN HỘI THOẠI MỚI thành tóm tắt mới, tiếng Việt, tối đa 300 từ, theo 4 ý: mục đích nhóm · ai hay hỏi gì (gọi theo tên hiển thị) · quyết định đã chốt · việc còn chờ.",
          "Tin nhắc tới Bot (@bot, nhờ bot) quan trọng hơn tin thành viên nói với nhau. KHÔNG ghi số điện thoại, email, địa chỉ hay thông tin riêng tư của thành viên. Bỏ: chào hỏi xã giao.",
          "Chỉ trả về nội dung tóm tắt, không mở bài.",
        ]
      : [
          "Bạn đang duy trì bản tóm tắt một cuộc hội thoại Zalo dài để bot nhớ mạch chuyện.",
          "Gộp TÓM TẮT HIỆN TẠI và ĐOẠN HỘI THOẠI MỚI thành tóm tắt mới, tiếng Việt, tối đa 300 từ.",
          "Giữ: tên người, quyết định, sở thích, việc đã hứa, thông tin cá nhân quan trọng. Bỏ: chào hỏi xã giao.",
          "Chỉ trả về nội dung tóm tắt, không mở bài.",
        ];
  const tail = kind === "dm" && opts.signals ? SIGNAL_PROMPT_LINES : [];
  return [...head, ...tail, "", `TÓM TẮT HIỆN TẠI:\n${oldSummary || "(chưa có)"}`, "", `ĐOẠN HỘI THOẠI MỚI:\n${lines.join("\n")}`].join("\n");
}

/** D94-33 tầng KÊNH: kênh này dùng để làm gì, nhịp hỏi, việc đang mở, giọng điệu khách - từ L1 cũ + các tóm tắt chat/nhóm đổi trong ngày */
export function buildChannelSummaryPrompt(oldChannel: string, parts: { kind: SummaryKind; name: string; summary: string }[]): string {
  const lines = parts.map((p, i) => `${i + 1}. [${p.kind === "group" ? "nhóm" : "chat riêng"}${p.name ? ` · ${p.name}` : ""}] ${p.summary}`);
  return [
    "Bạn đang duy trì bản tóm tắt một KÊNH (một số Zalo / một trang) của cửa hàng để bot biết kênh này dùng để làm gì.",
    "Gộp TÓM TẮT KÊNH HIỆN TẠI và CÁC TÓM TẮT HỘI THOẠI MỚI thành tóm tắt kênh mới, tiếng Việt, tối đa 250 từ, theo 4 ý: kênh dùng để làm gì · khách hay hỏi gì · việc đang mở / đã hứa · giọng điệu phù hợp.",
    "Không ghi tên riêng của khách, số điện thoại, email, địa chỉ. Không liệt kê từng cuộc chat.",
    "Chỉ trả về nội dung tóm tắt, không mở bài.",
    "",
    `TÓM TẮT KÊNH HIỆN TẠI:\n${oldChannel || "(chưa có)"}`,
    "",
    `CÁC TÓM TẮT HỘI THOẠI MỚI:\n${lines.join("\n")}`,
  ].join("\n");
}

/** D94-32 cuộn gọn (≤ 400 ký tự) thay vì xoá trắng khi thread im lặng quá hạn */
export function buildCompactSummaryPrompt(summary: string, scope: "group" | "thread"): string {
  return [
    `Rút gọn bản tóm tắt ${scope === "group" ? "nhóm chat" : "cuộc trò chuyện"} dưới đây còn tối đa 400 ký tự, tiếng Việt.`,
    "Giữ: tên gọi, quyết định, việc đã hứa còn hiệu lực. Bỏ: chi tiết đã xong, chào hỏi. Không thêm gì mới.",
    "Chỉ trả về nội dung rút gọn.",
    "",
    summary,
  ].join("\n");
}

/**
 * [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — nhãn khách tại tóm tắt L3: chỉ chat 1-1 của KHÁCH (adapter quyết, nhóm không bao giờ).
 * `record` nhận nhãn đã tách; nó tự so cache + gọi crm_signal qua đường hệ thống (summary-signals.ts). Lỗi của nó không làm hỏng tóm tắt.
 */
export type SummarySignalsHook = { record: (signals: BizCitySignals) => Promise<unknown> };

/** Gọi sau mỗi lượt trả lời. Chỉ tốn 1 LLM call khi backlog đủ lớn. Nhóm dùng prompt nhóm (D94-33). */
export async function maybeSummarizeThread(
  accountId: string,
  threadId: string,
  generate: SummaryGenerator = defaultGenerator,
  signals?: SummarySignalsHook,
): Promise<boolean> {
  try {
    const { backlog, oldSummary } = await collectSummaryBacklog(accountId, threadId);
    if (backlog.length < getTuning("SUMMARY_TRIGGER_MESSAGES")) return false;

    const kind: SummaryKind = (await getThreadType(accountId, threadId)) === 1 ? "group" : "dm";
    // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — khách 1-1: cùng lượt tóm tắt sinh 3 dòng nhãn; tách ra trước khi lưu (tóm tắt không mang nhãn)
    const withSignals = kind === "dm" && !!signals;
    const raw = await generate(buildSummaryPrompt(oldSummary, backlog, kind, { signals: withSignals }), { accountId, threadId });
    const parsed = withSignals ? bizcityParseSignals(raw) : { summary: raw, signals: {} };
    const newSummary = parsed.summary;
    if (!newSummary) return false;
    if (withSignals && Object.keys(parsed.signals).length > 0) {
      await signals!.record(parsed.signals).catch((err: unknown) => log.warn({ accountId, err: err instanceof Error ? err.message : String(err) }, "Ghi nhãn khách (crm_signal) lỗi - bỏ qua"));
    }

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
