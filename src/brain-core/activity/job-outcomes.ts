/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9 — `job_outcomes`: bảng PHÁI SINH, một dòng mỗi VIỆC (doc 20 §3–§4)
//
// Dựng từ `token_ledger` của chính ngày đó mỗi lần rollup chạy (ghi đè theo (tenant, số, lượt)); mất bảng thì dựng lại, không mất gì. `billed_tokens` = Σ token tính phí của MỌI hàng sổ
// cùng `turn_id` (llm + tool + activity) và CHỈ ở cell: không có hàm nào ở đây trả token ra gói gửi site. Từ bảng này tính: số việc / điểm 30 ngày của một số, và `r` của mọi số
// trên cell cho trung vị hiệu quả (doc 20 §6).
import { getDb, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import type { Job } from "./activity-day.js";
import { JOB_POINTS_REV, median, ratioR } from "./job-points.js";

const COLS = ["tenant_id", "account_id", "turn_id", "day", "status", "outcomes", "points", "billed_tokens", "ledger_seq_max", "points_rev", "updated_at"];

/** Token tính phí + seq cuối của mỗi lượt trong khoảng `[from, to)` của MỘT số */
export async function turnTokens(tenantId: number, accountId: string, from: string, to: string): Promise<Map<string, { tokens: number; seq: number }>> {
  const rows = await getDb().all<{ turn_id: string | null; t: number | string | null; s: number | string | null }>(
    "SELECT turn_id, SUM(billed_tokens) AS t, MAX(seq) AS s FROM token_ledger WHERE tenant_id = ? AND account_id = ? AND occurred_at >= ? AND occurred_at < ? AND turn_id IS NOT NULL GROUP BY turn_id",
    [tenantId, accountId, from, to],
  );
  const m = new Map<string, { tokens: number; seq: number }>();
  for (const r of rows) if (r.turn_id) m.set(String(r.turn_id), { tokens: Number(r.t ?? 0), seq: Number(r.s ?? 0) });
  return m;
}

/** Ghi đè các việc của một (tenant, số, ngày). Trả số dòng ghi. */
export async function persistJobOutcomes(tenantId: number, accountId: string, day: string, jobs: readonly Job[], tokens: ReadonlyMap<string, { tokens: number; seq: number }>): Promise<number> {
  if (jobs.length === 0) return 0;
  const db = getDb();
  const sql = upsertSql(
    { table: "job_outcomes", insert: COLS, conflict: ["tenant_id", "account_id", "turn_id"], update: Object.fromEntries(COLS.slice(3).map((c) => [c, `EXCLUDED.${c}`])) },
    db.dialect,
  );
  const now = nowIso();
  await db.withTx(async (tx) => {
    for (const j of jobs) {
      const t = tokens.get(j.turnId);
      await tx.run(sql, [tenantId, accountId, j.turnId, day, j.status, JSON.stringify(j.outcomes), j.points, t?.tokens ?? 0, t?.seq ?? 0, JOB_POINTS_REV, now]);
    }
  });
  return jobs.length;
}

export type JobStats = { jobsDone: number; jobsFailed: number; points: number; billedTokens: number };

/** Số việc / điểm / token của một số trong `[fromDay, toDay]` (ngày giờ bot, bao gồm hai đầu) — token CHỈ để tính hiệu quả ở cell */
export async function jobStats(tenantId: number, accountId: string, fromDay: string, toDay: string): Promise<JobStats> {
  const r = await getDb().get<{ d: number | string | null; f: number | string | null; p: number | string | null; t: number | string | null }>(
    "SELECT SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS d, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS f, SUM(points) AS p, SUM(billed_tokens) AS t FROM job_outcomes WHERE tenant_id = ? AND account_id = ? AND day >= ? AND day <= ?",
    [tenantId, accountId, fromDay, toDay],
  );
  return { jobsDone: Number(r?.d ?? 0), jobsFailed: Number(r?.f ?? 0), points: Number(r?.p ?? 0), billedTokens: Number(r?.t ?? 0) };
}

let cache: { key: string; at: number; value: number | null } | null = null;
const CACHE_MS = 5 * 60_000;

/** Trung vị của `r` (điểm / (token/10 000)) của mọi số ĐỦ việc trên cell trong `[fromDay, toDay]`; cache 5 phút. null khi không số nào đủ việc. */
export async function cellMedianR(fromDay: string, toDay: string, nowMs: number = Date.now()): Promise<number | null> {
  const key = `${fromDay}|${toDay}`;
  if (cache && cache.key === key && nowMs - cache.at < CACHE_MS) return cache.value;
  const rows = await getDb().all<{ d: number | string | null; p: number | string | null; t: number | string | null }>(
    "SELECT SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS d, SUM(points) AS p, SUM(billed_tokens) AS t FROM job_outcomes WHERE day >= ? AND day <= ? GROUP BY tenant_id, account_id LIMIT 5000",
    [fromDay, toDay],
  );
  const rs: number[] = [];
  for (const r of rows) {
    const v = ratioR(Number(r.p ?? 0), Number(r.t ?? 0), Number(r.d ?? 0));
    if (v !== null) rs.push(v);
  }
  const value = median(rs);
  cache = { key, at: nowMs, value };
  return value;
}

/** chỉ test */
export function resetCellMedianCache(): void {
  cache = null;
}
