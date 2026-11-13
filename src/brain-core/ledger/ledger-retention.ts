/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B15 (D107-21, Q107-14) — giữ sổ cái 400 ngày trên cell
//
// Xoá theo NGÀY NGUYÊN (khoảng seq của một dòng chốt), chỉ khi ngày đó: cũ hơn 400 ngày, Hub đã ack khớp (`hub_ack_at` + `hub_status =
// match`) VÀ mọi account có hàng trong ngày đã được site xác nhận (`client_acked_seq ≥ account_seq` lớn nhất của account đó trong ngày).
// Thiếu một điều kiện ⇒ giữ, đếm vào `held` (trang Toàn vẹn hiện). Dòng chốt giữ mãi (`purged_at` ghi lại) - mỏ neo để `verifyChain`
// bắt đầu từ `last_hash` của ngày đã xoá. Tenant 0 (chủ cell) không có Hub / site để ack ⇒ chỉ cần quá hạn.
// Xoá theo lô nhỏ (500 seq / câu) để không giữ khoá lâu.
import { getDb } from "../../db/index.js";
import { dayKeyOf } from "../../shared/zone-time.js";
import { brainLogger } from "../log.js";

const log = brainLogger("ledger-retention");

export const LEDGER_RETENTION_DAYS = 400;
const DELETE_CHUNK = 500;
const DAYS_PER_RUN = 500;

type CloseRow = { tenant_id: number; day: string; first_seq: number; last_seq: number; hub_ack_at: string | null; hub_status: string | null };

/** Ngày đã được cả hai phía ack chưa (thuần theo dữ liệu đọc được) */
export async function dayAckedBothSides(c: CloseRow): Promise<{ ok: boolean; why: "hub" | "site" | null }> {
  const tenantId = Number(c.tenant_id);
  if (tenantId <= 0) return { ok: true, why: null };
  if (!c.hub_ack_at || c.hub_status !== "match") return { ok: false, why: "hub" };
  const accounts = await getDb().all<{ account_id: string; top: number; acked: number | null }>(
    "SELECT l.account_id AS account_id, MAX(l.account_seq) AS top, MAX(h.client_acked_seq) AS acked FROM token_ledger l LEFT JOIN token_ledger_account_heads h ON h.tenant_id = l.tenant_id AND h.account_id = l.account_id WHERE l.tenant_id = ? AND l.seq >= ? AND l.seq <= ? GROUP BY l.account_id",
    [tenantId, c.first_seq, c.last_seq],
  );
  for (const a of accounts) if (Number(a.acked ?? 0) < Number(a.top)) return { ok: false, why: "site" };
  return { ok: true, why: null };
}

export async function pruneLedger(tz: string, now: Date = new Date(), retentionDays = LEDGER_RETENTION_DAYS): Promise<{ purgedDays: number; deletedRows: number; held: number }> {
  const cutoffDay = dayKeyOf(new Date(now.getTime() - retentionDays * 86_400_000).toISOString(), tz);
  const db = getDb();
  const closes = await db.all<CloseRow>(
    "SELECT tenant_id, day, first_seq, last_seq, hub_ack_at, hub_status FROM token_ledger_closes WHERE day < ? AND purged_at IS NULL ORDER BY tenant_id ASC, day ASC LIMIT ?",
    [cutoffDay, DAYS_PER_RUN],
  );
  let purgedDays = 0;
  let deletedRows = 0;
  let held = 0;
  // Xoá LIỀN từ ngày cũ nhất của mỗi tenant: gặp ngày chưa đủ ack thì dừng tenant đó (một lỗ giữa sổ sẽ làm verifyChain báo seq_gap)
  const blocked = new Set<number>();
  for (const c of closes) {
    if (blocked.has(Number(c.tenant_id))) {
      held++;
      continue;
    }
    const ack = await dayAckedBothSides(c);
    if (!ack.ok) {
      held++;
      blocked.add(Number(c.tenant_id));
      continue;
    }
    for (let lo = Number(c.first_seq); lo <= Number(c.last_seq); lo += DELETE_CHUNK) {
      const hi = Math.min(Number(c.last_seq), lo + DELETE_CHUNK - 1);
      deletedRows += (await db.run("DELETE FROM token_ledger WHERE tenant_id = ? AND seq >= ? AND seq <= ?", [c.tenant_id, lo, hi])).changes;
    }
    await db.run("UPDATE token_ledger_closes SET purged_at = ? WHERE tenant_id = ? AND day = ?", [now.toISOString(), c.tenant_id, c.day]);
    purgedDays++;
  }
  if (purgedDays > 0 || held > 0) log.info({ purgedDays, deletedRows, held, cutoffDay }, "Giữ sổ cái 400 ngày: đã xoá ngày đủ hai phía ack");
  return { purgedDays, deletedRows, held };
}

/** Số ngày quá hạn còn giữ vì chưa đủ ack (cho trang Toàn vẹn) */
export async function heldPastRetention(tz: string, now: Date = new Date()): Promise<number> {
  const cutoffDay = dayKeyOf(new Date(now.getTime() - LEDGER_RETENTION_DAYS * 86_400_000).toISOString(), tz);
  const r = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM token_ledger_closes WHERE day < ? AND purged_at IS NULL", [cutoffDay]);
  return Number(r?.n ?? 0);
}
