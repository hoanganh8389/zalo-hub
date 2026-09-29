import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * Cache mô tả ảnh của vision sidecar (bảng image_descriptions). Mỗi ảnh trong
 * data/media chỉ được mô tả MỘT lần - các lượt sau (kể cả nạp lại từ history)
 * đọc cache, không gọi lại sidecar, không tốn quota. Key theo rel_path vì mỗi
 * file media đã có đường dẫn duy nhất: `media/<account>/<thread>/<msg>-<i>.<ext>`.
 */

/** Account suy từ `rel_path` (segment thứ 2) - để ghi tenant_id/account_id cho shard sau này */
function accountTuDuongDan(relPath: string): string {
  const parts = relPath.split("/");
  return parts[0] === "media" && parts[1] ? parts[1] : "";
}

export async function getImageDescription(relPath: string): Promise<string | null> {
  const row = await getDb().get<{ description: string }>(
    "SELECT description FROM image_descriptions WHERE rel_path = ?",
    [relPath],
  );
  return row?.description ?? null;
}

export async function saveImageDescription(relPath: string, description: string, model: string): Promise<void> {
  const db = getDb();
  const accountId = accountTuDuongDan(relPath);
  await db.run(
    upsertSql(
      {
        table: "image_descriptions",
        insert: ["rel_path", "tenant_id", "account_id", "description", "model", "created_at"],
        conflict: ["rel_path"],
        update: { description: "EXCLUDED.description", model: "EXCLUDED.model" },
      },
      db.dialect,
    ),
    [relPath, accountId ? tenantIdOf(accountId) : 0, accountId, description, model, nowIso()],
  );
}

/**
 * Xóa mô tả của đúng những ảnh này. Nhận danh sách đường dẫn vì bảng chỉ khóa
 * theo `rel_path` - caller lấy danh sách từ `xoaMediaCuaThread` rồi truyền vào.
 */
export async function xoaMoTaAnhTheoDuongDan(relPaths: string[]): Promise<number> {
  let n = 0;
  for (const p of relPaths) n += (await getDb().run("DELETE FROM image_descriptions WHERE rel_path = ?", [p])).changes;
  return n;
}

/** Dọn mô tả cũ hơn N ngày - cùng nhịp với dọn file media. Trả về số row đã xóa. */
export async function pruneExpiredImageDescriptions(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return (await getDb().run("DELETE FROM image_descriptions WHERE created_at < ?", [cutoff])).changes;
}
