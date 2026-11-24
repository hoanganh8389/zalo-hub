import { closeDatabase, getDb, nowIso } from "../db/index.js";
import { intParam } from "../db/sql.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { pruneThreadHistory } from "./history-retention.js";

// [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B3 — "cell_chat": tin gõ từ Cell Chat (TwinChat) vào thread Zalo 1-1; nhãn `via` của lịch sử
export type MessageOrigin = "customer" | "bot" | "crm" | "native_zalo" | "cell_chat";

/** ID thật của 1 tin trên Zalo - xem cột `sent_msg_ids` ở schema */
export type SentMessageId = { msgId: string; cliMsgId: string };

export type StoredMessage = {
  role: "user" | "assistant";
  content: string;
  senderName?: string;
  senderId?: string;
  /** Đường dẫn ảnh đã lưu trong data/media (tương đối DATA_DIR) - nạp lại cho model xem */
  images?: string[];
  /** ID Zalo thật của tin (chỉ tin bot gửi qua deliverChatReply mới có) - undo_message cần */
  sentMsgIds?: SentMessageId[];
  /**
   * Ai tạo tin (đối soát với CRM): tin khách, bot trả lời, nhân viên gõ tay từ
   * CRM, hay chủ nick gõ trên điện thoại. Bỏ trống = không rõ (dữ liệu cũ).
   */
  origin?: MessageOrigin;
  /** ID tin trên Zalo (msgId) - khoá đối soát hai phía với CRM; bỏ trống nếu chưa biết */
  externalId?: string;
  /** ISO UTC - có sẵn khi đọc; khi ghi do store tự sinh */
  createdAt?: string;
  /** id của row - chỉ có khi ĐỌC lại, dùng để tham chiếu tin cụ thể (vd undo_message) */
  id?: number;
};

/**
 * Cột sent_msg_ids là JSON array; NULL hoặc JSON hỏng đều coi như không có.
 * Export cho `message-recall-store.ts` dùng lại - cùng cột, cùng hình dạng
 * JSON, không muốn 2 nơi tự parse khác nhau rồi lệch.
 */
export function parseSentMsgIds(raw: string | null): SentMessageId[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    return parsed
      .filter(
        (p): p is SentMessageId =>
          p && typeof p === "object" && typeof p.msgId === "string" && typeof p.cliMsgId === "string",
      )
      .map((p) => ({ msgId: p.msgId, cliMsgId: p.cliMsgId }));
  } catch {
    return undefined;
  }
}

/** Cột images là JSON array; NULL hoặc JSON hỏng đều coi như không có ảnh */
function parseImages(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.map(String) : undefined;
  } catch {
    return undefined;
  }
}

/** Ghi 1 tin, trả về id của row để cập nhật bổ sung sau (vd gắn ảnh tải xong muộn) */
export async function appendMessage(
  accountId: string,
  threadId: string,
  message: StoredMessage,
): Promise<number> {
  const db = getDb();
  const r = await db.run(
    `INSERT INTO messages (tenant_id, account_id, thread_id, role, sender_name, sender_id, content, images, sent_msg_ids, created_at, origin, external_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantIdOf(accountId),
      accountId,
      threadId,
      message.role,
      message.senderName ?? null,
      message.senderId ?? null,
      message.content,
      message.images && message.images.length > 0 ? JSON.stringify(message.images) : null,
      message.sentMsgIds && message.sentMsgIds.length > 0 ? JSON.stringify(message.sentMsgIds) : null,
      nowIso(),
      message.origin ?? null,
      message.externalId ?? null,
    ],
  );
  // Dọn ngay thread vừa ghi: không cần cron, và thread im lặng thì không tốn gì.
  // Tenant: cửa sổ ngắn 20-200 tin, chỉ xoá tin đã tóm tắt (D-ZA-3); đơn chủ:
  // HISTORY_MAX_MESSAGES_PER_THREAD như cũ. Chi tiết ở history-retention.ts.
  await pruneThreadHistory(accountId, threadId);
  return r.lastInsertId;
}

/** Gắn ảnh vào tin đã ghi - dùng cho passive listen (ghi tin ngay, ảnh tải xong sau) */
export async function setMessageImages(messageId: number, images: string[]): Promise<void> {
  if (images.length === 0) return;
  await getDb().run("UPDATE messages SET images = ? WHERE id = ?", [JSON.stringify(images), messageId]);
}

/**
 * Ghi đè nội dung tin đã ghi - mirror `setMessageImages`, dùng cho passive
 * listen tin nhắn THOẠI (ghi tin ngay với chữ tạm, transcript về sau mới cập nhật).
 */
export async function setMessageContent(messageId: number, content: string): Promise<void> {
  await getDb().run("UPDATE messages SET content = ? WHERE id = ?", [content, messageId]);
}

type MsgRow = {
  id: number;
  role: "user" | "assistant";
  sender_name: string | null;
  sender_id: string | null;
  content: string;
  images: string | null;
  created_at: string;
  origin: string | null;
  external_id: string | null;
};

// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — tin mốc "phiên mới": getRecentMessages chỉ trả các tin SAU mốc gần nhất (tin cũ vẫn nằm nguyên trong DB)
export const SESSION_BOUNDARY = "[PHIÊN MỚI]";

export async function getRecentMessages(
  accountId: string,
  threadId: string,
  limit = getTuning("HISTORY_CONTEXT_LIMIT"),
): Promise<StoredMessage[]> {
  const rows = await getDb().all<MsgRow>(
    `SELECT id, role, sender_name, sender_id, content, images, created_at, origin, external_id FROM messages
     WHERE account_id = ? AND thread_id = ?
     ORDER BY id DESC LIMIT ?`,
    [accountId, threadId, intParam(limit, 20)],
  );
  // DESC để lấy N tin mới nhất, đảo lại thành thứ tự thời gian cho LLM
  const ordered = rows.reverse();
  const mocIdx = ordered.map((r) => r.content).lastIndexOf(SESSION_BOUNDARY);
  return (mocIdx >= 0 ? ordered.slice(mocIdx + 1) : ordered).map((r) => ({
    id: Number(r.id),
    role: r.role,
    content: r.content,
    senderName: r.sender_name ?? undefined,
    senderId: r.sender_id ?? undefined,
    images: parseImages(r.images),
    createdAt: r.created_at,
    origin: (r.origin as MessageOrigin | null) ?? undefined,
    externalId: r.external_id ?? undefined,
  }));
}

export type PagedMessage = StoredMessage & { id: number };

/**
 * Đọc tin nhắn phân trang cho dashboard - keyset theo id (ổn định khi có tin
 * mới chen vào, không lệch trang như OFFSET). beforeId bỏ trống = từ tin mới nhất.
 */
export async function listMessagesPaged(
  accountId: string,
  threadId: string,
  options: { limit?: number; beforeId?: number } = {},
): Promise<PagedMessage[]> {
  const rows = await getDb().all<MsgRow>(
    `SELECT id, role, sender_name, sender_id, content, images, created_at, origin, external_id FROM messages
     WHERE account_id = ? AND thread_id = ? AND id < ?
     ORDER BY id DESC LIMIT ?`,
    [accountId, threadId, options.beforeId ?? Number.MAX_SAFE_INTEGER, intParam(options.limit, 50)],
  );
  return rows.reverse().map((r) => ({
    id: Number(r.id),
    role: r.role,
    content: r.content,
    senderName: r.sender_name ?? undefined,
    images: parseImages(r.images),
    createdAt: r.created_at,
    origin: (r.origin as MessageOrigin | null) ?? undefined,
    externalId: r.external_id ?? undefined,
  }));
}

export async function closeHistoryStore(): Promise<void> {
  await closeDatabase();
}
