/**
 * CRUD bảng `proactive_send_counters` - đếm tin CHỦ ĐỘNG đã gửi mỗi (account,
 * thread, ngày VN), bền qua restart.
 *
 * KHÔNG đếm từ `scheduled_job_runs`: bảng đó bị prune xuống
 * `SCHEDULER_RUN_LOG_KEEP` dòng MỖI JOB ngay mỗi lần mở lượt, nên 1 job dày
 * làm dòng `ok` buổi sáng bị xoá trong vài giờ - đếm lại tụt về 0 giữa ngày.
 *
 * Hai thao tác GIÀNH (slot, notice) là 1 câu upsert có điều kiện - nguyên tử ở
 * cả SQLite (khoá ghi) lẫn MySQL (khoá hàng InnoDB), chặn race giữa 2 job cùng
 * thread cùng đến hạn.
 */

import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type ProactiveCounter = { count: number; noticeSent: boolean };

export async function getProactiveCounter(
  accountId: string,
  threadId: string,
  dayKey: string,
): Promise<ProactiveCounter> {
  const row = await getDb().get<{ count: number; notice_sent: number }>(
    "SELECT count, notice_sent FROM proactive_send_counters WHERE account_id = ? AND thread_id = ? AND day_key = ?",
    [accountId, threadId, dayKey],
  );
  return row ? { count: Number(row.count), noticeSent: Number(row.notice_sent) === 1 } : { count: 0, noticeSent: false };
}

/**
 * Cộng thêm `amount` TIN vào bộ đếm của ngày - tạo dòng nếu chưa có. Dọn cùng
 * nhịp ghi: xoá dòng cũ hơn `keepSinceDayKey` để bảng không phình.
 */
export async function addProactiveSendCount(
  accountId: string,
  threadId: string,
  dayKey: string,
  amount: number,
  keepSinceDayKey?: string,
): Promise<void> {
  if (amount <= 0) return;
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "proactive_send_counters",
        insert: ["tenant_id", "account_id", "thread_id", "day_key", "count", "updated_at"],
        conflict: ["account_id", "thread_id", "day_key"],
        update: { count: "count + EXCLUDED.count", updated_at: "EXCLUDED.updated_at" },
      },
      db.dialect,
    ),
    [tenantIdOf(accountId), accountId, threadId, dayKey, amount, nowIso()],
  );
  if (keepSinceDayKey) await db.run("DELETE FROM proactive_send_counters WHERE day_key < ?", [keepSinceDayKey]);
}

/** Đánh dấu ĐÃ báo trần cho đúng 1 lần/ngày/thread - chỉ gọi SAU KHI thông báo thật sự gửi được */
export async function markProactiveCapNoticeSent(accountId: string, threadId: string, dayKey: string): Promise<void> {
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "proactive_send_counters",
        insert: ["tenant_id", "account_id", "thread_id", "day_key", "notice_sent", "updated_at"],
        conflict: ["account_id", "thread_id", "day_key"],
        update: { notice_sent: "1" },
      },
      db.dialect,
    ),
    [tenantIdOf(accountId), accountId, threadId, dayKey, 1, nowIso()],
  );
}

/**
 * Giành ĐÚNG 1 suất một cách NGUYÊN TỬ - 1 câu upsert có điều kiện (`count <
 * max`), không phải đọc-rồi-ghi 2 bước. Hàng CHƯA TỪNG có luôn giành được
 * (nhánh INSERT chèn thẳng `count=1`, WHERE chỉ áp cho nhánh UPDATE).
 *
 * Trả `true` nếu giành được (đã CỘNG 1 vào count), `false` nếu đã đủ trần.
 * MySQL: `affectedRows` = 1 khi INSERT, 2 khi UPDATE đổi giá trị, 0 khi UPDATE
 * không đổi (CASE giữ nguyên) ⇒ `changes > 0` đúng cho cả hai dialect.
 */
export async function tryReserveProactiveSlot(
  accountId: string,
  threadId: string,
  dayKey: string,
  max: number,
): Promise<boolean> {
  const db = getDb();
  const r = await db.run(
    upsertSql(
      {
        table: "proactive_send_counters",
        insert: ["tenant_id", "account_id", "thread_id", "day_key", "count", "updated_at"],
        conflict: ["account_id", "thread_id", "day_key"],
        update: { count: "count + 1", updated_at: "EXCLUDED.updated_at" },
        updateWhere: `count < ${Math.max(1, Math.floor(max))}`,
      },
      db.dialect,
    ),
    [tenantIdOf(accountId), accountId, threadId, dayKey, 1, nowIso()],
  );
  return r.changes > 0;
}

/** Hoàn lại ĐÚNG 1 suất đã giành nhưng cuối cùng không gửi được gì. Kẹp sàn 0. */
export async function refundProactiveSlot(accountId: string, threadId: string, dayKey: string): Promise<void> {
  const db = getDb();
  const max = db.dialect === "sqlite" ? "MAX(0, count - 1)" : "GREATEST(0, count - 1)";
  await db.run(
    `UPDATE proactive_send_counters SET count = ${max}, updated_at = ? WHERE account_id = ? AND thread_id = ? AND day_key = ?`,
    [nowIso(), accountId, threadId, dayKey],
  );
}

/**
 * Giành QUYỀN gửi thông báo chạm trần một cách NGUYÊN TỬ (`notice_sent = 0`).
 * Trả `true` nếu giành được, `false` nếu đã có ai giành trước.
 */
export async function tryReserveCapNotice(accountId: string, threadId: string, dayKey: string): Promise<boolean> {
  const db = getDb();
  const r = await db.run(
    upsertSql(
      {
        table: "proactive_send_counters",
        insert: ["tenant_id", "account_id", "thread_id", "day_key", "notice_sent", "updated_at"],
        conflict: ["account_id", "thread_id", "day_key"],
        update: { notice_sent: "1", updated_at: "EXCLUDED.updated_at" },
        updateWhere: "notice_sent = 0",
      },
      db.dialect,
    ),
    [tenantIdOf(accountId), accountId, threadId, dayKey, 1, nowIso()],
  );
  return r.changes > 0;
}

/** Trả lại quyền gửi thông báo chạm trần đã giành nhưng cuối cùng gửi hỏng */
export async function revertCapNotice(accountId: string, threadId: string, dayKey: string): Promise<void> {
  await getDb().run(
    "UPDATE proactive_send_counters SET notice_sent = 0, updated_at = ? WHERE account_id = ? AND thread_id = ? AND day_key = ?",
    [nowIso(), accountId, threadId, dayKey],
  );
}

/** Chỉ dùng cho test - xoá sạch bảng để mỗi ca test bắt đầu từ 0 */
export async function resetAllProactiveCounters(): Promise<void> {
  await getDb().run("DELETE FROM proactive_send_counters");
}
