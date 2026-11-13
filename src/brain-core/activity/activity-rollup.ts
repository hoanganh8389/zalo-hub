/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 04:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — đọc sổ cái, gộp theo ngày giờ bot, gửi `activity-day@1` (cell → Hub → site)
//
// Mỗi nhịp (10 phút, cùng nhịp chốt ngày): với mỗi (tenant > 0, số) có hàng sổ trong 7 ngày gần đây ⇒ gộp HÔM NAY và HÔM QUA; gói nào có băm khác gói đã gửi (bảng
// `activity_day_sent`) thì gửi. Site GHI ĐÈ cả hàng (không cộng dồn) nên gửi lại nhiều lần vô hại; ngày đang chạy được cập nhật mỗi khi số đổi. Hub chỉ chuyển tiếp.
// Số 0 thật được gửi (số hoạt động "0 khách" là thông tin), nhưng ngày cell CHƯA đo thì gói mang `measured:false` để site nói "chưa có số" thay vì in 0 (R-ACTIVITY-7).
// 404 (Hub/site chưa có route) ⇒ lùi dần, giữ nguyên, KHÔNG ảnh hưởng bản tin cũ. Không ném.
import { DateTime } from "luxon";
import { env } from "../../config/env.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getDb, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { backoffMs } from "../../hub-sink/outbox-store.js";
import { todayKey, zonedWallClockToUtc } from "../../shared/zone-time.js";
import { authAccountFor } from "../ledger/client-ledger-sender.js";
import { brainLogger } from "../log.js";
import { efficiencyScore } from "./job-points.js";
import { cellMedianR, jobStats, persistJobOutcomes, turnTokens } from "./job-outcomes.js";
import {
  activityDayHash,
  assertNoMoneyKeys,
  buildActivityDay,
  buildJobs,
  streakEndingAt,
  type ActivityDay,
  type ActivityLedgerRow,
} from "./activity-day.js";

const log = brainLogger("activity-rollup");

const TIMEOUT_MS = 15_000;
const RECENT_DAYS = 7;
const CONTACT_CHUNK = 400;
const ROW_COLS = "entry_kind, platform, channel_ref, thread_id, turn_id, actor_role, contact_ref, tool, is_error, thread_kind, event_kind, activity_class, activity_code";

const wireId = (id: string): number | string => (/^\d{1,15}$/.test(id) ? Number(id) : id);

export const activityDayUrl = (baseUrl = env.HUB_BASE_URL): string => `${baseUrl.replace(/\/+$/, "")}/zalo-hub/activity-day`;

/** Ngày kế (YYYY-MM-DD) theo lịch — luxon, không cộng cứng 24 giờ */
export const nextDay = (day: string): string => DateTime.fromISO(day, { zone: "UTC" }).plus({ days: 1 }).toISODate() ?? day;
export const prevDay = (day: string): string => DateTime.fromISO(day, { zone: "UTC" }).minus({ days: 1 }).toISODate() ?? day;

/** [bắt đầu, kết thúc) của một ngày giờ bot, dạng UTC ISO (khớp cột `occurred_at`) */
export function dayBoundsUtc(day: string, tz: string): { from: string; to: string } {
  return { from: zonedWallClockToUtc(day, "00:00:00", tz) ?? `${day}T00:00:00.000Z`, to: zonedWallClockToUtc(nextDay(day), "00:00:00", tz) ?? `${nextDay(day)}T00:00:00.000Z` };
}

export type Gauges = { groups_joined: number; connections_active: number };

/** Gom MỘT (tenant, số, ngày) từ sổ cái. Trả null khi số không có hàng sổ nào (không có gì để nói). */
export async function computeActivityDay(tenantId: number, accountId: string, day: string, now: Date = new Date(), tz = botTimeZone()): Promise<ActivityDay | null> {
  const db = getDb();
  const { from, to } = dayBoundsUtc(day, tz);
  const head = await db.get<{ last_account_seq: number }>("SELECT last_account_seq FROM token_ledger_account_heads WHERE tenant_id = ? AND account_id = ?", [tenantId, accountId]);
  if (!head) return null;

  const rows = await db.all<ActivityLedgerRow>(
    `SELECT ${ROW_COLS} FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND occurred_at >= ? AND occurred_at < ? AND entry_kind IN ('activity', 'tool') ORDER BY seq ASC`,
    [tenantId, accountId, from, to],
  );

  // khách có lượt đã giao TRƯỚC ngày này (để biết "khách mới")
  const contacts = [...new Set(rows.filter((r) => r.entry_kind === "activity" && r.activity_code === "reply_delivered" && r.contact_ref).map((r) => String(r.contact_ref)))];
  const prior = new Set<string>();
  for (let i = 0; i < contacts.length; i += CONTACT_CHUNK) {
    const part = contacts.slice(i, i + CONTACT_CHUNK);
    const ph = part.map(() => "?").join(",");
    const seen = await db.all<{ contact_ref: string }>(
      `SELECT DISTINCT contact_ref FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND entry_kind = 'activity' AND activity_code = 'reply_delivered' AND occurred_at < ? AND contact_ref IN (${ph})`,
      [tenantId, accountId, from, ...part],
    );
    for (const s of seen) prior.add(String(s.contact_ref));
  }

  // chuỗi ngày: các GIỜ UTC có lượt đã giao (≤ 400 ngày) → đổi sang ngày giờ bot trong JS (đúng cả khi múi giờ có DST)
  const hours = await db.all<{ h: string }>(
    "SELECT DISTINCT substr(occurred_at, 1, 13) AS h FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND entry_kind = 'activity' AND activity_code = 'reply_delivered' AND actor_role = 'customer' AND occurred_at < ? AND occurred_at >= ?",
    [tenantId, accountId, to, new Date(Date.parse(to) - 400 * 86_400_000).toISOString()],
  );
  const activeDays = new Set<string>();
  for (const r of hours) activeDays.add(todayKey(tz, new Date(`${r.h}:30:00.000Z`)));
  const streak = streakEndingAt(activeDays, day, todayKey(tz, now));

  const first = await db.get<{ t: string | null }>("SELECT MIN(occurred_at) AS t FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'activity'", [tenantId]);
  const measured = !!first?.t && first.t < to;

  const g = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM threads WHERE account_id = ? AND thread_type = 1", [accountId]);
  const c = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM channel_connections WHERE tenant_id = ? AND enabled = 1", [tenantId]);
  const last = await db.get<{ row_hash: string }>("SELECT row_hash FROM token_ledger WHERE tenant_id = ? AND account_id = ? ORDER BY account_seq DESC LIMIT 1", [tenantId, accountId]);

  // [2026-10-15 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9/B10 — việc của ngày → `job_outcomes` (kèm token của lượt, chỉ ở cell) → điểm hiệu quả 30 ngày so với trung vị của cell.
  // Token KHÔNG đi vào gói: chỉ điểm hiệu quả 0–20 ra ngoài. Ghi lỗi không làm hỏng gói (hiệu quả = null).
  let efficiency: number | null = null;
  try {
    await persistJobOutcomes(tenantId, accountId, day, buildJobs(rows), await turnTokens(tenantId, accountId, from, to));
    const fromDay = prevDay(Array.from({ length: 28 }).reduce<string>((d) => prevDay(d), day)); // day − 29
    const st = await jobStats(tenantId, accountId, fromDay, day);
    efficiency = efficiencyScore({ points: st.points, billedTokens: st.billedTokens, jobsDone: st.jobsDone, medianR: await cellMedianR(fromDay, day, now.getTime()) });
  } catch (err) {
    log.warn({ tenantId, err: err instanceof Error ? err.message : String(err) }, "Không tính được việc/hiệu quả của ngày - gói đi không có điểm hiệu quả");
  }

  return buildActivityDay({
    day,
    rows,
    priorContacts: prior,
    gauges: { groups_joined: Number(g?.n ?? 0), connections_active: Number(c?.n ?? 0) },
    streakDays: streak,
    ledgerToSeq: Number(head.last_account_seq),
    ledgerRowRef: String(last?.row_hash ?? "").slice(-8),
    measured,
    efficiencyScore: efficiency,
  });
}

export type ActivityDayBody = ActivityDay & {
  key_id: number;
  account_id: number | string;
  auth_account_id: number | string;
  idempotency_key: string;
};

export function buildActivityDayBody(tenantId: number, accountId: string, authAccountId: string, d: ActivityDay): ActivityDayBody {
  const body: ActivityDayBody = {
    ...d,
    key_id: tenantId,
    account_id: wireId(accountId),
    auth_account_id: wireId(authAccountId),
    idempotency_key: `ad:${tenantId}:${accountId}:${d.day}:${activityDayHash(d).slice(0, 12)}`,
  };
  assertNoMoneyKeys(body);
  return body;
}

type Deps = { fetch?: typeof fetch; baseUrl?: string; cellSecret?: string; now?: Date; tz?: string };
type SentRow = { payload_hash: string; attempts: number; next_at: string; state: string };

/** Tính + gửi một (tenant, số, ngày) nếu băm khác lần gửi trước và đã đến hạn thử lại. Trả "sent" | "unchanged" | "wait" | "failed" | "skipped". */
export async function syncActivityDay(tenantId: number, accountId: string, day: string, deps: Deps = {}): Promise<"sent" | "unchanged" | "wait" | "failed" | "skipped"> {
  const now = deps.now ?? new Date();
  const db = getDb();
  const secret = deps.cellSecret ?? env.CELL_SECRET;
  if (!secret) return "skipped";
  const d = await computeActivityDay(tenantId, accountId, day, now, deps.tz);
  if (!d) return "skipped";
  const hash = activityDayHash(d);
  const prev = await db.get<SentRow>("SELECT payload_hash, attempts, next_at, state FROM activity_day_sent WHERE tenant_id = ? AND account_id = ? AND day = ?", [tenantId, accountId, day]);
  if (prev && prev.payload_hash === hash && prev.state === "ok") return "unchanged";
  if (prev && prev.next_at && prev.next_at > now.toISOString()) return "wait";

  const auth = await authAccountFor(tenantId, accountId);
  const attempts = (prev?.attempts ?? 0) + 1;
  const COLS = ["tenant_id", "account_id", "day", "payload_hash", "state", "attempts", "next_at", "sent_at", "last_error"];
  const upsert = upsertSql(
    { table: "activity_day_sent", insert: COLS, conflict: ["tenant_id", "account_id", "day"], update: Object.fromEntries(COLS.slice(3).map((c) => [c, `EXCLUDED.${c}`])) },
    db.dialect,
  );
  const save = async (state: string, patch: { hash?: string; error?: string | null; nextAt?: string; sent?: boolean }) => {
    await db.run(upsert, [tenantId, accountId, day, patch.hash ?? prev?.payload_hash ?? "", state, state === "ok" ? 0 : attempts, patch.nextAt ?? "", patch.sent ? nowIso() : null, patch.error ?? null]);
  };
  if (!auth) {
    await save("no_auth_account", { nextAt: new Date(now.getTime() + 15 * 60_000).toISOString(), error: "no active bridge account of this tenant on the cell" });
    return "failed";
  }
  const body = buildActivityDayBody(tenantId, accountId, auth, d);
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(activityDayUrl(deps.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
        "x-bizcity-key-id": String(tenantId),
        "x-bizcity-cell-id": env.CELL_ID,
        "x-bizcity-request-id": body.idempotency_key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; duplicate?: boolean; code?: string } | null;
    if (res.status === 200 && json && (json.ok === true || json.duplicate === true)) {
      await save("ok", { hash, sent: true });
      return "sent";
    }
    await save(res.status === 404 ? "no_route" : "backoff", { nextAt: new Date(now.getTime() + backoffMs(attempts)).toISOString(), error: `http ${res.status} ${json?.code ?? ""}`.trim() });
    if (attempts === 1 || attempts % 20 === 0) log.warn({ tenantId, status: res.status, attempts }, "Gói activity-day chưa được nhận - giữ lại, thử sau");
    return "failed";
  } catch (err) {
    await save("backoff", { nextAt: new Date(now.getTime() + backoffMs(attempts)).toISOString(), error: `transport: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500) });
    return "failed";
  }
}

let busy = false;

/** Một nhịp: mọi (tenant > 0, số) có hàng sổ trong 7 ngày ⇒ đồng bộ HÔM NAY + HÔM QUA. Không ném. Trả số gói đã gửi. */
export async function activityRollupTick(deps: Deps = {}): Promise<number> {
  if (busy || !(deps.cellSecret ?? env.CELL_SECRET)) return 0;
  busy = true;
  let sent = 0;
  try {
    const now = deps.now ?? new Date();
    const tz = deps.tz ?? botTimeZone();
    const today = todayKey(tz, now);
    const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString();
    const pairs = await getDb().all<{ tenant_id: number; account_id: string }>(
      "SELECT DISTINCT tenant_id, account_id FROM token_ledger WHERE tenant_id > 0 AND occurred_at >= ? LIMIT 5000",
      [since],
    );
    for (const p of pairs) {
      for (const day of [prevDay(today), today]) {
        const r = await syncActivityDay(Number(p.tenant_id), String(p.account_id), day, { ...deps, now, tz });
        if (r === "sent") sent++;
      }
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Nhịp activity-day lỗi - lần sau thử lại");
  } finally {
    busy = false;
  }
  return sent;
}

