import type { Dialect } from "./port.js";

/**
 * Sinh câu SQL khác nhau giữa hai dialect ở ĐÚNG những chỗ khác nhau. Store
 * viết một lần, gọi helper này thay vì tự chia nhánh `if (dialect === …)` rải
 * rác - rải rác là kiểu lệch không ai phát hiện tới khi chạy MySQL thật.
 */

export type UpsertSpec = {
  table: string;
  /** Cột INSERT theo thứ tự tham số */
  insert: string[];
  /** Cột khoá xung đột (PK/UNIQUE) */
  conflict: string[];
  /**
   * Biểu thức cập nhật khi trùng khoá. Dùng `EXCLUDED.col` để chỉ giá trị vừa
   * INSERT - helper tự dịch sang `VALUES(col)` cho MySQL.
   * Rỗng = INSERT OR IGNORE / INSERT IGNORE.
   */
  update?: Record<string, string>;
  /** Điều kiện WHERE cho phần DO UPDATE (SQLite hỗ trợ; MySQL dịch thành CASE) */
  updateWhere?: string;
};

function dichExcluded(expr: string, dialect: Dialect): string {
  if (dialect === "sqlite") return expr.replace(/EXCLUDED\./gi, "excluded.");
  return expr.replace(/EXCLUDED\.([a-z_0-9]+)/gi, "VALUES($1)");
}

export function upsertSql(spec: UpsertSpec, dialect: Dialect): string {
  const cols = spec.insert.join(", ");
  const marks = spec.insert.map(() => "?").join(", ");
  const update = spec.update ?? {};
  const entries = Object.entries(update);

  if (dialect === "sqlite") {
    if (entries.length === 0) {
      return `INSERT OR IGNORE INTO ${spec.table} (${cols}) VALUES (${marks})`;
    }
    const set = entries.map(([c, e]) => `${c} = ${dichExcluded(e, "sqlite")}`).join(", ");
    const where = spec.updateWhere ? ` WHERE ${dichExcluded(spec.updateWhere, "sqlite")}` : "";
    return `INSERT INTO ${spec.table} (${cols}) VALUES (${marks}) ON CONFLICT (${spec.conflict.join(", ")}) DO UPDATE SET ${set}${where}`;
  }

  if (entries.length === 0) {
    return `INSERT IGNORE INTO ${spec.table} (${cols}) VALUES (${marks})`;
  }
  // MySQL không có WHERE cho ON DUPLICATE KEY UPDATE - bọc CASE để giữ ngữ nghĩa
  const set = entries
    .map(([c, e]) => {
      const expr = dichExcluded(e, "mysql");
      return spec.updateWhere
        ? `${c} = CASE WHEN ${dichExcluded(spec.updateWhere, "mysql")} THEN ${expr} ELSE ${c} END`
        : `${c} = ${expr}`;
    })
    .join(", ");
  return `INSERT INTO ${spec.table} (${cols}) VALUES (${marks}) ON DUPLICATE KEY UPDATE ${set}`;
}

/** `LIKE` không phân biệt hoa thường ở cả hai (SQLite mặc định ASCII-insensitive, MySQL theo collation) */
export function likeParam(query: string | undefined): string {
  return `%${query ?? ""}%`;
}

/** Số nguyên an toàn cho LIMIT/OFFSET - mysql2 `query` chèn số vào SQL nên phải ép kiểu */
export function intParam(n: number | undefined, fallback: number): number {
  const v = Number(n);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}
