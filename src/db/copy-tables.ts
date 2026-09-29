import type { DatabaseSync } from "node:sqlite";
import { DATA_TABLES } from "./migrations/index.js";
import type { DbExecutor, DbPort, RunResult, SqlParam } from "./port.js";

/**
 * Lõi của công cụ di trú SQLite → MySQL (2a-6): chép từng bảng theo lô trong
 * giao dịch, GIỮ NGUYÊN id, rồi đếm hai phía. Viết trên `DbExecutor` nên test
 * được sqlite → sqlite; CLI (`scripts/migrate-sqlite-to-mysql.ts`) chỉ nối
 * driver vào.
 *
 * Ánh xạ kiểu SQLite → MySQL: boolean giữ 0/1, JSON giữ chuỗi (cột JSON của
 * MySQL từ chối chuỗi không phải JSON ⇒ '' hoặc JSON hỏng thành NULL), cột
 * `key` luôn bọc backtick (SQLite chấp nhận backtick nên chung được một câu).
 * Cột chỉ có ở nguồn (DB cũ chưa migration) bị bỏ qua và báo; cột chỉ có ở
 * đích nhận DEFAULT của schema (tenant_id = 0…).
 */

export const DEFAULT_BATCH_SIZE = 500;

/** Cột kiểu JSON ở schema MySQL - chuỗi không phải JSON hợp lệ phải thành NULL */
const MYSQL_JSON_COLUMNS: Record<string, readonly string[]> = {
  messages: ["images", "sent_msg_ids"],
  agents: ["faq", "disabled_tools"],
  accounts: ["allowlist_user_ids", "disabled_tools"],
};

/** Bảng luôn được chép kèm (ngoài DATA_TABLES) - đối chiếu bước migration hai phía */
export const EXTRA_TABLES = ["schema_migrations"] as const;

/**
 * Thứ tự chép: bảng CHA trước (tenants → agents → accounts), rồi mọi bảng theo account.
 * Bắt buộc từ migration 004: đích cưỡng chế tenant (trigger SQLite / khoá ngoại MySQL) nên
 * chép `messages` trước `accounts` sẽ bị từ chối. `--truncate` xoá theo thứ tự NGƯỢC
 * (con trước cha) vì `accounts` tham chiếu `agents` (RESTRICT).
 */
const BANG_CHA = ["tenants", "agents", "accounts"] as const;
export const COPY_ORDER: readonly string[] = [
  ...BANG_CHA,
  ...DATA_TABLES.filter((t) => !(BANG_CHA as readonly string[]).includes(t)),
  ...EXTRA_TABLES,
];

export type CopyTableResult = {
  table: string;
  /** Số dòng ở nguồn (null = bảng không có ở nguồn) */
  source: number | null;
  /** Số dòng ở đích SAU khi chép (null = bảng không có ở đích) */
  dest: number | null;
  /** Số dòng đã chèn lần này (dry-run = 0) */
  copied: number;
  /** Cột có ở nguồn nhưng không có ở đích - bị bỏ qua */
  skippedColumns: string[];
  ok: boolean;
  note?: string;
};

export type CopyOptions = {
  tables?: readonly string[];
  batchSize?: number;
  /** Chỉ đếm, không ghi */
  dryRun?: boolean;
  /** Xoá sạch bảng đích trước khi chép */
  truncate?: boolean;
  log?: (line: string) => void;
};

export type CopyReport = {
  tables: CopyTableResult[];
  ok: boolean;
  dryRun: boolean;
  totalCopied: number;
};

function q(col: string): string {
  return `\`${col}\``;
}

export async function listColumns(x: DbExecutor, table: string): Promise<string[]> {
  if (x.dialect === "sqlite") {
    const rows = await x.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table.replace(/'/g, "''")}')`);
    return rows.map((r) => r.name);
  }
  const rows = await x.all<{ name: string }>(
    "SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ORDINAL_POSITION",
    [table],
  );
  return rows.map((r) => r.name);
}

export async function tableExists(x: DbExecutor, table: string): Promise<boolean> {
  return (await listColumns(x, table)).length > 0;
}

export async function countRows(x: DbExecutor, table: string): Promise<number> {
  const r = await x.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${q(table)}`);
  return Number(r?.n ?? 0);
}

/** Giá trị SQLite → tham số cho đích; `jsonCols` = cột JSON ở đích */
function mapValue(table: string, col: string, v: unknown, destDialect: DbExecutor["dialect"]): SqlParam {
  if (v === undefined || v === null) return null;
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v;
  if (v instanceof Uint8Array && !Buffer.isBuffer(v)) return Buffer.from(v);
  if (destDialect === "mysql" && MYSQL_JSON_COLUMNS[table]?.includes(col)) {
    if (typeof v !== "string") return null;
    const s = v.trim();
    if (s === "") return null;
    try {
      JSON.parse(s);
      return s;
    } catch {
      return null;
    }
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  return v as SqlParam;
}

/** Trần tham số một câu: SQLite 32766 (bản mới), MySQL không trần cứng nhưng gói tin có */
const MAX_PARAMS_PER_STATEMENT = 30_000;

async function insertBatch(
  tx: DbExecutor,
  table: string,
  cols: string[],
  rows: Record<string, unknown>[],
  ignoreDuplicates: boolean,
): Promise<number> {
  if (rows.length === 0) return 0;
  const perRow = Math.max(1, Math.floor(MAX_PARAMS_PER_STATEMENT / cols.length));
  const verb = ignoreDuplicates ? (tx.dialect === "sqlite" ? "INSERT OR IGNORE" : "INSERT IGNORE") : "INSERT";
  const head = `${verb} INTO ${q(table)} (${cols.map(q).join(", ")}) VALUES `;
  const oneRow = `(${cols.map(() => "?").join(", ")})`;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += perRow) {
    const chunk = rows.slice(i, i + perRow);
    const params: SqlParam[] = [];
    for (const r of chunk) for (const c of cols) params.push(mapValue(table, c, r[c], tx.dialect));
    const res: RunResult = await tx.run(head + chunk.map(() => oneRow).join(", "), params);
    inserted += ignoreDuplicates ? Number(res.changes) : chunk.length;
  }
  return inserted;
}

/** Cột để ORDER BY ổn định khi phân trang OFFSET (rowid ở SQLite, nếu không thì cột đầu) */
function orderBy(src: DbExecutor, cols: string[]): string {
  if (src.dialect === "sqlite") return "rowid";
  return cols.includes("id") ? q("id") : cols.map(q).join(", ");
}

export async function copyTable(src: DbExecutor, dest: DbPort, table: string, options: CopyOptions = {}): Promise<CopyTableResult> {
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
  const log = options.log ?? (() => {});
  const srcCols = await listColumns(src, table);
  const destCols = await listColumns(dest, table);

  if (srcCols.length === 0) {
    const dest0 = destCols.length === 0 ? null : await countRows(dest, table);
    // Bảng chưa có ở nguồn (DB cũ chưa nâng cấp) - đích rỗng là khớp.
    // `schema_migrations` là ngoại lệ: đích tự ghi bước của mình khi migration,
    // nguồn Libe gốc chưa từng có bảng này ⇒ không phải lệch dữ liệu.
    const ok = (dest0 ?? 0) === 0 || (EXTRA_TABLES as readonly string[]).includes(table);
    return { table, source: null, dest: dest0, copied: 0, skippedColumns: [], ok, note: "không có ở nguồn" };
  }
  if (destCols.length === 0) {
    return { table, source: await countRows(src, table), dest: null, copied: 0, skippedColumns: [], ok: false, note: "không có ở đích" };
  }

  const destSet = new Set(destCols);
  const cols = srcCols.filter((c) => destSet.has(c));
  const skippedColumns = srcCols.filter((c) => !destSet.has(c));
  const source = await countRows(src, table);

  if (options.dryRun) {
    const destN = await countRows(dest, table);
    return { table, source, dest: destN, copied: 0, skippedColumns, ok: source === destN, note: "dry-run" };
  }

  if (options.truncate) {
    await dest.run(`DELETE FROM ${q(table)}`);
  }

  const ignoreDuplicates = (EXTRA_TABLES as readonly string[]).includes(table);
  const order = orderBy(src, cols);
  const selectCols = cols.map(q).join(", ");
  let copied = 0;
  let offset = 0;
  for (;;) {
    const rows = await src.all<Record<string, unknown>>(
      `SELECT ${selectCols} FROM ${q(table)} ORDER BY ${order} LIMIT ${batchSize} OFFSET ${offset}`,
    );
    if (rows.length === 0) break;
    copied += await dest.withTx((tx) => insertBatch(tx, table, cols, rows, ignoreDuplicates));
    offset += rows.length;
    log(`  ${table}: ${offset}/${source}`);
    if (rows.length < batchSize) break;
  }

  const destN = await countRows(dest, table);
  return { table, source, dest: destN, copied, skippedColumns, ok: source === destN };
}

export async function copyTables(src: DbExecutor, dest: DbPort, options: CopyOptions = {}): Promise<CopyReport> {
  const tables = options.tables ?? COPY_ORDER;
  const results: CopyTableResult[] = [];
  let tuyChon = options;
  if (options.truncate && !options.dryRun) {
    // xoá hết ở đích TRƯỚC (con trước cha), rồi mỗi bảng chỉ còn việc chép
    for (const t of [...tables].reverse()) {
      if ((await listColumns(dest, t)).length > 0) await dest.run(`DELETE FROM ${q(t)}`);
    }
    tuyChon = { ...options, truncate: false };
  }
  for (const t of tables) {
    results.push(await copyTable(src, dest, t, tuyChon));
  }
  return {
    tables: results,
    ok: results.every((r) => r.ok),
    dryRun: Boolean(options.dryRun),
    totalCopied: results.reduce((s, r) => s + r.copied, 0),
  };
}

/** Bảng markdown đối chiếu - in ra cuối CLI */
export function formatCopyReport(report: CopyReport): string {
  const lines = ["| Bảng | Nguồn | Đích | Chép | Kết quả |", "|---|---:|---:|---:|---|"];
  for (const r of report.tables) {
    const kq = r.ok ? "khớp" : "LỆCH";
    const ghi = [r.note, r.skippedColumns.length ? `bỏ cột: ${r.skippedColumns.join(", ")}` : ""].filter(Boolean).join("; ");
    lines.push(`| ${r.table} | ${r.source ?? "—"} | ${r.dest ?? "—"} | ${r.copied} | ${kq}${ghi ? ` (${ghi})` : ""} |`);
  }
  lines.push("", `Tổng chép: ${report.totalCopied} dòng · ${report.ok ? "0 lệch đếm" : "CÓ LỆCH ĐẾM"}${report.dryRun ? " · dry-run" : ""}`);
  return lines.join("\n");
}

/**
 * Executor CHỈ ĐỌC trên một `DatabaseSync` mở sẵn - CLI mở file SQLite nguồn
 * bằng `node:sqlite` trực tiếp (readOnly, không WAL/migration, không qua
 * `getDb()`) để không đụng gì vào file đang phục vụ.
 */
export function readOnlySqliteExecutor(raw: DatabaseSync): DbExecutor {
  const binh = (params?: SqlParam[]) => (params ?? []).map((p) => (p === undefined ? null : p));
  return {
    dialect: "sqlite",
    async get<T>(sql: string, params?: SqlParam[]): Promise<T | undefined> {
      return raw.prepare(sql).get(...binh(params)) as T | undefined;
    },
    async all<T>(sql: string, params?: SqlParam[]): Promise<T[]> {
      return raw.prepare(sql).all(...binh(params)) as unknown as T[];
    },
    async run(): Promise<RunResult> {
      throw new Error("executor nguồn chỉ đọc");
    },
    async exec(): Promise<void> {
      throw new Error("executor nguồn chỉ đọc");
    },
  };
}
