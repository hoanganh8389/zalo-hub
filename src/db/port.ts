/**
 * Cổng DB async của zalo-hub (PHASE-0.80 · P-4 · 0-A1/2a-1).
 *
 * MỘT giao diện cho MỌI store, hai driver phía sau:
 *   - `sqlite`: bọc `node:sqlite` (DatabaseSync) và trả Promise - pilot 1a/1b.
 *   - `mysql` : `mysql2/promise` pool, CSDL `zalohub` cùng máy chủ MySQL của WP.
 *
 * Vì sao phải có cổng dù SQLite là đồng bộ: `DatabaseSync` chặn event loop
 * của MỌI tenant ở mỗi truy vấn (60 §3 S1). Store viết theo cổng async thì
 * đổi driver không phải sửa store, và hợp đồng HTTP của cell không đổi (01 §2).
 *
 * Quy ước dữ liệu chung cho cả hai driver (15 §3.2):
 *   - thời gian: chuỗi ISO-8601 UTC có mili-giây (`nowIso()`), so sánh được
 *     bằng thứ tự chuỗi; KHÔNG dùng DEFAULT của DB (khác nhau giữa 2 dialect).
 *   - boolean: 0/1.
 *   - JSON: chuỗi (SQLite TEXT, MySQL JSON/LONGTEXT) - store tự stringify/parse.
 *   - mọi bảng theo account có `tenant_id` + `account_id`, index bắt đầu bằng
 *     `(tenant_id, account_id, …)` để chuyển shard sau này không đổi query (D-L29).
 */

export type SqlParam = string | number | bigint | null | Buffer;

export type Dialect = "sqlite" | "mysql";

export type RunResult = {
  /** Số dòng bị ảnh hưởng (UPDATE/DELETE/INSERT) */
  changes: number;
  /** Id tự tăng của dòng vừa INSERT (0 nếu bảng không có AUTOINCREMENT) */
  lastInsertId: number;
};

/** Thực thi câu lệnh - dùng chung cho kết nối thường và kết nối trong giao dịch */
export interface DbExecutor {
  readonly dialect: Dialect;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  run(sql: string, params?: SqlParam[]): Promise<RunResult>;
  /** Nhiều câu lệnh không tham số (DDL) */
  exec(sql: string): Promise<void>;
}

export interface DbPort extends DbExecutor {
  /**
   * Chạy `fn` trong MỘT giao dịch. `tx` là executor gắn với kết nối của giao
   * dịch đó - bên trong `fn` PHẢI dùng `tx`, không dùng port ngoài (MySQL: port
   * ngoài là kết nối khác trong pool, nằm ngoài giao dịch).
   */
  withTx<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Kiểm sức khoẻ (ping) - dùng cho /wp/health và bench */
  ping(): Promise<boolean>;
}

/** ISO-8601 UTC có mili-giây - định dạng duy nhất cho mọi cột thời gian */
export function nowIso(): string {
  return new Date().toISOString();
}
