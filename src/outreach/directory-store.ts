// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 10:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B9 — danh bạ Zalo đồng bộ (D120-14/19: chỉ uid, tên, loại, số thành viên).
import { getDb } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type DirectoryKind = "friend" | "group";
/**
 * `phone` (vòng 4, doc 66): số điện thoại Zalo trả về cho bạn bè - LƯU ẨN để tìm người nhận. Nằm ở `DirectoryEntry` (đầu VÀO của
 * `replaceDirectory`) nhưng KHÔNG nằm ở `DirectoryRow` (đầu RA): không hàm đọc danh bạ nào trả số ra, nên route / giao diện / tool không
 * thể làm lộ nó vì quên che. Chỗ DUY NHẤT dùng số là `findDirectoryByPhone`, và nó chỉ trả uid + tên.
 */
export type DirectoryEntry = { kind: DirectoryKind; uid: string; displayName: string; memberCount: number; phone?: string };
export type DirectoryRow = Omit<DirectoryEntry, "phone"> & { syncedAt: string };

/** "0973 878 338" / "+84973878338" / "84973878338" → "84973878338"; không phải số điện thoại (< 9 chữ số) ⇒ "" */
export function normalizePhone(raw: string | undefined | null): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length < 9) return "";
  if (d.startsWith("84")) return d.slice(0, 15);
  return d.startsWith("0") ? `84${d.slice(1)}`.slice(0, 15) : d.slice(0, 15);
}

type Row = { kind: string; uid: string; display_name: string; member_count: number; synced_at: string };
const toRow = (r: Row): DirectoryRow => ({
  kind: r.kind === "group" ? "group" : "friend",
  uid: r.uid,
  displayName: r.display_name,
  memberCount: Number(r.member_count),
  syncedAt: r.synced_at,
});

/**
 * Thay TOÀN BỘ danh bạ một loại của số bằng bản mới (bạn bè đã huỷ kết bạn / nhóm đã rời phải biến mất, không cộng dồn).
 * Danh sách rỗng KHÔNG xoá gì: Zalo trả rỗng thường là lỗi phiên, không phải "hết bạn bè" - giữ bản cũ còn hơn mất sạch.
 */
export async function replaceDirectory(accountId: string, kind: DirectoryKind, entries: DirectoryEntry[], now: Date): Promise<number> {
  if (entries.length === 0) return 0;
  const db = getDb();
  const tenantId = tenantIdOf(accountId);
  const at = now.toISOString();
  await db.run("DELETE FROM zalo_directory WHERE account_id = ? AND kind = ?", [accountId, kind]);
  const seen = new Set<string>();
  let n = 0;
  for (const e of entries) {
    if (!e.uid || seen.has(e.uid)) continue;
    seen.add(e.uid);
    await db.run(
      "INSERT INTO zalo_directory (account_id, kind, uid, tenant_id, display_name, member_count, synced_at, phone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [accountId, kind, e.uid, tenantId, e.displayName.slice(0, 255), Math.max(0, Math.floor(e.memberCount || 0)), at, kind === "friend" ? normalizePhone(e.phone) : ""],
    );
    n++;
  }
  return n;
}

export async function listDirectory(accountId: string): Promise<DirectoryRow[]> {
  const rows = await getDb().all<Row>(
    "SELECT kind, uid, display_name, member_count, synced_at FROM zalo_directory WHERE account_id = ? ORDER BY kind, display_name",
    [accountId],
  );
  return rows.map(toRow);
}

/** Mốc đồng bộ gần nhất (ISO) - rỗng = chưa từng */
export async function directorySyncedAt(accountId: string): Promise<string> {
  const r = await getDb().get<{ at: string | null }>("SELECT MAX(synced_at) AS at FROM zalo_directory WHERE account_id = ?", [accountId]);
  return r?.at ?? "";
}

/** Tắt giữ danh bạ (D120-14) ⇒ xoá */
export async function clearDirectory(accountId: string): Promise<number> {
  const r = await getDb().run("DELETE FROM zalo_directory WHERE account_id = ?", [accountId]);
  return r.changes;
}

/**
 * Tìm bạn bè theo số điện thoại (so 9 chữ số CUỐI: "0973878338", "+84 973 878 338", "973878338" đều trùng). Trả uid + tên - KHÔNG trả số.
 * Đây là chỗ DUY NHẤT đọc cột `phone`.
 */
export async function findDirectoryByPhone(accountId: string, phoneDigits: string, limit = 5): Promise<{ uid: string; displayName: string }[]> {
  const last9 = String(phoneDigits ?? "").replace(/\D/g, "").slice(-9);
  if (last9.length < 9) return [];
  const rows = await getDb().all<{ uid: string; display_name: string }>(
    "SELECT uid, display_name FROM zalo_directory WHERE account_id = ? AND kind = 'friend' AND phone <> '' AND phone LIKE ? LIMIT ?",
    [accountId, `%${last9}`, Math.max(1, Math.min(10, limit))],
  );
  return rows.map((r) => ({ uid: r.uid, displayName: r.display_name }));
}
