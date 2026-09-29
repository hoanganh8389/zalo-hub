// Di trú dữ liệu SQLite → MySQL (PHASE-0.80 · Track D · 2a-6).
//
// Chép MỌI bảng trong DATA_TABLES (+ schema_migrations) theo lô 500 dòng trong
// giao dịch, giữ nguyên id, rồi đếm hai phía từng bảng. LỆCH ĐẾM ⇒ exit 1.
//
// Dùng:
//   pnpm migrate:mysql --from /data/zalo-agent.db --to mysql://user:pass@127.0.0.1:3306/zalohub [--dry-run] [--truncate]
//   # hoặc bỏ --to và đặt MYSQL_HOST/MYSQL_PORT/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE (MYSQL_SOCKET)
//
// --dry-run   chỉ đếm hai phía, không ghi gì (bước 2 của cutover 2b, doc 15 §4)
// --truncate  xoá sạch bảng đích trước khi chép (chạy lại sau lần hỏng)
//
// Chạy thật thành công (0 lệch đếm + toàn vẹn tenant của đích sạch) thì ghi dấu
// `_system.sqlite_migrated` vào MySQL. Cell chạy STORE_DRIVER=mysql mà SQLite còn dữ liệu
// và chưa có dấu này sẽ từ chối khởi động (src/db/sqlite-migration-guard.ts, R-ZH-MYSQL).
//
// An toàn: file SQLite nguồn mở CHỈ ĐỌC bằng node:sqlite (không WAL, không
// migration, không qua getDb()) - chạy được trên bản sao volume lẫn file đang
// phục vụ mà không đụng gì vào nó. MySQL đích được chạy migration trước để đủ
// bảng. Mật khẩu chỉ lấy từ URL/env, không bao giờ in ra.

import { DatabaseSync } from "node:sqlite";
import { copyTables, formatCopyReport, readOnlySqliteExecutor } from "../src/db/copy-tables.js";
import { runMysqlMigrations } from "../src/db/migrations/index.js";
import { auditTenantIntegrity } from "../src/db/migrations/tenant-integrity.js";
import { openMysqlPort, type MysqlOpenOptions } from "../src/db/mysql-driver.js";
import { buildMigrationMark, writeMigrationMark } from "../src/db/sqlite-migration-guard.js";

type Args = { from?: string; to?: string; dryRun: boolean; truncate: boolean; batch: number };

function parseArgs(argv: string[]): Args {
  const a: Args = { dryRun: false, truncate: false, batch: 500 };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === "--from") a.from = argv[++i];
    else if (v.startsWith("--from=")) a.from = v.slice(7);
    else if (v === "--to") a.to = argv[++i];
    else if (v.startsWith("--to=")) a.to = v.slice(5);
    else if (v === "--dry-run") a.dryRun = true;
    else if (v === "--truncate") a.truncate = true;
    else if (v === "--batch") a.batch = Number(argv[++i]);
    else if (v.startsWith("--batch=")) a.batch = Number(v.slice(8));
    else if (v === "-h" || v === "--help") {
      console.log(
        "Dùng: migrate-sqlite-to-mysql --from <sqlite file> --to mysql://user:pass@host:port/db [--dry-run] [--truncate] [--batch 500]",
      );
      process.exit(0);
    } else {
      console.error(`Tham số lạ: ${v}`);
      process.exit(2);
    }
  }
  return a;
}

/** `mysql://user:pass@host:port/db` (user/pass đã URL-encode) → tuỳ chọn pool */
export function parseMysqlUrl(url: string, poolSize = 4): MysqlOpenOptions {
  const u = new URL(url);
  if (u.protocol !== "mysql:") throw new Error("URL đích phải bắt đầu bằng mysql://");
  const database = u.pathname.replace(/^\//, "");
  if (!database) throw new Error("URL đích thiếu tên CSDL (mysql://…/zalohub)");
  return {
    host: u.hostname || "127.0.0.1",
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username || "zalohub_rw"),
    password: decodeURIComponent(u.password || ""),
    database,
    socketPath: u.searchParams.get("socket") ?? undefined,
    poolSize,
    ssl: (["off", "require", "verify"] as const).find((v) => v === u.searchParams.get("ssl")) ?? "off",
    sslCa: u.searchParams.get("ssl-ca") ?? undefined,
  };
}

/**
 * Từ khi cell đọc cấu hình qua `ENV_FILE` (thư mục mount /config, không còn `env_file:` của Compose), một tiến trình
 * `docker compose exec` MỚI không có biến MYSQL_* trong môi trường. Script công cụ nạp lại đúng file đó, cùng luật
 * "không ghi đè biến đã có" như `src/config/env.ts`. ENV_FILE đặt mà không đọc được ⇒ ném lỗi rõ ràng (không im lặng dùng mặc định).
 */
export function loadEnvFileIfSet(): void {
  const file = process.env.ENV_FILE?.trim();
  if (!file) return;
  try {
    process.loadEnvFile(file);
  } catch (err) {
    throw new Error(`Không đọc được ENV_FILE=${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function mysqlFromEnv(): MysqlOpenOptions {
  loadEnvFileIfSet();
  return {
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "zalohub_rw",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "zalohub",
    socketPath: process.env.MYSQL_SOCKET || undefined,
    poolSize: 4,
    ssl: (["off", "require", "verify"] as const).find((v) => v === process.env.MYSQL_SSL) ?? "off",
    sslCa: process.env.MYSQL_SSL_CA || undefined,
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.from) {
    console.error("Thiếu --from <đường dẫn file SQLite> (vd /data/zalo-agent.db)");
    return 2;
  }
  const mysqlOpts = args.to ? parseMysqlUrl(args.to) : mysqlFromEnv();
  if (!mysqlOpts.password && !mysqlOpts.socketPath) {
    console.error("Cảnh báo: mật khẩu MySQL rỗng - nếu cố ý (socket auth) thì bỏ qua.");
  }

  const t0 = Date.now();
  console.log(
    `Nguồn: ${args.from} (SQLite, chỉ đọc) → Đích: mysql://${mysqlOpts.user}@${mysqlOpts.socketPath ?? `${mysqlOpts.host}:${mysqlOpts.port}`}/${mysqlOpts.database}` +
      `${args.dryRun ? " · DRY-RUN" : ""}${args.truncate ? " · TRUNCATE đích" : ""}`,
  );

  const raw = new DatabaseSync(args.from, { readOnly: true });
  const src = readOnlySqliteExecutor(raw);
  const dest = openMysqlPort(mysqlOpts);
  try {
    if (!(await dest.ping())) {
      console.error("Không kết nối được MySQL đích (kiểm host/port/user/mật khẩu, GRANT trên CSDL).");
      return 1;
    }
    // Đích MySQL cưỡng chế tenant bằng khoá ngoại ghép (migration 004): dòng lệch tenant hoặc mồ côi
    // ở nguồn sẽ bị từ chối giữa chừng với lỗi FK khó đọc - báo trước, rõ từng bảng, khi chưa ghi gì.
    try {
      const van = await auditTenantIntegrity(src);
      if (van.length > 0) {
        console.error("Nguồn có dữ liệu vi phạm cô lập tenant - MySQL sẽ từ chối. Sửa/dọn nguồn (bản sao) rồi chạy lại:");
        for (const v of van) console.error(`  ${v.table}: ${v.mismatched} dòng lệch tenant, ${v.orphans} dòng mồ côi (account không tồn tại)`);
        return 1;
      }
    } catch (err) {
      console.error(`Cảnh báo: không kiểm được tính toàn vẹn tenant của nguồn (DB Libe cũ thiếu bảng?): ${err instanceof Error ? err.message : err}`);
    }
    const ran = await runMysqlMigrations(dest);
    if (ran.length) console.log(`Migration MySQL đã chạy: ${ran.join(", ")}`);

    const report = await copyTables(src, dest, {
      batchSize: Number.isFinite(args.batch) && args.batch > 0 ? args.batch : 500,
      dryRun: args.dryRun,
      truncate: args.truncate,
      log: (l) => console.log(l),
    });
    console.log("");
    console.log(formatCopyReport(report));
    console.log(`Thời gian: ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    if (args.dryRun) {
      // Dry-run chỉ để nhìn số; lệch là bình thường khi đích còn rỗng
      return 0;
    }
    if (!report.ok) return 1;

    // R-ZH-MYSQL (b): đích phải sạch cô lập tenant TRƯỚC khi đóng dấu; dấu là điều kiện để cell chạy STORE_DRIVER=mysql
    const dichVan = await auditTenantIntegrity(dest);
    if (dichVan.length > 0) {
      console.error("Đích MySQL vi phạm cô lập tenant sau khi chép - KHÔNG đóng dấu di trú:");
      for (const v of dichVan) console.error(`  ${v.table}: ${v.mismatched} dòng lệch tenant, ${v.orphans} dòng mồ côi`);
      return 1;
    }
    await writeMigrationMark(dest, await buildMigrationMark(src, args.from));
    console.log("Đã đóng dấu di trú (runtime_settings._system.sqlite_migrated): 0 lệch đếm + toàn vẹn tenant sạch. Cell có thể chạy STORE_DRIVER=mysql.");
    return 0;
  } finally {
    raw.close();
    await dest.close();
  }
}

// Chỉ chạy khi gọi trực tiếp (tsx scripts/migrate-sqlite-to-mysql.ts) - import để test `parseMysqlUrl` thì không
const chayTrucTiep = process.argv[1] ? import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").replace(/^.*\//, "")) : false;
if (chayTrucTiep) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("Di trú thất bại:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
