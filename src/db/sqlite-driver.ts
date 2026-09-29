import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { DbExecutor, DbPort, RunResult, SqlParam } from "./port.js";

/**
 * Driver SQLite cho cổng DB: bọc `node:sqlite` (đồng bộ) thành giao diện
 * Promise. Không cần native build (better-sqlite3 đòi Visual Studio trên
 * Windows) - giữ đúng lựa chọn của bản gốc.
 *
 * Giao dịch: `node:sqlite` không có `db.transaction()`, viết tay BEGIN
 * IMMEDIATE/COMMIT. Vì một connection dùng chung cho cả tiến trình và `await`
 * nhường microtask cho luồng khác, MỌI thao tác ngoài giao dịch phải xếp hàng
 * chờ giao dịch đang mở kết thúc - nếu không, câu lệnh của luồng khác lọt vào
 * giữa giao dịch và bị ROLLBACK oan khi giao dịch hỏng.
 */

class StatementCache {
  private readonly cache = new Map<string, StatementSync>();
  constructor(private readonly raw: DatabaseSync) {}
  get(sql: string): StatementSync {
    let stmt = this.cache.get(sql);
    if (!stmt) {
      stmt = this.raw.prepare(sql);
      // Trần 512 câu: store dùng SQL cố định nên không bao giờ tới, nhưng
      // câu SQL sinh động (tên bảng trong overview) không được phình vô hạn.
      if (this.cache.size >= 512) this.cache.clear();
      this.cache.set(sql, stmt);
    }
    return stmt;
  }
  clear(): void {
    this.cache.clear();
  }
}

function binh(params: SqlParam[] | undefined): (string | number | bigint | null | Uint8Array)[] {
  return (params ?? []).map((p) => (p === undefined ? null : p));
}

/**
 * `cho()` trả promise của giao dịch đang mở (hoặc null). Mỗi thao tác lặp
 * kiểm tra ĐỒNG BỘ ngay trước khi chạy câu lệnh - giữa lần kiểm cuối và câu
 * lệnh không có `await` nào, nên không luồng nào kịp BEGIN chen vào.
 *
 * Bản đầu dùng một hàm async `await choNgoaiTx()`: chính cái `await` đó nhường
 * microtask ngay cả khi KHÔNG có giao dịch, đủ để hai `withTx` cùng qua kiểm
 * tra rồi BEGIN lồng nhau ("cannot start a transaction within a transaction"),
 * và đủ để một thao tác ngoài lọt vào giao dịch vừa mở sau lúc nó kiểm tra.
 */
type ChoTx = () => Promise<void> | null;

function taoExecutor(raw: DatabaseSync, stmts: StatementCache, cho: ChoTx): DbExecutor {
  return {
    dialect: "sqlite",
    async get<T>(sql: string, params?: SqlParam[]): Promise<T | undefined> {
      for (let p = cho(); p; p = cho()) await p;
      return stmts.get(sql).get(...binh(params)) as T | undefined;
    },
    async all<T>(sql: string, params?: SqlParam[]): Promise<T[]> {
      for (let p = cho(); p; p = cho()) await p;
      return stmts.get(sql).all(...binh(params)) as unknown as T[];
    },
    async run(sql: string, params?: SqlParam[]): Promise<RunResult> {
      for (let p = cho(); p; p = cho()) await p;
      const r = stmts.get(sql).run(...binh(params));
      return { changes: Number(r.changes), lastInsertId: Number(r.lastInsertRowid) };
    },
    async exec(sql: string): Promise<void> {
      for (let p = cho(); p; p = cho()) await p;
      raw.exec(sql);
    },
  };
}

export type SqliteOpenOptions = {
  file: string;
  /** Chạy trước khi trả port - nơi migration đồng bộ chạy (cùng connection) */
  onOpen?: (raw: DatabaseSync) => void;
};

export type SqlitePort = DbPort & { raw: DatabaseSync };

export function openSqlitePort(options: SqliteOpenOptions): SqlitePort {
  if (options.file !== ":memory:") fs.mkdirSync(path.dirname(options.file), { recursive: true });
  const raw = new DatabaseSync(options.file);
  raw.exec("PRAGMA journal_mode = WAL;");
  // `NORMAL` chứ không `FULL`: đo thật 37 µs vs 1.884 µs mỗi INSERT (xem bản
  // gốc `database.ts`). Kèm WAL vẫn an toàn khi tiến trình chết; chỉ mất điện
  // đột ngột mới có thể mất vài giao dịch cuối.
  raw.exec("PRAGMA synchronous = NORMAL;");
  options.onOpen?.(raw);

  const stmts = new StatementCache(raw);

  // Khoá giao dịch: promise đang mở (nếu có). Thao tác ngoài giao dịch đợi nó.
  let txDangMo: Promise<void> | null = null;
  const choNgoaiTx: ChoTx = () => txDangMo;
  const khongCho: ChoTx = () => null;

  const ngoai = taoExecutor(raw, stmts, choNgoaiTx);
  const trong = taoExecutor(raw, stmts, khongCho);

  return {
    ...ngoai,
    raw,
    async withTx<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      // Đợi rồi GIÀNH khoá trong cùng một lượt đồng bộ - không `await` ở giữa
      for (let p = txDangMo; p; p = txDangMo) await p;
      let xong: () => void = () => {};
      txDangMo = new Promise<void>((r) => {
        xong = r;
      });
      raw.exec("BEGIN IMMEDIATE");
      try {
        const ketQua = await fn(trong);
        raw.exec("COMMIT");
        return ketQua;
      } catch (err) {
        try {
          raw.exec("ROLLBACK");
        } catch {
          /* giữ nguyên lỗi gốc */
        }
        throw err;
      } finally {
        txDangMo = null;
        xong();
      }
    },
    async close(): Promise<void> {
      stmts.clear();
      raw.close();
    },
    async ping(): Promise<boolean> {
      try {
        raw.prepare("SELECT 1").get();
        return true;
      } catch {
        return false;
      }
    },
  };
}
