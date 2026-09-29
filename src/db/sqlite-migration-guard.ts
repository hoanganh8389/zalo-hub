import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { countRows, tableExists } from "./copy-tables.js";
import type { DbExecutor } from "./port.js";
import { nowIso } from "./port.js";
import { upsertSql } from "./sql.js";

/**
 * Chốt chặn R-ZH-MYSQL (phiếu 18 §3A.3, WP-2B): một cell đã có dữ liệu trong SQLite
 * KHÔNG được khởi động trên `STORE_DRIVER=mysql` khi chưa di trú thành công. Nếu không,
 * đổi driver là đủ để cell "mất" toàn bộ account/tin nhắn/liên hệ mà không có lỗi nào -
 * chính kiểu mất dữ liệu thầm lặng mà luật cấm.
 *
 * Dấu di trú nằm ở MySQL (`runtime_settings`, khoá `_system.sqlite_migrated`), chỉ
 * `scripts/migrate-sqlite-to-mysql.ts` ghi và CHỈ khi: 0 lệch đếm mọi bảng + kiểm toàn vẹn
 * tenant của đích sạch. Không có công tắc bỏ qua: muốn bỏ dữ liệu SQLite thì phải chủ động
 * dời/đổi tên file (thông báo lỗi nói rõ) - một hành động có chủ ý, để lại dấu vết.
 */

export const SQLITE_MIGRATED_KEY = "_system.sqlite_migrated";
export const SQLITE_FILE_NAME = "zalo-agent.db";

/** Bảng quyết định "có dữ liệu thật" (phiếu 18 §3A.3) */
const PROBE_TABLES = ["accounts", "messages", "contacts"] as const;

export type SqliteDataProbe = {
  file: string;
  exists: boolean;
  counts: Record<(typeof PROBE_TABLES)[number], number>;
  hasData: boolean;
};

export type MigrationMark = {
  at: string;
  /** Tên file nguồn (không đường dẫn) */
  from: string;
  /** Số dòng nguồn tại lúc di trú - bằng chứng đối chiếu sau này */
  counts: Record<string, number>;
};

/** Đếm dữ liệu trong file SQLite (chỉ đọc). Ném lỗi nếu file tồn tại mà không đọc được (fail closed) */
export function probeSqliteFile(file: string): SqliteDataProbe {
  const counts = { accounts: 0, messages: 0, contacts: 0 };
  if (!fs.existsSync(file)) return { file, exists: false, counts, hasData: false };
  if (fs.statSync(file).size === 0) return { file, exists: true, counts, hasData: false };
  let raw: DatabaseSync | undefined;
  try {
    raw = new DatabaseSync(file, { readOnly: true });
    for (const t of PROBE_TABLES) {
      const has = raw.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
      counts[t] = has ? Number((raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n) : 0;
    }
  } catch (err) {
    throw new Error(
      `Không đọc được file SQLite ${file} để kiểm tra dữ liệu chưa di trú: ${err instanceof Error ? err.message : err}. ` +
        `Cell từ chối khởi động trên MySQL khi chưa chắc SQLite không còn dữ liệu (R-ZH-MYSQL).`,
    );
  } finally {
    raw?.close();
  }
  return { file, exists: true, counts, hasData: PROBE_TABLES.some((t) => counts[t] > 0) };
}

export async function readMigrationMark(dest: DbExecutor): Promise<MigrationMark | undefined> {
  if (!(await tableExists(dest, "runtime_settings"))) return undefined;
  const row = await dest.get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = ?", [SQLITE_MIGRATED_KEY]);
  if (!row) return undefined;
  try {
    const v = JSON.parse(row.value) as Partial<MigrationMark>;
    return { at: String(v.at ?? ""), from: String(v.from ?? ""), counts: (v.counts ?? {}) as Record<string, number> };
  } catch {
    return { at: "", from: "", counts: {} };
  }
}

export async function writeMigrationMark(dest: DbExecutor, mark: MigrationMark): Promise<void> {
  await dest.run(
    upsertSql(
      {
        table: "runtime_settings",
        insert: ["`key`", "value", "updated_at"],
        conflict: ["`key`"],
        update: { value: "EXCLUDED.value", updated_at: "EXCLUDED.updated_at" },
      },
      dest.dialect,
    ),
    // chỉ giữ tên file: dấu nằm trong DB và đi vào báo cáo bằng chứng, không được lộ cấu trúc thư mục máy
    [SQLITE_MIGRATED_KEY, JSON.stringify({ ...mark, from: path.basename(mark.from) }), nowIso()],
  );
}

/** Dấu cho đợt di trú vừa xong: số dòng từng bảng ở nguồn */
export async function buildMigrationMark(src: DbExecutor, from: string): Promise<MigrationMark> {
  const counts: Record<string, number> = {};
  for (const t of PROBE_TABLES) counts[t] = (await tableExists(src, t)) ? await countRows(src, t) : 0;
  return { at: nowIso(), from: path.basename(from), counts };
}

export function unmigratedSqliteMessage(probe: SqliteDataProbe, dataDir: string): string {
  const c = probe.counts;
  return [
    `STORE_DRIVER=mysql nhưng ${probe.file} còn dữ liệu chưa di trú (accounts=${c.accounts}, messages=${c.messages}, contacts=${c.contacts}) - cell từ chối khởi động (R-ZH-MYSQL).`,
    `Di trú trước, khi cell còn chạy STORE_DRIVER=sqlite (exec vào container đang chạy - không tạo container mới; script chỉ đọc SQLite và ghi MySQL theo MYSQL_* trong .env):`,
    `  docker compose exec zalo-hub node dist/scripts/migrate-sqlite-to-mysql.js --from ${probe.file} --dry-run`,
    `  docker compose exec zalo-hub node dist/scripts/migrate-sqlite-to-mysql.js --from ${probe.file} --truncate`,
    `Lệnh chỉ đóng dấu khi 0 lệch đếm và toàn vẹn tenant của đích sạch; sau đó mới đặt STORE_DRIVER=mysql.`,
    `Nếu CHỦ Ý bỏ dữ liệu SQLite này: đổi tên/dời ${SQLITE_FILE_NAME} khỏi ${dataDir} (hành động có chủ ý), rồi khởi động lại.`,
  ].join("\n");
}

/**
 * Gọi ngay sau migration MySQL, trước khi nạp cache. Ném lỗi (cell không khởi động) khi
 * SQLite còn dữ liệu mà MySQL chưa có dấu di trú. Không làm gì nếu không có file/không có dữ liệu.
 */
export async function assertSqliteMigrated(dest: DbExecutor, dataDir: string): Promise<void> {
  const probe = probeSqliteFile(path.join(dataDir, SQLITE_FILE_NAME));
  if (!probe.hasData) return;
  if (await readMigrationMark(dest)) return;
  throw new Error(unmigratedSqliteMessage(probe, dataDir));
}
