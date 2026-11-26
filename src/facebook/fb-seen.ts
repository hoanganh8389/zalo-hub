// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — sổ "đã thấy tin" của Facebook (chống phát lại khi bridge nối lại), tách khỏi fb-inbound.ts để máy kết nối gọn dùng
// mà không kéo hub-sink. fb-inbound.ts import lại từ đây (hành vi cũ giữ nguyên).
import { getDb, nowIso } from "../db/index.js";

const GIU_NGAY = 7;
let lanDonCuoi = 0;

/** true = lần đầu thấy tin này. Bridge nối lại phát lại tin cũ ⇒ false (S5). */
export async function claimFbInbound(tenantId: number, accountId: string, messageId: string): Promise<boolean> {
  const db = getDb();
  const sql = db.dialect === "sqlite"
    ? "INSERT OR IGNORE INTO fb_inbound_seen (tenant_id, account_id, external_message_id, seen_at) VALUES (?, ?, ?, ?)"
    : "INSERT IGNORE INTO fb_inbound_seen (tenant_id, account_id, external_message_id, seen_at) VALUES (?, ?, ?, ?)";
  const r = await db.run(sql, [tenantId, accountId, messageId.slice(0, 191), nowIso()]);
  return r.changes > 0;
}

export async function donCu(): Promise<void> {
  if (Date.now() - lanDonCuoi < 3_600_000) return;
  lanDonCuoi = Date.now();
  const truoc = new Date(Date.now() - GIU_NGAY * 86_400_000).toISOString();
  await getDb().run("DELETE FROM fb_inbound_seen WHERE seen_at < ?", [truoc]).catch(() => undefined);
}
