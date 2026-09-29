import path from "node:path";
import { countRows, tableExists } from "./copy-tables.js";
import { DATA_TABLES } from "./migrations/index.js";
import { auditTenantIntegrity, type TenantIntegrityIssue } from "./migrations/tenant-integrity.js";
import type { DbExecutor } from "./port.js";
import { nowIso } from "./port.js";
import {
  probeSqliteFile,
  readMigrationMark,
  SQLITE_FILE_NAME,
  type MigrationMark,
  type SqliteDataProbe,
} from "./sqlite-migration-guard.js";

/**
 * Kiểm toán độc lập một CSDL của cell (phiếu 18 WP-2B, R-ZH-MYSQL (b)/(c)): chạy được trên
 * bất kỳ driver, không sửa gì. Trả số dòng từng bảng, các migration đã chạy, vi phạm cô lập
 * tenant, dấu di trú SQLite→MySQL, và - khi biết `dataDir` - file SQLite cũ còn dữ liệu
 * chưa di trú hoặc nhận thêm ghi SAU khi đã di trú (hai cách mất dữ liệu thầm lặng).
 *
 * Báo cáo KHÔNG chứa nội dung dữ liệu, mật khẩu hay khoá - chỉ số đếm và tên bảng - nên lưu
 * được vào `evidence/R-ZH-MYSQL-<ngày>/` (rule bằng chứng của doc 40).
 */

export type CellAuditReport = {
  ok: boolean;
  checkedAt: string;
  driver: DbExecutor["dialect"];
  migrations: string[];
  tables: { table: string; rows: number | null }[];
  tenantIssues: TenantIntegrityIssue[];
  migrationMark?: MigrationMark;
  sqlite?: SqliteDataProbe;
  /** Mỗi phần tử là một lý do khiến `ok=false` */
  problems: string[];
};

/**
 * `dataDir`: nơi có `zalo-agent.db` cũ để đối chiếu. `expectMigrated` (mặc định: driver là mysql) = đây là cell
 * sản xuất phải chạy MySQL nên SQLite cũ chưa di trú / còn bị ghi là vấn đề, không phải chuyện bình thường.
 */
export async function auditCell(db: DbExecutor, opts: { dataDir?: string; expectMigrated?: boolean } = {}): Promise<CellAuditReport> {
  const problems: string[] = [];

  const migrations = (await tableExists(db, "schema_migrations"))
    ? (await db.all<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name")).map((r) => r.name)
    : [];
  if (migrations.length === 0) problems.push("Chưa có schema_migrations - CSDL chưa được khởi tạo bởi cell.");

  const tables: CellAuditReport["tables"] = [];
  for (const t of DATA_TABLES) tables.push({ table: t, rows: (await tableExists(db, t)) ? await countRows(db, t) : null });
  const thieu = tables.filter((t) => t.rows === null).map((t) => t.table);
  if (thieu.length > 0 && migrations.length > 0) problems.push(`Thiếu bảng: ${thieu.join(", ")}.`);

  let tenantIssues: TenantIntegrityIssue[] = [];
  if (thieu.length === 0) {
    tenantIssues = await auditTenantIntegrity(db);
    for (const v of tenantIssues) {
      problems.push(`Cô lập tenant: ${v.table} có ${v.mismatched} dòng lệch tenant/trùng, ${v.orphans} dòng mồ côi.`);
    }
  }

  const migrationMark = await readMigrationMark(db);

  let sqlite: SqliteDataProbe | undefined;
  if (opts.dataDir) {
    sqlite = probeSqliteFile(path.join(opts.dataDir, SQLITE_FILE_NAME));
    if ((opts.expectMigrated ?? db.dialect === "mysql") && sqlite.hasData) {
      if (!migrationMark) {
        problems.push(`SQLite ${sqlite.file} còn dữ liệu (accounts=${sqlite.counts.accounts}, messages=${sqlite.counts.messages}, contacts=${sqlite.counts.contacts}) mà MySQL chưa có dấu di trú.`);
      } else {
        // Sau di trú SQLite phải đứng yên (chỉ đọc 14 ngày). Nhiều dòng hơn dấu ⇒ có ai còn ghi vào SQLite.
        for (const [t, n] of Object.entries(migrationMark.counts)) {
          const now = (sqlite.counts as Record<string, number>)[t];
          if (typeof now === "number" && now > n) problems.push(`SQLite.${t} có ${now} dòng, nhiều hơn ${n} lúc di trú - còn tiến trình ghi vào SQLite sau khi đã chuyển MySQL.`);
        }
      }
    }
  }

  return { ok: problems.length === 0, checkedAt: nowIso(), driver: db.dialect, migrations, tables, tenantIssues, migrationMark, sqlite, problems };
}

export function formatCellAudit(r: CellAuditReport): string {
  const lines = [
    `Kiểm toán CSDL cell · driver=${r.driver} · ${r.checkedAt}`,
    `Migration (${r.migrations.length}): ${r.migrations.join(", ") || "—"}`,
    "",
    "| Bảng | Dòng |",
    "|---|---:|",
    ...r.tables.map((t) => `| ${t.table} | ${t.rows ?? "THIẾU"} |`),
    "",
    r.migrationMark ? `Dấu di trú SQLite→MySQL: ${r.migrationMark.at} từ ${r.migrationMark.from} (${JSON.stringify(r.migrationMark.counts)})` : "Dấu di trú SQLite→MySQL: không có",
  ];
  if (r.sqlite) lines.push(`SQLite cũ: ${r.sqlite.exists ? `có (accounts=${r.sqlite.counts.accounts}, messages=${r.sqlite.counts.messages}, contacts=${r.sqlite.counts.contacts})` : "không có file"}`);
  lines.push("", r.ok ? "KẾT QUẢ: SẠCH" : "KẾT QUẢ: CÓ VẤN ĐỀ", ...r.problems.map((p) => `  - ${p}`));
  return lines.join("\n");
}
