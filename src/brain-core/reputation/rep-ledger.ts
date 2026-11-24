/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 — sổ uy tín: đọc dữ kiện của tenant từ DB của cell ⇒ rep-points.ts (thuần) ⇒ ghi các dòng
// `rep.point` đến hạn bằng `audit()` (doc 35 C-BM3, doc 30 BM-8) — tệp mới. Chạy theo GIỜ cùng nhịp brain-standing của ledger-worker; idempotent
// (khoá `rep:<tenant>:<kind>:<ref>` đọc trước khi ghi). Cũng cấp các trường brain-standing@2 (C-BM4) và dọn guru_day_counters > 400 ngày.
// Không bao giờ ném ra ngoài nhịp: sổ phụ hỏng không được làm chết tiến trình bot.
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getDb, nowIso, type DbExecutor, type DbPort } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js"; // [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — dòng khoá ghi sổ
import { createLogger } from "../../shared/logger.js";
import { dayKeyOf, todayKey } from "../../shared/zone-time.js";
import { audit } from "../../tenant/audit-log.js";
import { CASE_FEEDBACK_ACTION } from "../../ops/case-feedback.js";
import { feedbackRowOf } from "../../ops/case-scoreboard.js";
import { GURU_FEEDBACK_ACTION, guruFeedbackRowOf } from "../../ops/guru-feedback.js";
import { addDays, duePoints, REP_POINT_ACTION, repDetail, reputationFields, type CaseVote, type DayFact, type ExistingPoint, type GuruFeedbackFact, type RepInputs, type RepPoint, type ReputationFields } from "./rep-points.js";

const log = createLogger("rep-ledger");

/** cửa sổ đọc phiếu / phản hồi để chấm (khớp FEEDBACK_DAYS_MAX của ops-feedback.ts); nhịp giờ nên không bỏ sót */
const SOURCE_DAYS = 30;
/** lịch sử ngày cho chuỗi workday (streak7) và giữ guru_day_counters */
const COUNTER_DAYS = 400;

export type AllFn = <T>(sql: string, params?: unknown[]) => Promise<T[]>;
const defaultAll: AllFn = (sql, params = []) => getDb().all(sql, params as never[]) as never;

type AuditRow = { id: number; tenant_id: number; account_id: string; detail: string; created_at: string };

/** THUẦN — một dòng audit rep.point ⇒ điểm (null khi hỏng) */
export function existingPointOf(detail: string): ExistingPoint | null {
  try {
    const d = JSON.parse(detail) as { k?: unknown; kind?: unknown; ref?: unknown; points?: unknown; day?: unknown };
    if (typeof d.k !== "string" || typeof d.kind !== "string" || typeof d.ref !== "string" || typeof d.day !== "string") return null;
    return { k: d.k, kind: d.kind, ref: d.ref, points: Math.trunc(Number(d.points)) || 0, day: d.day };
  } catch {
    return null;
  }
}

/** sổ rep.point của một tenant (mọi thời điểm — nhiệm vụ một lần cần cả sổ) */
export async function loadRepPoints(tenantId: number, all: AllFn = defaultAll): Promise<ExistingPoint[]> {
  const rows = await all<{ detail: string }>("SELECT detail FROM audit_log WHERE tenant_id = ? AND action = ? ORDER BY id ASC LIMIT 100000", [tenantId, REP_POINT_ACTION]);
  return rows.map((r) => existingPointOf(r.detail)).filter((p): p is ExistingPoint => p !== null);
}

async function guruFeedbackFacts(tenantId: number, fromIso: string, all: AllFn): Promise<GuruFeedbackFact[]> {
  const rows = await all<AuditRow>("SELECT id, tenant_id, account_id, detail, created_at FROM audit_log WHERE tenant_id = ? AND action = ? AND created_at >= ? ORDER BY id ASC LIMIT 20000", [tenantId, GURU_FEEDBACK_ACTION, fromIso]);
  return rows.map(guruFeedbackRowOf).filter((r): r is NonNullable<typeof r> => r !== null).map((r) => ({ id: r.id, kind: r.kind, guru_id: r.guru_id, day: r.day }));
}

/** dữ kiện của MỘT tenant cho duePoints */
export async function loadRepInputs(tenantId: number, now: Date = new Date(), tz: string = botTimeZone(), all: AllFn = defaultAll): Promise<RepInputs> {
  const today = todayKey(tz, now);
  const fromSrc = new Date(now.getTime() - SOURCE_DAYS * 86_400_000).toISOString();
  const n = async (sql: string, params: unknown[]) => Number((await all<{ n: number | null }>(sql, params))[0]?.n ?? 0);
  const zalo = await n("SELECT COUNT(*) AS n FROM accounts WHERE tenant_id = ? AND zalo_uid <> ''", [tenantId]);
  const conns = await n("SELECT COUNT(*) AS n FROM channel_connections WHERE tenant_id = ? AND enabled = 1", [tenantId]);
  const connGuru = await n("SELECT COUNT(*) AS n FROM channel_connections WHERE tenant_id = ? AND enabled = 1 AND guru_id > 0", [tenantId]);
  const accGuru = await n("SELECT COUNT(*) AS n FROM accounts a JOIN agents g ON g.id = a.agent_id WHERE a.tenant_id = ? AND g.agent_ref LIKE 'guru:%' AND g.agent_ref <> 'guru:0'", [tenantId]);
  const replies = await n("SELECT SUM(replies) AS n FROM guru_day_counters WHERE tenant_id = ?", [tenantId]);
  const days = await all<{ day: string; c: number; t: number }>("SELECT day, SUM(customers) AS c, SUM(tool_ok) AS t FROM guru_day_counters WHERE tenant_id = ? AND day >= ? GROUP BY day", [tenantId, addDays(today, -COUNTER_DAYS)]);
  const votes = await all<AuditRow>("SELECT id, tenant_id, account_id, detail, created_at FROM audit_log WHERE tenant_id = ? AND action = ? AND created_at >= ? ORDER BY id ASC LIMIT 5000", [tenantId, CASE_FEEDBACK_ACTION, fromSrc]);
  const caseVotes: CaseVote[] = votes
    .map((r) => ({ v: feedbackRowOf(r), at: r.created_at }))
    .filter((x): x is { v: NonNullable<ReturnType<typeof feedbackRowOf>>; at: string } => x.v !== null)
    .map(({ v, at }) => ({ id: v.id, case: v.case, verdict: v.verdict, turn_ref: v.turn_ref ?? null, run_kind: v.run_kind, reasons: v.reasons ?? [], day: safeDay(at, tz) }));
  return {
    tenantId,
    today,
    zaloConnected: zalo + conns > 0,
    guruBound: connGuru + accGuru > 0,
    repliesTotal: replies,
    days: days.map((d): DayFact => ({ day: String(d.day), customers: Number(d.c) || 0, tool_ok: Number(d.t) || 0 })),
    caseVotes,
    guruFeedback: await guruFeedbackFacts(tenantId, fromSrc, all),
    existing: await loadRepPoints(tenantId, all),
  };
}

const safeDay = (iso: string, tz: string): string => {
  try {
    return dayKeyOf(iso, tz);
  } catch {
    return iso.slice(0, 10);
  }
};

// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — chống ghi trùng `rep.point` khi NHIỀU tiến trình cell chung một CSDL. "Đọc lại ngay trước khi ghi"
// (bản S144-CELL2) vẫn hở: hai tiến trình cùng đọc xong rồi cùng ghi. Không thêm bảng: dùng ĐÚNG cơ chế sổ cái token đang dùng (ledger-store.ts) — giao dịch
// `withTx` + khoá MỘT dòng có sẵn: MySQL `SELECT … FOR UPDATE` (khoá hàng InnoDB, nhả lúc COMMIT ⇒ tiến trình sau đọc thấy dòng tiến trình trước vừa ghi),
// SQLite `BEGIN IMMEDIATE` (một người ghi). Dòng khoá: `runtime_settings` khoá `rep_ledger_lock` (value rỗng ⇒ key-rotation bỏ qua; không ai đọc như cài đặt).
// Upsert CÓ update (ON DUPLICATE KEY UPDATE ⇒ khoá X ngay) thay vì INSERT IGNORE (khoá S rồi nâng X ⇒ hai tiến trình có thể deadlock).
// Trong khoá: đọc lại sổ bằng `tx` ⇒ TÍNH LẠI duePoints với sổ mới (trần khen / ngày, case_fix→case_up đúng cả khi tiến trình kia vừa ghi) ⇒ ghi bằng `tx`.
// Nhanh: không có gì đến hạn ⇒ không mở giao dịch, không khoá.
export const REP_LOCK_KEY = "rep_ledger_lock";
const forUpdate = (x: DbExecutor): string => (x.dialect === "mysql" ? " FOR UPDATE" : "");
const txAll = (tx: DbExecutor): AllFn => (sql, params = []) => tx.all(sql, params as never[]) as never;

/** ghi các dòng đến hạn của MỘT tenant DƯỚI KHOÁ (giao dịch); trả các dòng đã ghi */
export async function writeDuePointsLocked(tenantId: number, inputs: RepInputs, db: DbPort = getDb()): Promise<RepPoint[]> {
  return db.withTx(async (tx) => {
    await tx.run(upsertSql({ table: "runtime_settings", insert: ["`key`", "value", "updated_at"], conflict: ["`key`"], update: { updated_at: "EXCLUDED.updated_at" } }, tx.dialect), [REP_LOCK_KEY, "", nowIso()]);
    await tx.get(`SELECT \`key\` FROM runtime_settings WHERE \`key\` = ?${forUpdate(tx)}`, [REP_LOCK_KEY]);
    const due = duePoints({ ...inputs, existing: await loadRepPoints(tenantId, txAll(tx)) });
    for (const p of due) await audit({ tenantId, actor: "cell", action: REP_POINT_ACTION, detail: repDetail(p) }, tx);
    return due;
  });
}

/** chấm MỘT tenant: đọc ⇒ tính ⇒ ghi các dòng đến hạn (actor `cell`) dưới khoá. Trả các dòng đã ghi. */
export async function scoreTenant(tenantId: number, now: Date = new Date(), tz: string = botTimeZone()): Promise<RepPoint[]> {
  const inputs = await loadRepInputs(tenantId, now, tz);
  if (!duePoints(inputs).length) return [];
  // đọc lại + tính lại + ghi trong MỘT giao dịch có khoá (hai tiến trình cell chung một CSDL ⇒ mỗi khoá đúng một dòng)
  return writeDuePointsLocked(tenantId, inputs);
}

/** tenant > 0 có số / kênh / bộ đếm Guru / phiếu hướng dẫn */
export async function repTenants(all: AllFn = defaultAll): Promise<number[]> {
  const ids = new Set<number>();
  for (const sql of [
    "SELECT DISTINCT tenant_id FROM accounts WHERE tenant_id > 0",
    "SELECT DISTINCT tenant_id FROM channel_connections WHERE tenant_id > 0",
    "SELECT DISTINCT tenant_id FROM guru_day_counters WHERE tenant_id > 0",
  ]) {
    for (const r of await all<{ tenant_id: number }>(sql).catch(() => [] as { tenant_id: number }[])) ids.add(Number(r.tenant_id));
  }
  return [...ids].filter((x) => x > 0).sort((a, b) => a - b);
}

let busy = false;
let lastPruneDay = "";

/** nhịp GIỜ (ledger-worker, cùng nhịp brain-standing): chấm mọi tenant; mỗi ngày một lần dọn guru_day_counters > 400 ngày. Không ném. */
export async function repTick(now: Date = new Date()): Promise<number> {
  if (busy) return 0;
  busy = true;
  let n = 0;
  try {
    const tz = botTimeZone();
    for (const t of await repTenants()) {
      try {
        n += (await scoreTenant(t, now, tz)).length;
      } catch (err) {
        log.warn({ tenantId: t, err: err instanceof Error ? err.message : String(err) }, "Chấm sổ uy tín của tenant lỗi - giờ sau thử lại");
      }
    }
    const day = todayKey(tz, now);
    if (lastPruneDay !== day) {
      lastPruneDay = day;
      await getDb().run("DELETE FROM guru_day_counters WHERE day < ?", [addDays(day, -COUNTER_DAYS)]).catch(() => undefined);
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Nhịp sổ uy tín lỗi - giờ sau thử lại");
  } finally {
    busy = false;
  }
  return n;
}

/** các trường brain-standing@2 của MỘT tenant (đọc sổ, không ghi) */
export async function reputationOf(tenantId: number, now: Date = new Date(), tz: string = botTimeZone(), all: AllFn = defaultAll): Promise<ReputationFields> {
  const fromSrc = new Date(now.getTime() - SOURCE_DAYS * 86_400_000).toISOString();
  return reputationFields(await loadRepPoints(tenantId, all), await guruFeedbackFacts(tenantId, fromSrc, all), todayKey(tz, now));
}
