import { getDb } from "../db/index.js";

/**
 * Lưu phiên đăng nhập dashboard trong DB. Chỉ lưu HASH của secret, nên đọc
 * được file DB cũng không dựng lại được cookie hợp lệ.
 */

export type SessionRecord = {
  id: string;
  secretHash: string;
  passwordFingerprint: string;
  expiresAt: number;
};

type SessionRow = {
  id: string;
  secret_hash: string;
  password_fingerprint: string;
  expires_at: number;
};

export async function insertSession(record: SessionRecord & { createdAt: number }): Promise<void> {
  await getDb().run(
    "INSERT INTO dashboard_sessions (id, secret_hash, password_fingerprint, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    [record.id, record.secretHash, record.passwordFingerprint, record.createdAt, record.expiresAt],
  );
}

export async function findSession(id: string): Promise<SessionRecord | null> {
  const row = await getDb().get<SessionRow>(
    "SELECT id, secret_hash, password_fingerprint, expires_at FROM dashboard_sessions WHERE id = ?",
    [id],
  );
  if (!row) return null;
  return {
    id: row.id,
    secretHash: row.secret_hash,
    passwordFingerprint: row.password_fingerprint,
    expiresAt: Number(row.expires_at),
  };
}

export async function deleteSession(id: string): Promise<void> {
  await getDb().run("DELETE FROM dashboard_sessions WHERE id = ?", [id]);
}

/** Dọn phiên hết hạn + phiên ký bằng password cũ (đổi password = kick sạch) */
export async function pruneSessions(nowMs: number, currentFingerprint: string): Promise<void> {
  await getDb().run("DELETE FROM dashboard_sessions WHERE expires_at <= ?", [nowMs]);
  await getDb().run("DELETE FROM dashboard_sessions WHERE password_fingerprint <> ?", [currentFingerprint]);
}

/** Số phiên đang lưu - dùng cho test */
export async function countSessions(): Promise<number> {
  return Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM dashboard_sessions"))?.n ?? 0);
}
