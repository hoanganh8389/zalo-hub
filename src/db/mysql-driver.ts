import fs from "node:fs";
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import type { DbExecutor, DbPort, RunResult, SqlParam } from "./port.js";

/**
 * Driver MySQL cho cổng DB (SW-2): `mysql2/promise` pool, CSDL riêng
 * `zalohub` trên cùng máy chủ MySQL của WP (15 §3.2). Pool nhỏ (≤ 10/cell)
 * để không làm MySQL của WP bị tải thêm; user `zalohub_rw` chỉ có quyền trên
 * `zalohub`, KHÔNG bao giờ chạm bảng `wp_*`.
 *
 * Dùng `query` (client-side format) thay vì `execute` (server-side prepare):
 * `execute` từ chối tham số cho LIMIT/OFFSET và đòi kiểu chặt hơn - store
 * viết chung cho hai dialect nên cần `?` hoạt động ở mọi vị trí như SQLite.
 */

export type MysqlOpenOptions = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  socketPath?: string;
  poolSize: number;
  /** Mặc định off. Host không phải loopback mà off ⇒ `validateMysqlTarget` ném lỗi */
  ssl?: "off" | "require" | "verify";
  /** File CA (PEM) khi ssl=verify với chứng chỉ tự ký */
  sslCa?: string;
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Chặn cấu hình nguy hiểm TRƯỚC khi mở kết nối: MySQL ở máy khác mà không có TLS
 * nghĩa là mật khẩu DB, cookie Zalo (đã mã hoá ở tầng ứng dụng nhưng khoá nằm cùng
 * cell) và toàn bộ nội dung chat đi rõ qua mạng công cộng.
 */
export function validateMysqlTarget(o: Pick<MysqlOpenOptions, "host" | "socketPath" | "ssl">): void {
  if (o.socketPath) return;
  const host = o.host.trim().toLowerCase();
  if (!LOOPBACK.has(host) && (o.ssl ?? "off") === "off") {
    throw new Error(
      `MySQL ở máy khác (${o.host}) phải bật TLS: đặt MYSQL_SSL=require (hoặc verify + MYSQL_SSL_CA). ` +
        "Không cho chạy không mã hoá qua mạng.",
    );
  }
}

type Queryable = Pick<Pool, "query"> | Pick<PoolConnection, "query">;

function taoExecutor(q: Queryable): DbExecutor {
  return {
    dialect: "mysql",
    async get<T>(sql: string, params?: SqlParam[]): Promise<T | undefined> {
      const [rows] = await q.query<RowDataPacket[]>(sql, params ?? []);
      return rows[0] as T | undefined;
    },
    async all<T>(sql: string, params?: SqlParam[]): Promise<T[]> {
      const [rows] = await q.query<RowDataPacket[]>(sql, params ?? []);
      return rows as unknown as T[];
    },
    async run(sql: string, params?: SqlParam[]): Promise<RunResult> {
      const [r] = await q.query<ResultSetHeader>(sql, params ?? []);
      return { changes: Number(r.affectedRows ?? 0), lastInsertId: Number(r.insertId ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      // DDL nhiều câu: tách theo dấu `;` cuối dòng để không cần multipleStatements
      const cau = sql
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !/^--/.test(s));
      for (const c of cau) await q.query(c);
    },
  };
}

export function openMysqlPort(options: MysqlOpenOptions): DbPort {
  validateMysqlTarget(options);
  const ssl =
    options.ssl === "verify"
      ? { rejectUnauthorized: true, ...(options.sslCa ? { ca: fs.readFileSync(options.sslCa) } : {}) }
      : options.ssl === "require"
        ? { rejectUnauthorized: false }
        : undefined;
  const pool = mysql.createPool({
    ssl,
    host: options.socketPath ? undefined : options.host,
    port: options.socketPath ? undefined : options.port,
    socketPath: options.socketPath,
    user: options.user,
    password: options.password,
    database: options.database,
    connectionLimit: options.poolSize,
    waitForConnections: true,
    charset: "utf8mb4",
    // Cột JSON: mysql2 mặc định parse JSON thành object - store của mình tự
    // parse chuỗi, nên tắt để hai dialect trả về CÙNG một hình dạng (chuỗi).
    jsonStrings: true,
    // BIGINT trả về number (id tự tăng < 2^53 trong đời cell)
    supportBigNumbers: true,
    bigNumberStrings: false,
    decimalNumbers: true,
    timezone: "Z",
  });

  const ngoai = taoExecutor(pool);

  return {
    ...ngoai,
    async withTx<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        try {
          const ketQua = await fn(taoExecutor(conn));
          await conn.commit();
          return ketQua;
        } catch (err) {
          try {
            await conn.rollback();
          } catch {
            /* giữ nguyên lỗi gốc */
          }
          throw err;
        }
      } finally {
        conn.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
    async ping(): Promise<boolean> {
      try {
        await pool.query("SELECT 1");
        return true;
      } catch {
        return false;
      }
    },
  };
}
