import { getDb, nowIso } from "../db/index.js";
import { intParam, likeParam, upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type ThreadRow = {
  accountId: string;
  threadId: string;
  threadType: number;
  displayName: string;
  botEnabled: boolean;
  messageCount: number;
  lastMessageAt: string | null;
  lastSenderName: string | null;
  /** Agent gán riêng cho thread này, null = dùng agent của account */
  agentId: string | null;
  /** ISO UTC: bot tạm im tới mốc này (nhân viên gõ tay, 1a-7); null = không pause */
  pausedUntil: string | null;
};

type Row = {
  account_id: string;
  thread_id: string;
  thread_type: number;
  display_name: string;
  bot_enabled: number;
  message_count: number;
  last_message_at: string | null;
  last_sender_name: string | null;
  agent_id: string | null;
  paused_until: string | null;
};

const COLS = `account_id, thread_id, thread_type, display_name, bot_enabled,
              message_count, last_message_at, last_sender_name, agent_id, paused_until`;

const toRow = (r: Row): ThreadRow => ({
  accountId: r.account_id,
  threadId: r.thread_id,
  threadType: r.thread_type,
  displayName: r.display_name,
  botEnabled: r.bot_enabled === 1,
  messageCount: Number(r.message_count),
  lastMessageAt: r.last_message_at,
  lastSenderName: r.last_sender_name,
  agentId: r.agent_id,
  pausedUntil: r.paused_until,
});

/**
 * Ghi nhận 1 tin đến cho thread (tạo mới nếu chưa có). displayName rỗng = giữ tên cũ.
 * PHASE-0.91 R-CLIENT-TREE: `platform`/`channelRef` = kênh đã nhận thread (mặc định Zalo, kênh = số). Chỉ ghi lúc TẠO -
 * kênh của một thread không đổi, nên không nằm trong phần update.
 */
export async function recordThreadActivity(params: {
  accountId: string;
  threadId: string;
  threadType: number;
  displayName: string;
  lastSenderName: string;
  platform?: string;
  channelRef?: string;
}): Promise<void> {
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "threads",
        insert: [
          "tenant_id",
          "account_id",
          "thread_id",
          "thread_type",
          "display_name",
          "message_count",
          "last_message_at",
          "last_sender_name",
          "summary",
          "platform",
          "channel_ref",
        ],
        conflict: ["account_id", "thread_id"],
        update: {
          message_count: "message_count + 1",
          last_message_at: "EXCLUDED.last_message_at",
          last_sender_name: "EXCLUDED.last_sender_name",
          // Tên mới chỉ ghi đè khi không rỗng (tin sau có thể thiếu tên)
          display_name: "CASE WHEN EXCLUDED.display_name != '' THEN EXCLUDED.display_name ELSE display_name END",
          // dòng tạo trước bằng đường khác (placeholder, backfill) còn kênh rỗng: điền một lần, sau đó không bao giờ đổi.
          // platform đứng TRƯỚC channel_ref - MySQL tính SET từ trái sang phải, channel_ref lúc này vẫn là giá trị cũ
          platform: "CASE WHEN channel_ref = '' THEN EXCLUDED.platform ELSE platform END",
          channel_ref: "CASE WHEN channel_ref = '' THEN EXCLUDED.channel_ref ELSE channel_ref END",
        },
      },
      db.dialect,
    ),
    [
      tenantIdOf(params.accountId),
      params.accountId,
      params.threadId,
      params.threadType,
      params.displayName,
      1,
      nowIso(),
      params.lastSenderName,
      "",
      params.platform || "zalo",
      params.channelRef || params.accountId,
    ],
  );
}

export type ThreadTurnStatus = "ok" | "error" | "blocked" | "skipped";

/**
 * PHASE-0.91 doc 81 §1.3 - kết thúc 1 lượt: kết quả + vai đã quyết (không đọc nội dung) cho trang Sessions.
 * Vai bỏ trống = giữ vai cũ (lượt hẹn giờ, lượt bị chặn trước khi quyết vai). Không bao giờ ném lỗi: một lần ghi sổ
 * hỏng không được làm hỏng lượt đã trả lời.
 */
export async function markThreadTurn(
  accountId: string,
  threadId: string,
  o: { status: ThreadTurnStatus; role?: string | null },
): Promise<void> {
  const role = o.role === "owner" || o.role === "staff" || o.role === "customer" ? o.role : null;
  await getDb()
    .run("UPDATE threads SET last_turn_status = ?, last_turn_at = ?, role = COALESCE(?, role) WHERE account_id = ? AND thread_id = ?", [
      o.status,
      nowIso(),
      role,
      accountId,
      threadId,
    ])
    .catch(() => undefined);
}

/** Bot có được phép trả lời thread này không. Thread chưa từng thấy = có. */
export async function isBotEnabled(accountId: string, threadId: string): Promise<boolean> {
  const row = await getDb().get<{ bot_enabled: number }>(
    "SELECT bot_enabled FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return row === undefined || row.bot_enabled === 1;
}

/**
 * Trạng thái thread cho scheduler (`proactive-send-guard.ts`) - CỐ Ý khác
 * `isBotEnabled` ở trên: hàm đó mặc định permissive cho thread lạ (đúng cho
 * TIN ĐẾN - chưa kịp ghi thread thì vẫn phải trả lời được), còn tin CHỦ ĐỘNG
 * không được nhắm vào một thread chưa từng ghi nhận trong hệ thống - trả
 * `undefined` để caller coi đó là điều kiện chặn, không phải mặc định cho qua.
 */
export async function findThreadStatus(
  accountId: string,
  threadId: string,
): Promise<{ botEnabled: boolean; pausedUntil: string | null } | undefined> {
  const row = await getDb().get<{ bot_enabled: number; paused_until: string | null }>(
    "SELECT bot_enabled, paused_until FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return row ? { botEnabled: row.bot_enabled === 1, pausedUntil: row.paused_until } : undefined;
}

/**
 * Thread đang bị TẠM DỪNG (1a-7: nhân viên gõ tay) tới `paused_until` chưa?
 * Hết mốc thì coi như không pause - không cần dọn cột, lần pause sau ghi đè.
 */
export async function isThreadPaused(accountId: string, threadId: string, nowMs = Date.now()): Promise<boolean> {
  const row = await getDb().get<{ paused_until: string | null }>(
    "SELECT paused_until FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  if (!row?.paused_until) return false;
  return Date.parse(row.paused_until) > nowMs;
}

/** Đặt/gỡ mốc pause. `null` = resume ngay. Trả false nếu thread chưa tồn tại. */
export async function setThreadPausedUntil(
  accountId: string,
  threadId: string,
  pausedUntil: string | null,
): Promise<boolean> {
  const r = await getDb().run("UPDATE threads SET paused_until = ? WHERE account_id = ? AND thread_id = ?", [
    pausedUntil,
    accountId,
    threadId,
  ]);
  return r.changes > 0;
}

/** Thread group đã có tên hiển thị chưa - dùng để quyết định có gọi getGroupInfo không */
export async function hasDisplayName(accountId: string, threadId: string): Promise<boolean> {
  const row = await getDb().get<{ display_name: string }>(
    "SELECT display_name FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return row !== undefined && row.display_name !== "";
}

/** [2026-10-19 11:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 — tên hiển thị của thread (nhóm) để điền tin báo thư ký; "" khi chưa có */
export async function getThreadDisplayName(accountId: string, threadId: string): Promise<string> {
  const row = await getDb().get<{ display_name: string }>("SELECT display_name FROM threads WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
  return row?.display_name ?? "";
}

/** `undefined` = thread chưa tồn tại (khác với đã tồn tại nhưng type chưa rõ = -1) */
export async function getThreadType(accountId: string, threadId: string): Promise<number | undefined> {
  const row = await getDb().get<{ thread_type: number }>(
    "SELECT thread_type FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return row?.thread_type;
}

export async function setBotEnabled(accountId: string, threadId: string, enabled: boolean): Promise<boolean> {
  const r = await getDb().run("UPDATE threads SET bot_enabled = ? WHERE account_id = ? AND thread_id = ?", [
    enabled ? 1 : 0,
    accountId,
    threadId,
  ]);
  return r.changes > 0;
}

/** Tắt/bật bot cho MỌI thread của account (mode=manual từ config_bundle) - trả số thread đổi */
export async function setBotEnabledForAccount(accountId: string, enabled: boolean): Promise<number> {
  const r = await getDb().run("UPDATE threads SET bot_enabled = ? WHERE account_id = ?", [
    enabled ? 1 : 0,
    accountId,
  ]);
  return r.changes;
}

export async function setThreadDisplayName(accountId: string, threadId: string, name: string): Promise<void> {
  await getDb().run("UPDATE threads SET display_name = ? WHERE account_id = ? AND thread_id = ?", [
    name,
    accountId,
    threadId,
  ]);
}

// ===== Agent riêng theo thread (mỗi nhóm một "tính cách") =====

/**
 * Agent GÁN RIÊNG cho thread này, hoặc `null` nếu chưa gán (dùng agent của
 * account như mặc định). Thread chưa từng thấy cũng trả `null` - đúng ý, vì
 * đó cũng là "chưa gán gì".
 */
export async function getThreadAgentId(accountId: string, threadId: string): Promise<string | null> {
  const row = await getDb().get<{ agent_id: string | null }>(
    "SELECT agent_id FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return row?.agent_id ?? null;
}

/** `agentId = null` gỡ gán, quay về dùng agent của account */
export async function setThreadAgentId(
  accountId: string,
  threadId: string,
  agentId: string | null,
): Promise<boolean> {
  const r = await getDb().run("UPDATE threads SET agent_id = ? WHERE account_id = ? AND thread_id = ?", [
    agentId,
    accountId,
    threadId,
  ]);
  return r.changes > 0;
}

// ===== Memory lớp 2: rolling summary =====

export async function getThreadSummary(
  accountId: string,
  threadId: string,
): Promise<{ summary: string; coversTo: number }> {
  const row = await getDb().get<{ summary: string; summary_covers_to_message_id: number }>(
    "SELECT summary, summary_covers_to_message_id FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return { summary: row?.summary ?? "", coversTo: Number(row?.summary_covers_to_message_id ?? 0) };
}

export async function setThreadSummary(
  accountId: string,
  threadId: string,
  summary: string,
  coversTo: number,
): Promise<void> {
  await getDb().run(
    "UPDATE threads SET summary = ?, summary_covers_to_message_id = ? WHERE account_id = ? AND thread_id = ?",
    [summary, coversTo, accountId, threadId],
  );
}

/**
 * Tạo 1 dòng thread "trống" - CHƯA từng nhận tin thật (`message_count=0`,
 * `last_message_at=NULL`) - chỉ để giữ chỗ 1 bản `summary` phục hồi từ file
 * Export khi account đích chưa từng thấy đúng `thread_id` đó. Gọi hàm này khi
 * ĐÃ xác nhận thread chưa tồn tại (`getThreadType` trả `undefined`).
 */
export async function insertPlaceholderThreadWithSummary(
  accountId: string,
  threadId: string,
  threadType: number,
  displayName: string,
  summary: string,
): Promise<void> {
  await getDb().run(
    `INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, summary, summary_covers_to_message_id)
     VALUES (?, ?, ?, ?, ?, 0, ?, 0)`,
    [tenantIdOf(accountId), accountId, threadId, threadType, displayName, summary],
  );
}

/**
 * Số lần ngữ cảnh thread này đã bị xóa sạch. Vào khóa phiên gửi router để mỗi
 * lần xóa mở một phiên mới - xem `cache-session-id.ts` và cột `context_epoch`.
 */
export async function getThreadContextEpoch(accountId: string, threadId: string): Promise<number> {
  const row = await getDb().get<{ context_epoch?: number }>(
    "SELECT context_epoch FROM threads WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return Number(row?.context_epoch ?? 0);
}

/** accountId bỏ trống = mọi account (dashboard mặc định xem trộn chung) */
export async function listThreads(params: {
  accountId?: string;
  query?: string;
  limit?: number;
  offset?: number;
}): Promise<ThreadRow[]> {
  const acc = params.accountId ?? "";
  const like = likeParam(params.query);
  const rows = await getDb().all<Row>(
    `SELECT ${COLS} FROM threads
     WHERE (? = '' OR account_id = ?) AND (display_name LIKE ? OR thread_id LIKE ?)
     ORDER BY last_message_at DESC
     LIMIT ? OFFSET ?`,
    [acc, acc, like, like, intParam(params.limit, 50), intParam(params.offset, 0)],
  );
  return rows.map(toRow);
}

/** Toàn bộ thread của 1 account, KHÔNG phân trang - dùng cho quét backup, không phải màn Sessions */
export async function listThreadsForAccount(accountId: string): Promise<ThreadRow[]> {
  const rows = await getDb().all<Row>(`SELECT ${COLS} FROM threads WHERE account_id = ?`, [accountId]);
  return rows.map(toRow);
}

/**
 * Dựng lại bảng threads từ messages sẵn có - chạy 1 lần khi threads còn trống
 * (nâng cấp từ bản chưa có dashboard). Tên thread = sender_name của tin user
 * gần nhất; thread_type không suy ra được từ messages nên tạm để -1, tin đến
 * kế tiếp sẽ upsert đúng type.
 */
export async function backfillThreadsFromMessages(): Promise<number> {
  const db = getDb();
  const count = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM threads"))?.n ?? 0);
  if (count > 0) return 0;

  const r = await db.run(`
      INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count,
                           last_message_at, last_sender_name, summary)
      SELECT MAX(m.tenant_id), m.account_id, m.thread_id, -1,
             COALESCE((SELECT sender_name FROM messages
                       WHERE account_id = m.account_id AND thread_id = m.thread_id
                         AND role = 'user' AND sender_name IS NOT NULL
                       ORDER BY id DESC LIMIT 1), ''),
             COUNT(*), MAX(m.created_at),
             (SELECT sender_name FROM messages
              WHERE account_id = m.account_id AND thread_id = m.thread_id AND role = 'user'
              ORDER BY id DESC LIMIT 1),
             ''
      FROM messages m
      GROUP BY m.account_id, m.thread_id
    `);
  return r.changes;
}
