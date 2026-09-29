import { getDb, type DbPort } from "../db/index.js";

/**
 * Bản đồ `account_id → tenant_id` trong bộ nhớ (T-1′, D-L24).
 *
 * Tenant là THUỘC TÍNH của account (01 §2): mọi store ghi `tenant_id` kèm
 * `account_id` cần tra cứu này ở đường ghi nóng nhất (mỗi tin đến ghi 3-4
 * dòng). Tra DB mỗi lần là thêm 3-4 round-trip MySQL cho mỗi tin; giữ trong
 * bộ nhớ thì tra là O(1). `account-store` là NƠI DUY NHẤT ghi bảng `accounts`
 * nên cache khớp DB trong một tiến trình (write-through ở create/update/delete).
 *
 * `0` = cell-local (bản cài đơn chủ, không qua Hub). Store MỚI của Track A
 * fail-closed: `requireTenantOf()` ném khi account không thuộc tenant nào.
 */

const map = new Map<string, number>();
let loaded = false;

export function tenantIdOf(accountId: string): number {
  if (!loaded) loadTenantRegistrySync();
  return map.get(accountId) ?? 0;
}

/** Fail-closed cho store mới (outbox, idempotency): account không có tenant ⇒ lỗi */
export function requireTenantOf(accountId: string): number {
  const t = tenantIdOf(accountId);
  if (t <= 0) throw new Error(`account "${accountId}" không thuộc tenant nào (fail-closed)`);
  return t;
}

export function accountBelongsToTenant(accountId: string, tenantId: number): boolean {
  if (!loaded) loadTenantRegistrySync();
  return map.has(accountId) && map.get(accountId) === tenantId;
}

export function listAccountIdsOfTenant(tenantId: number): string[] {
  if (!loaded) loadTenantRegistrySync();
  return [...map.entries()].filter(([, t]) => t === tenantId).map(([id]) => id);
}

export function setTenantOf(accountId: string, tenantId: number): void {
  if (!loaded) loadTenantRegistrySync();
  map.set(accountId, tenantId);
}

export function forgetAccount(accountId: string): void {
  map.delete(accountId);
}

type Row = { id: string; tenant_id: number };

export async function loadTenantRegistry(db: DbPort = getDb()): Promise<void> {
  const rows = await db.all<Row>("SELECT id, tenant_id FROM accounts");
  map.clear();
  for (const r of rows) map.set(r.id, Number(r.tenant_id));
  loaded = true;
}

export function loadTenantRegistrySync(): void {
  const db = getDb() as { raw?: import("node:sqlite").DatabaseSync };
  if (!db.raw) {
    loaded = true;
    return;
  }
  const rows = db.raw.prepare("SELECT id, tenant_id FROM accounts").all() as unknown as Row[];
  map.clear();
  for (const r of rows) map.set(r.id, Number(r.tenant_id));
  loaded = true;
}

export function resetTenantRegistry(): void {
  map.clear();
  loaded = false;
}
