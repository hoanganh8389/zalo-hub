import { saveTurnTrace } from "../../agent/agent-trace-store.js";
import { traceLuotHong } from "../../agent/failed-turn-trace.js";
import { markThreadTurn } from "../../conversation/thread-store.js";
import { finishAgentTurn, openAgentTurn } from "../../conversation/usage-store.js";
import { brainLogger } from "../log.js";
import { saveTurnMeta } from "./turn-meta.js";

const log = brainLogger("trace");

/**
 * A2.6 (E6/S-5) - tin bị cổng ROUTER chặn vì quyền AI (`ai_denied:*`: không snapshot / hết hạn / không quyền / hết ngân sách)
 * không bao giờ tới `processBatch`, nên trước đây không có lượt nào trên trang Trace - người vận hành chỉ thấy lý do trong
 * `bot_skipped_reason` ở CRM. Ghi một lượt IM LẶNG tối thiểu (0 token, 1 step tổng hợp, meta C-7 `reply_kind=silent`) để
 * Trace/Bot Studio đọc được "vì sao bot im". Chỉ cho `ai_denied:*` - các lý do chủ ý (manual, giờ trực, tạm dừng) không ghi
 * để không phình bảng lượt. Không ném: trace là phụ, đường tin đến không được chết vì nó.
 */
export async function recordGatedTurn(accountId: string, threadId: string, reason: string, recvAtMs?: number): Promise<number | null> {
  if (!reason.startsWith("ai_denied:")) return null;
  try {
    const turnId = await openAgentTurn(accountId, threadId);
    await saveTurnTrace(turnId, [traceLuotHong({ loai: "tu-choi-quyen", lyDo: reason })]);
    await finishAgentTurn(turnId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: 0 });
    await markThreadTurn(accountId, threadId, { status: "blocked" });
    const done = recvAtMs !== undefined ? Math.max(0, Date.now() - recvAtMs) : 0;
    await saveTurnMeta(turnId, { reply_kind: "silent", denied: reason, spans: { t_recv: 0, t_done: done } });
    return turnId;
  } catch (err) {
    log.warn({ accountId, reason, err: err instanceof Error ? err.message : String(err) }, "Không ghi được trace lượt bị chặn");
    return null;
  }
}
