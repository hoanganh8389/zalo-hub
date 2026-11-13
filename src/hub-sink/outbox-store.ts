import { env } from "../config/env.js";
import { getDb, nowIso, type DbExecutor } from "../db/index.js";
import { intParam } from "../db/sql.js";
import type { HubEvent } from "./events.js";

/**
 * Outbox bền (D-L13 = a): mọi event cell → Hub được ghi vào DB TRƯỚC khi gửi,
 * xoá/đánh dấu sau khi Hub nhận. Khác zca best-effort (`wpSink.ts:282`): Hub
 * 5xx hay tắt 2 phút không làm mất event - đúng điều kiện G-1a.
 *
 * Lịch thử lại: 1 s → 2 s → 4 s → … → 300 s (kẹp), tối đa `MAX_ATTEMPTS` rồi
 * `dead` + cảnh báo. Thứ tự KHÔNG bảo đảm giữa các event (WP sắp theo
 * `message_time`, 01 §6).
 *
 * Cửa sổ thử lại = `OUTBOX_MAX_AGE_HOURS` (mặc định 48 giờ). Bản đầu (T-20) chỉ 10 lần ≈ 4 phút,
 * đủ cho "Hub tắt 2 phút" của G-1a nhưng THUA zca-bridge (25 lần × 300 s ≈ 2 giờ): dữ liệu thật
 * 2026-09-26 cho thấy Hub tắc nhiều giờ đến nhiều ngày (481 job zca chết từ 22/8), nếu giữ 4 phút
 * thì mọi đợt tắc đều làm mất tin. Đếm theo SỐ LẦN (không theo đồng hồ) để test đồng hồ giả xác định.
 * Worker gửi tuần tự nên sau đợt tắc dài Hub không bị dội song song.
 */

export type OutboxStatus = "pending" | "sent" | "dead";

export type OutboxRow = {
  id: number;
  tenantId: number;
  accountId: string;
  event: HubEvent["event"];
  payload: HubEvent;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
};

type Row = {
  id: number;
  tenant_id: number;
  account_id: string;
  event: string;
  payload: string;
  status: string;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
};

const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 300_000;

/** Số lần thử phủ `hours` giờ: đoạn tăng dần 1+2+…+256 s (9 lần ≈ 511 s) rồi mỗi lần 300 s */
export function maxAttemptsFor(hours: number): number {
  const rampSec = 511;
  return 9 + Math.max(1, Math.ceil((hours * 3600 - rampSec) / (MAX_BACKOFF_MS / 1000)));
}

export const MAX_ATTEMPTS = maxAttemptsFor(env.OUTBOX_MAX_AGE_HOURS);

/** Lỗi KHÔNG thử lại được (Hub 4xx, tenant đã xoá): đánh dấu `dead` ngay, lớn hơn mọi `MAX_ATTEMPTS` */
export const NON_RETRYABLE_ATTEMPTS = 1_000_000;

export function backoffMs(attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** Math.max(0, attempt - 1));
}

function toRow(r: Row): OutboxRow {
  let payload: HubEvent;
  try {
    payload = JSON.parse(r.payload) as HubEvent;
  } catch {
    payload = { event: r.event } as HubEvent;
  }
  return {
    id: Number(r.id),
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    event: r.event as HubEvent["event"],
    payload,
    status: r.status as OutboxStatus,
    attempts: Number(r.attempts),
    nextAttemptAt: r.next_attempt_at,
    lastError: r.last_error,
    createdAt: r.created_at,
    sentAt: r.sent_at,
  };
}

// [2026-10-13 01:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6/B14 — `x` = executor của giao dịch người gọi: hàng sổ cái token và sự kiện Hub ghi cùng một giao dịch
export async function enqueueOutbox(tenantId: number, accountId: string, payload: HubEvent, x: DbExecutor = getDb()): Promise<number> {
  const now = nowIso();
  const r = await x.run(
    "INSERT INTO outbox (tenant_id, account_id, event, payload, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)",
    [tenantId, accountId, payload.event, JSON.stringify(payload), now, now],
  );
  return r.lastInsertId;
}

/**
 * PHASE-0.87 BC-9/BC-13: ghi MỘT lần theo `idempotency_key` - batch chạy lại (batch journal sau crash, retry) không nhân đôi
 * sự kiện. Tìm trong outbox của đúng tenant+account+event (dòng `sent` giữ 3 ngày, `dead` giữ lại) - trả null khi đã có.
 */
export async function enqueueOutboxOnce(tenantId: number, accountId: string, payload: HubEvent & { idempotency_key: string }): Promise<number | null> {
  const needle = JSON.stringify(payload.idempotency_key); // có ngoặc kép ⇒ không khớp tiền tố của khoá khác
  const rows = await getDb().all<{ payload: string }>(
    "SELECT payload FROM outbox WHERE tenant_id = ? AND account_id = ? AND event = ? AND payload LIKE ?",
    [tenantId, accountId, payload.event, `%${needle.replace(/[%_\\]/g, "_")}%`],
  );
  for (const r of rows) {
    try {
      if ((JSON.parse(r.payload) as { idempotency_key?: string }).idempotency_key === payload.idempotency_key) return null;
    } catch {
      /* dòng hỏng - bỏ qua */
    }
  }
  return enqueueOutbox(tenantId, accountId, payload);
}

/**
 * [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8 — owner/staff captures of one number queued since `sinceIso`
 * (any status but dead), newest first: a "hôm nay ghi gì" question shows what was just sent before the site has filed it.
 */
export async function listOwnerCapturesSince(tenantId: number, accountId: string, sinceIso: string, limit = 50): Promise<OutboxRow[]> {
  const rows = await getDb().all<Row>(
    "SELECT * FROM outbox WHERE tenant_id = ? AND account_id = ? AND event = 'owner_capture' AND status <> 'dead' AND created_at >= ? ORDER BY id DESC LIMIT ?",
    [tenantId, accountId, sinceIso, intParam(limit, 50)],
  );
  return rows.map(toRow);
}

/**
 * Event đến hạn gửi, cũ nhất trước.
 * [2026-10-13 11:25 PM Johnny Chu - Chu Hoàng Anh] `events` (tuỳ chọn): chỉ lấy các loại event này - để event người dùng đang chờ
 * (owner_capture) không phải xếp sau hàng nghìn dòng usage khi hàng đợi dài.
 */
export async function listDueOutbox(nowUtc: string, limit = 50, events?: readonly string[]): Promise<OutboxRow[]> {
  const only = events && events.length > 0 ? ` AND event IN (${events.map(() => "?").join(",")})` : "";
  const rows = await getDb().all<Row>(
    `SELECT * FROM outbox WHERE status = 'pending' AND next_attempt_at <= ?${only} ORDER BY id ASC LIMIT ?`,
    [nowUtc, ...(events ?? []), intParam(limit, 50)],
  );
  return rows.map(toRow);
}

export async function markOutboxSent(id: number): Promise<void> {
  await getDb().run("UPDATE outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ?", [nowIso(), id]);
}

/** Ghi lỗi + lên lịch lần sau; quá MAX_ATTEMPTS ⇒ dead. Trả trạng thái mới. */
export async function markOutboxFailed(id: number, attempts: number, error: string): Promise<OutboxStatus> {
  const dead = attempts >= MAX_ATTEMPTS;
  const next = new Date(Date.now() + backoffMs(attempts)).toISOString();
  await getDb().run(
    "UPDATE outbox SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?",
    [dead ? "dead" : "pending", attempts, next, error.slice(0, 500), id],
  );
  return dead ? "dead" : "pending";
}

/** Đếm theo trạng thái - cho `/wp/diagnostics` và `/wp/metrics` (D-L13) */
export async function outboxStats(tenantId?: number): Promise<{ pending: number; sent: number; dead: number; oldestPendingAt: string | null }> {
  const where = tenantId === undefined ? "" : " WHERE tenant_id = ?";
  const params = tenantId === undefined ? [] : [tenantId];
  const rows = await getDb().all<{ status: string; n: number; oldest: string | null }>(
    `SELECT status, COUNT(*) AS n, MIN(created_at) AS oldest FROM outbox${where} GROUP BY status`,
    params,
  );
  const out = { pending: 0, sent: 0, dead: 0, oldestPendingAt: null as string | null };
  for (const r of rows) {
    if (r.status === "pending") {
      out.pending = Number(r.n);
      out.oldestPendingAt = r.oldest;
    } else if (r.status === "sent") out.sent = Number(r.n);
    else if (r.status === "dead") out.dead = Number(r.n);
  }
  return out;
}

/** Dọn event đã gửi cũ hơn N ngày; giữ `dead` để vận hành xem lại */
export async function pruneSentOutbox(retentionDays = 3): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return (await getDb().run("DELETE FROM outbox WHERE status = 'sent' AND sent_at < ?", [cutoff])).changes;
}

/** Mở lại event `dead` (vận hành sửa Hub xong) - trả số dòng */
export async function requeueDeadOutbox(tenantId?: number): Promise<number> {
  const where = tenantId === undefined ? "" : " AND tenant_id = ?";
  const params: (string | number)[] = [nowIso()];
  if (tenantId !== undefined) params.push(tenantId);
  return (
    await getDb().run(`UPDATE outbox SET status = 'pending', attempts = 0, next_attempt_at = ? WHERE status = 'dead'${where}`, params)
  ).changes;
}

/** Xoá toàn bộ outbox của một tenant (1c-5) */
export async function deleteOutboxOfTenant(tenantId: number): Promise<number> {
  return (await getDb().run("DELETE FROM outbox WHERE tenant_id = ?", [tenantId])).changes;
}
