import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";

/**
 * Bảng `tenants` (10 §2): tenant = exact `key_id` của Hub (R-LLM-KEY-ONLY).
 * Dòng được tạo/cập nhật khi Hub gọi bất kỳ route `/wp/*` nào với header tenant
 * hợp lệ (Hub đã xác thực bằng cell secret nên header là đáng tin). Không có
 * đường tự đăng ký từ client - cell không có cổng cho client (01 §1).
 */

export type TenantStatus = "active" | "suspended" | "deleted";

export type TenantRow = {
  keyId: number;
  clientInstanceId: string;
  callbackUrl: string;
  status: TenantStatus;
  /** version của config_bundle đã áp dụng gần nhất (01 §5.5) */
  configVersion: number;
  configAppliedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type Row = {
  key_id: number;
  client_instance_id: string;
  callback_url: string;
  status: string;
  config_version: number;
  config_applied_at: string | null;
  created_at: string;
  updated_at: string;
};

const toRow = (r: Row): TenantRow => ({
  keyId: Number(r.key_id),
  clientInstanceId: r.client_instance_id,
  callbackUrl: r.callback_url,
  status: (["active", "suspended", "deleted"].includes(r.status) ? r.status : "active") as TenantStatus,
  configVersion: Number(r.config_version),
  configAppliedAt: r.config_applied_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function getTenant(keyId: number): Promise<TenantRow | null> {
  const row = await getDb().get<Row>("SELECT * FROM tenants WHERE key_id = ?", [keyId]);
  return row ? toRow(row) : null;
}

export async function listTenants(): Promise<TenantRow[]> {
  return (await getDb().all<Row>("SELECT * FROM tenants ORDER BY key_id")).map(toRow);
}

/**
 * Ghi nhận tenant từ header của một request đã qua `requireService`. Tenant đã
 * bị `deleted` thì KHÔNG hồi sinh (trả null để middleware trả 404) - xoá tenant
 * là quyết định có audit (1c-5), một request lạc không được làm sống lại.
 */
export async function touchTenant(keyId: number, clientInstanceId: string): Promise<TenantRow | null> {
  const db = getDb();
  const now = nowIso();
  await db.run(
    upsertSql(
      {
        table: "tenants",
        insert: ["key_id", "client_instance_id", "status", "created_at", "updated_at"],
        conflict: ["key_id"],
        update: {
          client_instance_id:
            "CASE WHEN EXCLUDED.client_instance_id != '' THEN EXCLUDED.client_instance_id ELSE client_instance_id END",
          updated_at: "EXCLUDED.updated_at",
        },
        updateWhere: "status != 'deleted'",
      },
      db.dialect,
    ),
    [keyId, clientInstanceId, "active", now, now],
  );
  const t = await getTenant(keyId);
  return t && t.status !== "deleted" ? t : null;
}

export async function setTenantCallbackUrl(keyId: number, callbackUrl: string): Promise<void> {
  await getDb().run("UPDATE tenants SET callback_url = ?, updated_at = ? WHERE key_id = ?", [
    callbackUrl,
    nowIso(),
    keyId,
  ]);
}

export async function setTenantStatus(keyId: number, status: TenantStatus): Promise<void> {
  await getDb().run("UPDATE tenants SET status = ?, updated_at = ? WHERE key_id = ?", [status, nowIso(), keyId]);
}

/**
 * Ghi version bundle đã áp dụng. Chỉ tăng, không lùi (T-7: cell bỏ bundle cũ).
 * Trả false nếu `version` không lớn hơn version đang lưu.
 */
export async function advanceConfigVersion(keyId: number, version: number): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE tenants SET config_version = ?, config_applied_at = ?, updated_at = ? WHERE key_id = ? AND config_version < ?",
    [version, nowIso(), nowIso(), keyId, version],
  );
  return r.changes > 0;
}
