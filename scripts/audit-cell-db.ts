// Kiểm toán độc lập CSDL cell (PHASE-0.80 · phiếu 18 WP-2B · R-ZH-MYSQL (b)/(c)).
//
// Chỉ đọc. Không ghi, không migration, không in mật khẩu. Thoát 0 = sạch, 1 = có vấn đề, 2 = sai tham số.
//
// Dùng:
//   pnpm audit:cell [--to mysql://user:pass@host:3306/zalohub] [--data-dir /data] [--json evidence/R-ZH-MYSQL-2026-09-26/audit.json]
//   # bỏ --to: đọc MYSQL_HOST/PORT/USER/PASSWORD/DATABASE (MYSQL_SOCKET, MYSQL_SSL) như cell
//   # trong container: docker compose exec zalo-hub node dist/scripts/audit-cell-db.js --data-dir /data
//
// Báo cáo --json chỉ có số đếm và tên bảng (không dữ liệu) nên lưu được làm bằng chứng gate.

import fs from "node:fs";
import path from "node:path";
import { auditCell, formatCellAudit } from "../src/db/cell-audit.js";
import { openMysqlPort } from "../src/db/mysql-driver.js";
import { mysqlFromEnv, parseMysqlUrl } from "./migrate-sqlite-to-mysql.js";

function parseArgs(argv: string[]): { to?: string; dataDir?: string; json?: string } {
  const a: { to?: string; dataDir?: string; json?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === "--to") a.to = argv[++i];
    else if (v.startsWith("--to=")) a.to = v.slice(5);
    else if (v === "--data-dir") a.dataDir = argv[++i];
    else if (v.startsWith("--data-dir=")) a.dataDir = v.slice(11);
    else if (v === "--json") a.json = argv[++i];
    else if (v.startsWith("--json=")) a.json = v.slice(7);
    else if (v === "-h" || v === "--help") {
      console.log("Dùng: audit-cell-db [--to mysql://user:pass@host:port/db] [--data-dir <thư mục chứa zalo-agent.db>] [--json <file>]");
      process.exit(0);
    } else {
      console.error(`Tham số lạ: ${v}`);
      process.exit(2);
    }
  }
  return a;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const opts = args.to ? parseMysqlUrl(args.to) : mysqlFromEnv();
  const dest = openMysqlPort(opts);
  try {
    if (!(await dest.ping())) {
      console.error("Không kết nối được MySQL (kiểm host/port/user/mật khẩu, GRANT trên CSDL).");
      return 1;
    }
    const report = await auditCell(dest, { dataDir: args.dataDir ?? process.env.DATA_DIR });
    console.log(formatCellAudit(report));
    if (args.json) {
      fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
      fs.writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
      console.log(`\nĐã ghi ${args.json}`);
    }
    return report.ok ? 0 : 1;
  } finally {
    await dest.close();
  }
}

const chayTrucTiep = process.argv[1] ? import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").replace(/^.*\//, "")) : false;
if (chayTrucTiep) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("Kiểm toán thất bại:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
