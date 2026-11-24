import { getDb, nowIso, type DbPort } from "../db/index.js";
import { upsertSql } from "../db/sql.js";

/**
 * Bản sao bộ nhớ của bảng `runtime_settings` (62 khoá tuning + LLM/vision/
 * search/dashboard password) và `account_settings` (tuning theo account, 1c-2).
 *
 * VÌ SAO CACHE thay vì async hoá `getTuning()`: hàm đó được gọi ở hàng trăm
 * chỗ ĐỒNG BỘ (giãn nhịp gửi, tham số mặc định, bộ cắt tin…). Async hoá là
 * lan ra toàn bộ repo chỉ để đọc một bảng vài chục dòng. Cache đọc-ghi-xuyên:
 * mọi ghi đi qua `writeSetting()` (DB trước, cache sau) nên trong MỘT tiến
 * trình cache luôn khớp DB; nhiều cell không dùng chung `runtime_settings`
 * (mỗi cell một CSDL logic - MySQL vẫn một CSDL `zalohub` nhưng khoá tuning
 * là của cell, D-L29 chưa chia theo cell: dùng `refreshSettingsCache()` theo
 * chu kỳ khi có ≥ 2 cell trên cùng CSDL).
 *
 * Trước khi cache nạp, `readSetting()` trả `undefined` = "chưa đặt" - mọi
 * caller đã có đường rơi về env nên hành vi đúng. SQLite: `getDb()` mở đồng
 * bộ và `loadSettingsCacheSync()` nạp ngay - test không cần `await`.
 */

const cache = new Map<string, string>();
const accountCache = new Map<string, Map<string, string>>();
let loaded = false;

/** [2026-10-12 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 — lets hot paths read tuning only when it costs no DB open */
export function isSettingsCacheLoaded(): boolean {
  return loaded;
}

export function readSetting(key: string): string | undefined {
  if (!loaded) loadSettingsCacheSync();
  return cache.get(key);
}

export function readAccountSetting(accountId: string, key: string): string | undefined {
  if (!loaded) loadSettingsCacheSync();
  return accountCache.get(accountId)?.get(key);
}

/** Toàn bộ khoá theo account (cho /wp/brain/tuning-registry, export tenant) */
export function listAccountSettings(accountId: string): Record<string, string> {
  if (!loaded) loadSettingsCacheSync();
  return Object.fromEntries(accountCache.get(accountId) ?? []);
}

export async function writeSetting(key: string, value: string): Promise<void> {
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "runtime_settings",
        insert: ["`key`", "value", "updated_at"],
        conflict: ["`key`"],
        update: { value: "EXCLUDED.value", updated_at: "EXCLUDED.updated_at" },
      },
      db.dialect,
    ),
    [key, value, nowIso()],
  );
  cache.set(key, value);
}

export async function deleteSetting(key: string): Promise<void> {
  await getDb().run("DELETE FROM runtime_settings WHERE `key` = ?", [key]);
  cache.delete(key);
}

export async function writeAccountSetting(
  accountId: string,
  tenantId: number,
  key: string,
  value: string,
): Promise<void> {
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "account_settings",
        insert: ["tenant_id", "account_id", "`key`", "value", "updated_at"],
        conflict: ["account_id", "`key`"],
        update: { value: "EXCLUDED.value", updated_at: "EXCLUDED.updated_at", tenant_id: "EXCLUDED.tenant_id" },
      },
      db.dialect,
    ),
    [tenantId, accountId, key, value, nowIso()],
  );
  let m = accountCache.get(accountId);
  if (!m) {
    m = new Map();
    accountCache.set(accountId, m);
  }
  m.set(key, value);
}

export async function deleteAccountSetting(accountId: string, key: string): Promise<void> {
  await getDb().run("DELETE FROM account_settings WHERE account_id = ? AND `key` = ?", [accountId, key]);
  accountCache.get(accountId)?.delete(key);
}

export async function deleteAllAccountSettings(accountId: string): Promise<void> {
  await getDb().run("DELETE FROM account_settings WHERE account_id = ?", [accountId]);
  accountCache.delete(accountId);
}

type Row = { key: string; value: string };
type AccountRow = { account_id: string; key: string; value: string };

function napVao(rows: Row[], accountRows: AccountRow[]): void {
  cache.clear();
  accountCache.clear();
  for (const r of rows) cache.set(r.key, r.value);
  for (const r of accountRows) {
    let m = accountCache.get(r.account_id);
    if (!m) {
      m = new Map();
      accountCache.set(r.account_id, m);
    }
    m.set(r.key, r.value);
  }
  loaded = true;
}

export async function loadSettingsCache(db: DbPort = getDb()): Promise<void> {
  const rows = await db.all<Row>("SELECT `key`, value FROM runtime_settings");
  const accountRows = await db.all<AccountRow>("SELECT account_id, `key`, value FROM account_settings");
  napVao(rows, accountRows);
}

/** Bản đồng bộ - CHỈ SQLite (raw connection). MySQL đi qua `initDatabase()`. */
export function loadSettingsCacheSync(): void {
  const db = getDb() as { raw?: import("node:sqlite").DatabaseSync };
  if (!db.raw) {
    // MySQL mà chưa nạp: coi như chưa đặt gì (rơi về env) thay vì chặn -
    // initDatabase() sẽ nạp thật ngay sau đó.
    loaded = true;
    return;
  }
  const rows = db.raw.prepare("SELECT `key`, value FROM runtime_settings").all() as unknown as Row[];
  const accountRows = db.raw
    .prepare("SELECT account_id, `key`, value FROM account_settings")
    .all() as unknown as AccountRow[];
  napVao(rows, accountRows);
}

/** Nạp lại từ DB - dùng khi ≥ 2 tiến trình ghi cùng bảng, hoặc sau di trú */
export const refreshSettingsCache = loadSettingsCache;

export function resetSettingsCache(): void {
  cache.clear();
  accountCache.clear();
  loaded = false;
}
