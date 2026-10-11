import { getDb, nowIso } from "../../db/index.js";
import { readSetting, writeSetting } from "../../config/settings-cache.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("presence-store");

/**
 * Lịch sử kết nối từng số Zalo (PHASE-0.85 §Z5, S85-A8) - mỗi khoảng thời
 * gian là MỘT dòng `account_presence` (migration 010). `computeUptime`
 * (uptime.ts) đọc các khoảng này để tính % uptime theo cửa sổ bất kỳ.
 *
 * `unknown` KHÔNG phải trạng thái Zalo thật - là khoảng cell TỰ TẮT HẲN (không
 * có sự kiện nào ghi được, vd process bị kill/crash). Không tính vào tử số của
 * uptime nhưng vẫn tính vào mẫu số, và bật cờ `gaps` cho UI biết dữ liệu có lỗ.
 */
export type PresenceState = "up" | "down" | "unknown";

export type PresenceInterval = {
  accountId: string;
  tenantId: number;
  state: PresenceState;
  since: string;
  until: string | null;
};

const HEARTBEAT_KEY = "presence_heartbeat_at";

type OpenRow = { id: number; account_id: string; tenant_id: number; state: string; since: string };

/**
 * Đóng khoảng đang mở (nếu có) rồi mở khoảng mới - bỏ qua nếu trạng thái
 * không đổi (tránh sinh hàng loạt dòng trùng khi listener báo lại cùng
 * trạng thái). Gọi từ `setAccountStatus` (account-store.ts).
 */
export async function markPresence(
  accountId: string,
  tenantId: number,
  state: PresenceState,
  at: string = nowIso(),
): Promise<void> {
  const db = getDb();
  const open = await db.get<OpenRow>(
    "SELECT id, account_id, tenant_id, state, since FROM account_presence WHERE account_id = ? AND until IS NULL ORDER BY id DESC LIMIT 1",
    [accountId],
  );
  if (open && open.state === state) return;
  if (open) {
    await db.run("UPDATE account_presence SET until = ? WHERE id = ?", [at, open.id]);
  }
  await db.run(
    "INSERT INTO account_presence (account_id, tenant_id, state, since, until) VALUES (?, ?, ?, ?, NULL)",
    [accountId, tenantId, state, at],
  );
}

/** Ghi mốc "còn sống" mỗi lần heartbeat chạy (index.ts, mỗi 60 s) - đọc lại bởi `closeGapOnBoot` lần khởi động sau */
export async function recordPresenceHeartbeat(at: string = nowIso()): Promise<void> {
  await writeSetting(HEARTBEAT_KEY, at);
}

/**
 * Gọi MỘT LẦN lúc khởi động, TRƯỚC khi bất kỳ listener nào bắt đầu ghi trạng
 * thái mới. Mọi khoảng còn mở từ lần chạy trước (process cũ bị kill/crash,
 * không có cơ hội đóng khoảng) được đóng lại tại mốc heartbeat cuối, rồi một
 * khoảng `unknown` được chèn từ heartbeat cuối tới `at` - khoảng thời gian
 * cell hoàn toàn không chạy, không ai biết số đó lên hay xuống.
 *
 * Chưa từng có heartbeat nào (lần đầu cài đặt) ⇒ không đủ mốc để suy ra
 * khoảng hở, chỉ đóng khoảng mở tại chính `since` của nó (không chèn `unknown`).
 */
export async function closeGapOnBoot(at: string = nowIso()): Promise<void> {
  const db = getDb();
  const lastHeartbeat = readSetting(HEARTBEAT_KEY);
  const openRows = await db.all<OpenRow>("SELECT id, account_id, tenant_id, state, since FROM account_presence WHERE until IS NULL");
  for (const row of openRows) {
    const closeAt = lastHeartbeat ?? row.since;
    await db.run("UPDATE account_presence SET until = ? WHERE id = ?", [closeAt, row.id]);
    if (lastHeartbeat && lastHeartbeat < at) {
      await db.run(
        "INSERT INTO account_presence (account_id, tenant_id, state, since, until) VALUES (?, ?, 'unknown', ?, ?)",
        [row.account_id, row.tenant_id, lastHeartbeat, at],
      );
    }
  }
  if (openRows.length > 0) log.info({ accounts: openRows.length, lastHeartbeat }, "Đóng khoảng presence còn mở từ lần chạy trước");
}

/** Khoảng ĐANG MỞ của một số (trạng thái + mốc bắt đầu) - `null` nếu chưa từng ghi. Dùng cho §Z6 `zh_account_disconnected`. */
export async function currentPresence(accountId: string): Promise<{ state: PresenceState; since: string } | null> {
  const row = await getDb().get<{ state: string; since: string }>(
    "SELECT state, since FROM account_presence WHERE account_id = ? AND until IS NULL ORDER BY id DESC LIMIT 1",
    [accountId],
  );
  return row ? { state: row.state as PresenceState, since: row.since } : null;
}

/** Mọi khoảng của một số, cắt trong cửa sổ [from, to] ở tầng SQL (giảm dữ liệu kéo về) */
export async function listPresenceIntervals(accountId: string, from: string, to: string): Promise<PresenceInterval[]> {
  const rows = await getDb().all<{ account_id: string; tenant_id: number; state: string; since: string; until: string | null }>(
    "SELECT account_id, tenant_id, state, since, until FROM account_presence WHERE account_id = ? AND since < ? AND (until IS NULL OR until > ?) ORDER BY since",
    [accountId, to, from],
  );
  return rows.map((r) => ({
    accountId: r.account_id,
    tenantId: r.tenant_id,
    state: r.state as PresenceState,
    since: r.since,
    until: r.until,
  }));
}
