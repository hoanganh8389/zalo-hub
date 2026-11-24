import { getDb } from "../db/index.js";
import { getTuning, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
// [2026-10-08 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-4 — cuộn gọn thay vì xoá trắng (D94-32)
import { bizcityCompactStaleSummaries } from "./memory-rollup.js";
import { bizcityPruneConsultTraces } from "./consult-trace-store.js";
import type { SummaryGenerator } from "./thread-summarizer.js";

const log = createLogger("history-retention");

/**
 * D-ZA-3 (PHASE-0.80 doc 23 §4.2) - riêng tư lịch sử cho tenant: cell chỉ giữ
 * một cửa sổ NGẮN, lịch sử đầy đủ nằm ở CRM của site (mọi tin đã forward về đó).
 *
 * - Số tin giữ mỗi hội thoại = `history_limit` của tenant (HISTORY_CONTEXT_LIMIT
 *   của account) kẹp [20, 200].
 * - Chỉ xoá tin ĐÃ được gộp vào bản tóm tắt (`summary_covers_to_message_id`):
 *   xoá tin chưa tóm tắt là mất mạch chuyện. Để bộ tóm tắt hỏng không giữ lịch
 *   sử mãi, có trần cứng = giữ + 2 × SUMMARY_TRIGGER_MESSAGES, quá thì xoá bất kể.
 * - Tin cũ hơn HISTORY_RETENTION_DAYS (mặc định 14) bị xoá theo lô mỗi giờ; bản
 *   tóm tắt của hội thoại im lặng quá hạn cũng bị xoá (nó được dựng từ chính các tin đó).
 * - `memories` (điều bot chủ động ghi nhớ) KHÔNG theo TTL - chỉ mất khi tenant xoá.
 *
 * Account của tenant 0 (bản cài đơn chủ, không qua Hub) giữ hành vi cũ:
 * HISTORY_MAX_MESSAGES_PER_THREAD, không TTL.
 */
export const TENANT_HISTORY_MIN = 20;
export const TENANT_HISTORY_MAX = 200;

export function tenantHistoryKeep(accountId: string): number {
  const v = getTuningForAccount(accountId, "HISTORY_CONTEXT_LIMIT");
  return Math.min(TENANT_HISTORY_MAX, Math.max(TENANT_HISTORY_MIN, v));
}

/** id của tin thứ `offset + 1` tính từ mới nhất; null khi hội thoại có ít hơn thế */
async function idAtOffset(accountId: string, threadId: string, offset: number): Promise<number | null> {
  const row = await getDb().get<{ id: number }>(
    "SELECT id FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?",
    [accountId, threadId, offset],
  );
  return row ? Number(row.id) : null;
}

async function deleteUpTo(accountId: string, threadId: string, id: number): Promise<number> {
  return (await getDb().run("DELETE FROM messages WHERE account_id = ? AND thread_id = ? AND id <= ?", [accountId, threadId, id]))
    .changes;
}

/** Gọi ngay sau khi ghi một tin (không cần cron; thread im lặng không tốn gì). Trả số tin đã xoá. */
export async function pruneThreadHistory(accountId: string, threadId: string): Promise<number> {
  if (tenantIdOf(accountId) <= 0) {
    // MySQL không cho subquery tự tham chiếu bảng đang DELETE ⇒ tính mốc trước.
    const moc = await idAtOffset(accountId, threadId, getTuning("HISTORY_MAX_MESSAGES_PER_THREAD"));
    return moc === null ? 0 : deleteUpTo(accountId, threadId, moc);
  }
  const keep = tenantHistoryKeep(accountId);
  const beyond = await idAtOffset(accountId, threadId, keep);
  if (beyond === null) return 0;
  const hard = await idAtOffset(accountId, threadId, keep + 2 * getTuningForAccount(accountId, "SUMMARY_TRIGGER_MESSAGES"));
  const summary = await getDb().get<{ c: number }>(
    "SELECT summary_covers_to_message_id AS c FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  const cut = Math.max(hard ?? 0, Math.min(beyond, Number(summary?.c ?? 0)));
  return cut > 0 ? deleteUpTo(accountId, threadId, cut) : 0;
}

/** Dọn TTL cho mọi account của tenant. Chạy mỗi giờ (hub-sink) + lúc khởi động. */
export async function pruneExpiredTenantHistory(now: number = Date.now(), compact?: SummaryGenerator): Promise<{ messages: number; summaries: number }> {
  const out = { messages: 0, summaries: 0 };
  const accounts = await getDb().all<{ id: string }>("SELECT id FROM accounts WHERE tenant_id > 0");
  for (const { id } of accounts) {
    const days = getTuningForAccount(id, "HISTORY_RETENTION_DAYS");
    const cutoff = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
    // Theo created_at chứ không theo mốc id: tin nhập từ drain/import mang created_at cũ với id mới.
    out.messages += (await getDb().run("DELETE FROM messages WHERE account_id = ? AND created_at < ?", [id, cutoff])).changes;
    // [2026-10-08 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-4 (D94-32) — thread im lặng quá hạn: KHÔNG xoá trắng tóm tắt nữa; cuộn gọn (≤ 400 ký tự)
    // vào memory_summaries (group/thread, có as_of) rồi mới dọn `threads.summary`. Nhóm quay lại sau 2 tuần vẫn được nhớ là gì.
    out.summaries += await bizcityCompactStaleSummaries(id, cutoff, compact);
    // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — vết tư vấn (working memory) giữ CONSULT_TRACE_RETENTION_DAYS (30), cùng nhịp dọn mỗi giờ
    await bizcityPruneConsultTraces(id, getTuningForAccount(id, "CONSULT_TRACE_RETENTION_DAYS"), now).catch((err) => log.warn({ err, accountId: id }, "Dọn vết tư vấn lỗi - thử lại giờ sau"));
  }
  if (out.messages > 0 || out.summaries > 0) log.info(out, "Đã dọn lịch sử tenant quá hạn lưu giữ (D-ZA-3)");
  return out;
}
