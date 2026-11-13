/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — chốt ngày sổ cái theo tenant (ledger-close@1, fixture s107/usage-batch.v12.json)
//
// Sau 00:10 BOT_TIMEZONE, mỗi tenant (kể cả tenant 0, không gửi Hub) được chốt MỘT dòng cho mỗi ngày đã qua - ngày không có lượt
// vẫn chốt (rows 0) để Hub biết không thiếu. Khoảng chốt LIỀN theo seq: (last_seq của ngày chốt trước, seq lớn nhất có
// occurred_at < hết ngày] - không có seq nào rơi giữa hai ngày. Dòng chốt + event `ledger_close` ghi chung một giao dịch.
// Hub trả `closes[]` trong phản hồi lô usage ⇒ `applyHubCloses` ghi `hub_ack_at` + `hub_status` (match · gap · mismatch).
// Hub 1.1 không trả `closes` ⇒ dòng chốt chỉ nằm chờ (không lỗi, không gửi lại).
import { getDb, type DbExecutor } from "../../db/index.js";
import { enqueueHubEventTx, kickOutbox } from "../../hub-sink/hub-sink.js";
import { dayKeyOf, zonedWallClockToUtc } from "../../shared/zone-time.js";
import { brainLogger } from "../log.js";
import { fixed, GENESIS_HASH } from "./ledger-math.js";

const log = brainLogger("ledger-close");

export const LEDGER_CLOSE_CONTRACT = "ledger-close@1";
/** Giờ chốt: ngày D được chốt khi đã qua 00:10 của ngày D+1 (BOT_TIMEZONE) */
export const CLOSE_AFTER_MINUTES = 10;
/** Tối đa số ngày đuổi kịp mỗi lượt chạy (cell tắt lâu) */
const MAX_CATCH_UP_DAYS = 31;

/** ledger-close@1 trên wire (fixture: event thứ 3 của usage-batch.v12) - `event` chỉ là nhãn nội bộ của outbox */
export type LedgerCloseEvent = {
  event: "ledger_close";
  type: "ledger_close";
  contract: typeof LEDGER_CLOSE_CONTRACT;
  key_id: number;
  day: string;
  timezone: string;
  first_seq: number;
  last_seq: number;
  rows: number;
  sum_real_tokens: number;
  sum_billed_tokens: number;
  sum_cost_usd: string;
  sum_revenue_usd: string;
  tool_calls: number;
  last_hash: string;
  ts: string;
};

export type LedgerCloseRow = {
  tenant_id: number;
  day: string;
  timezone: string;
  first_seq: number;
  last_seq: number;
  rows_count: number;
  tool_calls: number;
  sum_real_tokens: number;
  sum_billed_tokens: number;
  sum_cost_e8: number;
  sum_revenue_e8: number;
  last_hash: string;
  closed_at: string;
  hub_ack_at: string | null;
  hub_status: string | null;
  hub_detail: string | null;
  purged_at: string | null;
};

export function nextDay(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function prevDay(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`) - 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 00:00 của `day` theo `tz`, dạng UTC ISO (so trực tiếp với occurred_at) */
export function dayStartUtc(day: string, tz: string): string {
  return zonedWallClockToUtc(day, "00:00", tz) ?? `${day}T00:00:00.000Z`;
}

/** Ngày cuối cùng được chốt lúc `now`: ngày đã kết thúc từ ít nhất 10 phút trước */
export function lastClosableDay(now: Date, tz: string): string {
  return prevDay(dayKeyOf(new Date(now.getTime() - CLOSE_AFTER_MINUTES * 60_000).toISOString(), tz));
}

export function closeEventOf(c: LedgerCloseRow, now: Date): LedgerCloseEvent {
  return {
    event: "ledger_close",
    type: "ledger_close",
    contract: LEDGER_CLOSE_CONTRACT,
    key_id: Number(c.tenant_id),
    day: c.day,
    timezone: c.timezone,
    first_seq: Number(c.first_seq),
    last_seq: Number(c.last_seq),
    rows: Number(c.rows_count),
    sum_real_tokens: Number(c.sum_real_tokens),
    sum_billed_tokens: Number(c.sum_billed_tokens),
    sum_cost_usd: fixed(BigInt(c.sum_cost_e8), 8)!,
    sum_revenue_usd: fixed(BigInt(c.sum_revenue_e8), 8)!,
    tool_calls: Number(c.tool_calls),
    last_hash: c.last_hash,
    ts: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/** Chốt MỘT ngày của MỘT tenant (giao dịch riêng). Đã chốt ⇒ null. */
export async function closeLedgerDay(tenantId: number, day: string, tz: string, now: Date = new Date()): Promise<LedgerCloseRow | null> {
  let made: LedgerCloseRow | null = null;
  let enqueued = false;
  await getDb().withTx(async (tx) => {
    if (await tx.get("SELECT 1 AS x FROM token_ledger_closes WHERE tenant_id = ? AND day = ?", [tenantId, day])) return;
    const prev = await tx.get<{ last_seq: number; last_hash: string }>("SELECT last_seq, last_hash FROM token_ledger_closes WHERE tenant_id = ? AND day < ? ORDER BY day DESC LIMIT 1", [tenantId, day]);
    const prevLast = Number(prev?.last_seq ?? 0);
    const dayEnd = dayStartUtc(nextDay(day), tz);
    const top = await tx.get<{ s: number | null }>("SELECT MAX(seq) AS s FROM token_ledger WHERE tenant_id = ? AND seq > ? AND occurred_at < ?", [tenantId, prevLast, dayEnd]);
    const lastSeq = top?.s === null || top?.s === undefined ? prevLast : Number(top.s);
    const agg = await tx.get<{ n: number; s_real: number | null; billed: number | null; cost: number | null; rev: number | null; tools: number | null }>(
      "SELECT COUNT(*) AS n, SUM(real_tokens) AS s_real, SUM(billed_tokens) AS billed, SUM(COALESCE(cost_e8, 0)) AS cost, SUM(COALESCE(revenue_e8, 0)) AS rev, SUM(CASE WHEN entry_kind = 'tool' THEN 1 ELSE 0 END) AS tools FROM token_ledger WHERE tenant_id = ? AND seq > ? AND seq <= ?",
      [tenantId, prevLast, lastSeq],
    );
    // Ngày rỗng giữ băm cuối của ngày trước (chưa từng chốt ⇒ genesis): mỏ neo của chuỗi không đổi
    let lastHash = prev?.last_hash ?? GENESIS_HASH;
    if (lastSeq > prevLast) lastHash = (await tx.get<{ row_hash: string }>("SELECT row_hash FROM token_ledger WHERE tenant_id = ? AND seq = ?", [tenantId, lastSeq]))?.row_hash ?? lastHash;
    const row: LedgerCloseRow = {
      tenant_id: tenantId,
      day,
      timezone: tz,
      first_seq: prevLast + 1,
      last_seq: lastSeq,
      rows_count: Number(agg?.n ?? 0),
      tool_calls: Number(agg?.tools ?? 0),
      sum_real_tokens: Number(agg?.s_real ?? 0),
      sum_billed_tokens: Number(agg?.billed ?? 0),
      sum_cost_e8: Number(agg?.cost ?? 0),
      sum_revenue_e8: Number(agg?.rev ?? 0),
      last_hash: lastHash,
      closed_at: now.toISOString(),
      hub_ack_at: null,
      hub_status: null,
      hub_detail: null,
      purged_at: null,
    };
    await insertClose(tx, row);
    made = row;
    // Tenant 0 (chủ cell) chốt để kiểm băm / giữ sổ, không có Hub
    if (tenantId > 0) enqueued = (await enqueueHubEventTx(tx, tenantId, "", closeEventOf(row, now))) !== null;
  });
  if (enqueued) kickOutbox();
  return made;
}

async function insertClose(tx: DbExecutor, r: LedgerCloseRow): Promise<void> {
  await tx.run(
    "INSERT INTO token_ledger_closes (tenant_id, day, timezone, first_seq, last_seq, rows_count, tool_calls, sum_real_tokens, sum_billed_tokens, sum_cost_e8, sum_revenue_e8, last_hash, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [r.tenant_id, r.day, r.timezone, r.first_seq, r.last_seq, r.rows_count, r.tool_calls, r.sum_real_tokens, r.sum_billed_tokens, r.sum_cost_e8, r.sum_revenue_e8, r.last_hash, r.closed_at],
  );
}

/** Tenant cần chốt: mọi tenant chưa xoá + mọi tenant đã có đầu sổ (gồm tenant 0) */
async function tenantsToClose(): Promise<number[]> {
  const db = getDb();
  const a = await db.all<{ id: number }>("SELECT key_id AS id FROM tenants WHERE status <> 'deleted'");
  const b = await db.all<{ id: number }>("SELECT tenant_id AS id FROM token_ledger_heads");
  return [...new Set([...a, ...b].map((r) => Number(r.id)))].sort((x, y) => x - y);
}

/** Một lượt chốt: mọi tenant, mọi ngày còn thiếu tới `lastClosableDay` (đuổi kịp ≤ 31 ngày/lượt). Không ném. */
export async function runDailyCloses(tz: string, now: Date = new Date()): Promise<{ closed: number }> {
  let closed = 0;
  const last = lastClosableDay(now, tz);
  try {
    for (const tenantId of await tenantsToClose()) {
      const db = getDb();
      const lastClose = await db.get<{ day: string }>("SELECT day FROM token_ledger_closes WHERE tenant_id = ? ORDER BY day DESC LIMIT 1", [tenantId]);
      let day: string;
      if (lastClose) day = nextDay(lastClose.day);
      else {
        const first = await db.get<{ at: string | null }>("SELECT MIN(occurred_at) AS at FROM token_ledger WHERE tenant_id = ?", [tenantId]);
        day = first?.at ? dayKeyOf(first.at, tz) : last;
      }
      for (let n = 0; day <= last && n < MAX_CATCH_UP_DAYS; n++, day = nextDay(day)) {
        if (await closeLedgerDay(tenantId, day, tz, now)) closed++;
      }
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Chốt ngày sổ cái lỗi - thử lại lượt sau");
  }
  return { closed };
}

export type HubCloseAnswer = { key_id?: unknown; day?: unknown; status?: unknown; [k: string]: unknown };

/** Phản hồi `closes[]` của Hub (lô usage) ⇒ hub_ack_at + hub_status (+ chi tiết gap / mismatch). Hub 1.1 không gửi ⇒ không làm gì. */
export async function applyHubCloses(closes: unknown, now: Date = new Date()): Promise<number> {
  if (!Array.isArray(closes)) return 0;
  let n = 0;
  for (const c of closes as HubCloseAnswer[]) {
    const keyId = Number(c?.key_id);
    const day = typeof c?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.day) ? c.day : "";
    const status = typeof c?.status === "string" ? c.status.slice(0, 16) : "";
    if (!(keyId > 0) || !day || !status) continue;
    const { key_id: _k, day: _d, status: _s, ...detail } = c;
    const r = await getDb().run("UPDATE token_ledger_closes SET hub_ack_at = ?, hub_status = ?, hub_detail = ? WHERE tenant_id = ? AND day = ?", [now.toISOString(), status, JSON.stringify(detail).slice(0, 500), keyId, day]);
    if (r.changes > 0) n++;
    if (status !== "match") log.warn({ keyId, day, status }, "Hub đối soát chốt ngày lệch - xem trang Toàn vẹn");
  }
  return n;
}
