import { getDb, nowIso } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

const log = createLogger("batch-journal");

/**
 * Trạng thái BỀN cho hàng gộp tin (S3, 15 §3.3): mỗi tin vào `message-batcher`
 * được ghi journal TRƯỚC, xoá SAU khi lượt xử lý xong. Restart giữa batch ⇒
 * `replayBatchJournal()` nạp lại và chạy tiếp - 0 mất tin (điều kiện G-2).
 *
 * Journal ghi `ParsedMessage` nguyên (kể cả `rawData`) để lượt replay dựng lại
 * y hệt. Ảnh/URL Zalo có hạn nên tin cũ quá `MAX_AGE_MS` không replay nữa (chỉ
 * ghi history), tránh trả lời một câu hỏi từ hôm qua như vừa nhận.
 */

export const MAX_REPLAY_AGE_MS = 15 * 60_000;

export type JournalRow = {
  id: number;
  accountId: string;
  threadId: string;
  threadType: number;
  message: ParsedMessage;
  createdAt: string;
};

export async function journalMessage(msg: ParsedMessage): Promise<number> {
  const r = await getDb().run(
    "INSERT INTO batch_journal (tenant_id, account_id, thread_id, thread_type, message_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [tenantIdOf(msg.accountId), msg.accountId, msg.threadId, Number(msg.threadType), JSON.stringify(msg), nowIso()],
  );
  return r.lastInsertId;
}

export async function clearJournal(ids: (number | null)[]): Promise<void> {
  const thuc = ids.filter((x): x is number => typeof x === "number" && x > 0);
  if (thuc.length === 0) return;
  await getDb().run(`DELETE FROM batch_journal WHERE id IN (${thuc.map(() => "?").join(", ")})`, thuc);
}

export async function clearJournalOfThread(accountId: string, threadId: string): Promise<number> {
  return (await getDb().run("DELETE FROM batch_journal WHERE account_id = ? AND thread_id = ?", [accountId, threadId])).changes;
}

export async function loadJournal(): Promise<JournalRow[]> {
  const rows = await getDb().all<{
    id: number;
    account_id: string;
    thread_id: string;
    thread_type: number;
    message_json: string;
    created_at: string;
  }>("SELECT id, account_id, thread_id, thread_type, message_json, created_at FROM batch_journal ORDER BY id ASC");
  const out: JournalRow[] = [];
  for (const r of rows) {
    try {
      out.push({
        id: Number(r.id),
        accountId: r.account_id,
        threadId: r.thread_id,
        threadType: Number(r.thread_type),
        message: JSON.parse(r.message_json) as ParsedMessage,
        createdAt: r.created_at,
      });
    } catch (err) {
      log.warn({ id: r.id, err }, "Journal hỏng JSON - bỏ dòng");
      await clearJournal([Number(r.id)]);
    }
  }
  return out;
}

export async function countJournal(): Promise<number> {
  return Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_journal"))?.n ?? 0);
}
