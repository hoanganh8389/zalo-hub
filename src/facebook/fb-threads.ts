// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z6 — thread 1-1 của nick Facebook là E2EE hay thường (ghi từ tin vào).
// Tin ra chọn đường gửi theo bảng này; body của Hub / site không quyết định (không tin body).
import { getDb, nowIso } from "../db/index.js";

export interface FbThread { e2ee: boolean; chatJid: string }

export async function rememberFbThread(tenantId: number, accountId: string, threadId: string, e2ee: boolean, chatJid: string): Promise<void> {
  const db = getDb();
  const at = nowIso();
  const sql = db.dialect === "sqlite"
    ? "INSERT INTO fb_threads (tenant_id, account_id, thread_id, e2ee, chat_jid, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, account_id, thread_id) DO UPDATE SET e2ee = excluded.e2ee, chat_jid = excluded.chat_jid, updated_at = excluded.updated_at"
    : "INSERT INTO fb_threads (tenant_id, account_id, thread_id, e2ee, chat_jid, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE e2ee = VALUES(e2ee), chat_jid = VALUES(chat_jid), updated_at = VALUES(updated_at)";
  await db.run(sql, [tenantId, accountId, threadId.slice(0, 64), e2ee ? 1 : 0, chatJid.slice(0, 191), at]);
}

export async function getFbThread(tenantId: number, accountId: string, threadId: string): Promise<FbThread | null> {
  const r = await getDb().get<{ e2ee: number; chat_jid: string }>(
    "SELECT e2ee, chat_jid FROM fb_threads WHERE tenant_id = ? AND account_id = ? AND thread_id = ?",
    [tenantId, accountId, threadId],
  );
  return r ? { e2ee: Number(r.e2ee) === 1, chatJid: String(r.chat_jid ?? "") } : null;
}
