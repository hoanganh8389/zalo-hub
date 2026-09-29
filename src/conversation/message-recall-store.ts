import { getDb } from "../db/index.js";
import { parseSentMsgIds, type SentMessageId } from "./history-store.js";

/**
 * Đọc/sửa tin cho tool `undo_message` - tách khỏi `history-store.ts` (đúng
 * nếp tách theo NHÓM đã dùng cho `flood-kick-log-store.ts`,
 * `memory-edit-store.ts`...) để file đó không vượt ngưỡng 200 dòng.
 */

export type RecallableMessage = {
  id: number;
  content: string;
  sentMsgIds: SentMessageId[];
};

type RecallableRow = { id: number; role: "user" | "assistant"; content: string; sent_msg_ids: string | null };

function tinCoTheThuHoi(row: RecallableRow | undefined): RecallableMessage | undefined {
  if (!row || row.role !== "assistant") return undefined;
  const sentMsgIds = parseSentMsgIds(row.sent_msg_ids);
  if (!sentMsgIds) return undefined;
  return { id: Number(row.id), content: row.content, sentMsgIds };
}

/**
 * Tin CỤ THỂ (theo id, lấy từ read_thread) đủ dữ liệu để thu hồi - `undefined`
 * nếu không tồn tại, không phải tin của bot, hoặc gửi trước khi có cột
 * `sent_msg_ids`.
 */
export async function getRecallableMessage(
  accountId: string,
  threadId: string,
  messageId: number,
): Promise<RecallableMessage | undefined> {
  const row = await getDb().get<RecallableRow>(
    "SELECT id, role, content, sent_msg_ids FROM messages WHERE account_id = ? AND thread_id = ? AND id = ?",
    [accountId, threadId, messageId],
  );
  return tinCoTheThuHoi(row);
}

/** Tin GẦN NHẤT của bot trong thread còn thu hồi được - dùng khi không chỉ định messageId */
export async function getLatestRecallableMessage(
  accountId: string,
  threadId: string,
): Promise<RecallableMessage | undefined> {
  const row = await getDb().get<RecallableRow>(
    `SELECT id, role, content, sent_msg_ids FROM messages
     WHERE account_id = ? AND thread_id = ? AND role = 'assistant' AND sent_msg_ids IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
    [accountId, threadId],
  );
  return tinCoTheThuHoi(row);
}

/** Tiền tố đánh dấu 1 row đã bị thu hồi - dùng chung giữa ghi (markMessageRecalled) và đọc (appendSentMsgId) */
const TIEN_TO_DA_THU_HOI = "[Tin đã thu hồi";

/**
 * Vá thêm `{msgId, cliMsgId}` vào 1 row đã ghi trước đó - dùng khi tiếng vọng
 * self-echo tới SAU khi `deliverChatReply` đã ghi history. Đọc-sửa-ghi thay vì
 * UPDATE 1 lần: câu trả lời dài bị chia nhiều tin Zalo thì mỗi tin echo về ở
 * thời điểm khác nhau, mỗi lần chỉ vá đúng 1 phần tử.
 *
 * Im lặng bỏ qua nếu row không còn (đã bị dọn) HOẶC row đã bị đánh dấu thu hồi.
 */
export async function appendSentMsgId(rowId: number, msgId: string, cliMsgId: string): Promise<void> {
  const db = getDb();
  const row = await db.get<{ content: string; sent_msg_ids: string | null }>(
    "SELECT content, sent_msg_ids FROM messages WHERE id = ?",
    [rowId],
  );
  if (!row || row.content.startsWith(TIEN_TO_DA_THU_HOI)) return;
  const hienCo = parseSentMsgIds(row.sent_msg_ids) ?? [];
  await db.run("UPDATE messages SET sent_msg_ids = ? WHERE id = ?", [
    JSON.stringify([...hienCo, { msgId, cliMsgId }]),
    rowId,
  ]);
}

/**
 * Đánh dấu 1 tin ĐÃ THU HỒI: giữ lại nội dung gốc (có tiền tố rõ ràng) để lượt
 * sau agent còn biết mình từng nói gì và đã rút lại. Xóa `sent_msg_ids` để
 * không ai gọi undo lần hai vào đúng tin đã thu hồi rồi.
 */
export async function markMessageRecalled(messageId: number, originalContent: string): Promise<void> {
  await getDb().run("UPDATE messages SET content = ?, sent_msg_ids = NULL WHERE id = ?", [
    `${TIEN_TO_DA_THU_HOI} - nội dung cũ: "${originalContent}"]`,
    messageId,
  ]);
}
