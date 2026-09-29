import { getDb, nowIso } from "../db/index.js";
import { intParam } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * CRUD bảng `flood_kick_log` - nhật ký mọi lần bot CÂN NHẮC kick 1 tài khoản
 * bị nghi dồn dập/spam trong nhóm (`group-flood-kick-scheduler.ts`). Bền qua
 * restart để chủ bot xem lại được khi không trực 24/7.
 */

export type FloodKickLogRow = {
  id: number;
  accountId: string;
  threadId: string;
  targetUserId: string;
  targetName: string;
  messageCount: number;
  windowSeconds: number;
  vetoed: boolean;
  vetoByUserId: string | null;
  executed: boolean;
  error: string | null;
  createdAt: string;
  executedAt: string | null;
};

type Row = {
  id: number;
  account_id: string;
  thread_id: string;
  target_user_id: string;
  target_name: string;
  message_count: number;
  window_seconds: number;
  vetoed: number;
  veto_by_user_id: string | null;
  executed: number;
  error: string | null;
  created_at: string;
  executed_at: string | null;
};

const toRow = (r: Row): FloodKickLogRow => ({
  id: Number(r.id),
  accountId: r.account_id,
  threadId: r.thread_id,
  targetUserId: r.target_user_id,
  targetName: r.target_name,
  messageCount: Number(r.message_count),
  windowSeconds: Number(r.window_seconds),
  vetoed: r.vetoed === 1,
  vetoByUserId: r.veto_by_user_id,
  executed: r.executed === 1,
  error: r.error,
  createdAt: r.created_at,
  executedAt: r.executed_at,
});

/** Ghi lại ngay lúc BẮT ĐẦU chờ (trước khi biết kết quả) - trả về id để cập nhật sau */
export async function insertFloodKickAttempt(input: {
  accountId: string;
  threadId: string;
  targetUserId: string;
  targetName: string;
  messageCount: number;
  windowSeconds: number;
}): Promise<number> {
  const r = await getDb().run(
    `INSERT INTO flood_kick_log (tenant_id, account_id, thread_id, target_user_id, target_name, message_count, window_seconds, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantIdOf(input.accountId),
      input.accountId,
      input.threadId,
      input.targetUserId,
      input.targetName,
      input.messageCount,
      input.windowSeconds,
      nowIso(),
    ],
  );
  return r.lastInsertId;
}

export async function markFloodKickVetoed(id: number, vetoByUserId: string): Promise<void> {
  await getDb().run("UPDATE flood_kick_log SET vetoed = 1, veto_by_user_id = ?, executed_at = ? WHERE id = ?", [
    vetoByUserId,
    nowIso(),
    id,
  ]);
}

export async function markFloodKickExecuted(id: number): Promise<void> {
  await getDb().run("UPDATE flood_kick_log SET executed = 1, executed_at = ? WHERE id = ?", [nowIso(), id]);
}

export async function markFloodKickFailed(id: number, error: string): Promise<void> {
  await getDb().run("UPDATE flood_kick_log SET error = ?, executed_at = ? WHERE id = ?", [error, nowIso(), id]);
}

/** Xem lại gần đây nhất - dùng cho trang dashboard xem lại lịch sử kick */
export async function listRecentFloodKicks(accountId: string, limit = 50): Promise<FloodKickLogRow[]> {
  const rows = await getDb().all<Row>("SELECT * FROM flood_kick_log WHERE account_id = ? ORDER BY id DESC LIMIT ?", [
    accountId,
    intParam(limit, 50),
  ]);
  return rows.map(toRow);
}
