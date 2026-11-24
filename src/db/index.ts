import path from "node:path";
import { dataDir, env } from "../config/env.js";
import { runMysqlMigrations, runSqliteMigrations } from "./migrations/index.js";
import { openMysqlPort } from "./mysql-driver.js";
import type { DbPort } from "./port.js";
import { openSqlitePort, type SqlitePort } from "./sqlite-driver.js";
import { assertSqliteMigrated } from "./sqlite-migration-guard.js";

/**
 * Điểm vào duy nhất của tầng dữ liệu. Chọn driver bằng `STORE_DRIVER`.
 *
 * - `getDb()`: đồng bộ. SQLite tự mở + chạy migration ngay lần gọi đầu (đủ
 *   cho test và CLI không cần `await`). MySQL PHẢI `await initDatabase()` trước
 *   (khởi động ở `index.ts`), nếu không ném lỗi nói rõ - không rơi âm thầm về
 *   SQLite, vì đó là kiểu chạy sai DB mà không ai biết.
 * - Sau khi mở, `bootstrapCaches()` nạp các bảng nhỏ vào bộ nhớ
 *   (runtime_settings, account→tenant) để những đường đọc ĐỒNG BỘ nóng nhất
 *   (`getTuning`, `tenantIdOf`) không phải chờ I/O - xem `settings-cache.ts`.
 */

let port: DbPort | undefined;
let bootstrapped: Promise<void> | undefined;

function sqliteFile(): string {
  return path.join(dataDir, "zalo-agent.db");
}

function moSqlite(): SqlitePort {
  return openSqlitePort({ file: sqliteFile(), onOpen: (raw) => runSqliteMigrations(raw) });
}

export function getDb(): DbPort {
  if (port) return port;
  if (env.STORE_DRIVER !== "sqlite") {
    throw new Error(
      `STORE_DRIVER=${env.STORE_DRIVER}: phải gọi initDatabase() trước khi dùng store (khởi động chưa xong?)`,
    );
  }
  port = moSqlite();
  return port;
}

/** Chuẩn bị DB cho tiến trình chính: mở kết nối, migration, nạp cache */
export async function initDatabase(): Promise<DbPort> {
  if (port && bootstrapped) {
    await bootstrapped;
    return port;
  }
  if (!port) {
    if (env.STORE_DRIVER === "mysql") {
      const p = openMysqlPort({
        host: env.MYSQL_HOST,
        port: env.MYSQL_PORT,
        socketPath: env.MYSQL_SOCKET,
        user: env.MYSQL_USER,
        password: env.MYSQL_PASSWORD,
        database: env.MYSQL_DATABASE,
        poolSize: env.MYSQL_POOL_SIZE,
        ssl: env.MYSQL_SSL,
        sslCa: env.MYSQL_SSL_CA,
      });
      await runMysqlMigrations(p);
      // R-ZH-MYSQL: SQLite còn dữ liệu chưa di trú thì KHÔNG chạy tiếp trên MySQL rỗng (mất dữ liệu thầm lặng)
      try {
        await assertSqliteMigrated(p, dataDir);
      } catch (err) {
        await p.close();
        throw err;
      }
      port = p;
    } else {
      port = moSqlite();
    }
  }
  bootstrapped = bootstrapCaches(port);
  await bootstrapped;
  return port;
}

/**
 * Nạp cache bộ nhớ từ DB. Import động để tránh vòng import (settings-cache →
 * db/index → settings-cache). Gọi lại được (idempotent).
 */
async function bootstrapCaches(p: DbPort): Promise<void> {
  const settings = await import("../config/settings-cache.js");
  await settings.loadSettingsCache(p);
  const tenants = await import("../tenant/tenant-registry.js");
  await tenants.loadTenantRegistry(p);
}

/** Cache đã nạp chưa - SQLite ở test có thể dùng store trước khi ai gọi initDatabase */
export async function ensureBootstrapped(): Promise<void> {
  if (!bootstrapped) bootstrapped = bootstrapCaches(getDb());
  await bootstrapped;
}

export async function closeDatabase(): Promise<void> {
  const p = port;
  port = undefined;
  bootstrapped = undefined;
  if (p) await p.close();
  const settings = await import("../config/settings-cache.js");
  settings.resetSettingsCache();
  const tenants = await import("../tenant/tenant-registry.js");
  tenants.resetTenantRegistry();
}

/**
 * [2026-10-13 03:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B14 — CSDL đã mở chưa (không mở thêm). Đường ghi NỀN (hàng sổ tool MCP bắn từ
 * recordMcpCall) dùng để không tự mở SQLite ở nơi chưa ai mở - tiến trình chính luôn mở lúc boot.
 */
export function isDbOpen(): boolean {
  return port !== undefined && port !== null;
}

/** Driver đang chạy - cho /wp/health, diagnostics, bench */
export function storeDriver(): "sqlite" | "mysql" {
  return env.STORE_DRIVER;
}

/**
 * Chỉ dành cho test/script trên SQLite cần truy cập raw (đếm bảng, sửa tay).
 * Ném lỗi ở MySQL để không ai vô tình viết code chỉ chạy được một driver.
 */
export function rawSqlite(): SqlitePort["raw"] {
  const p = getDb() as Partial<SqlitePort>;
  if (!p.raw) throw new Error("rawSqlite() chỉ có ở STORE_DRIVER=sqlite");
  return p.raw;
}

export type { DbExecutor, DbPort, RunResult, SqlParam } from "./port.js";
export { nowIso } from "./port.js";
