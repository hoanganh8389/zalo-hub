/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-1 — kho thang tóm tắt theo tầng (doc 20 D94-30): một bảng, một hình, có as_of và bytes.
import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export const MEMORY_SCOPES = ["client", "channel", "group", "thread", "person"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

/** Trần ký tự mỗi tầng (doc 20 §3) - vượt thì cắt ở ranh giới câu */
export const MEMORY_SCOPE_MAX_CHARS: Record<MemoryScope, number> = { client: 600, channel: 1200, group: 1500, thread: 1200, person: 300 };

export type MemorySummaryRow = {
  tenantId: number;
  accountId: string;
  scope: MemoryScope;
  scopeKey: string;
  summary: string;
  asOf: string;
  coversTo: number;
  bytes: number;
  updatedAt: string;
};

type Row = { tenant_id: number; account_id: string; scope: string; scope_key: string; summary: string; as_of: string; covers_to: number; bytes: number; updated_at: string };
const toRow = (r: Row): MemorySummaryRow => ({ tenantId: Number(r.tenant_id), accountId: r.account_id, scope: r.scope as MemoryScope, scopeKey: r.scope_key, summary: r.summary, asOf: r.as_of, coversTo: Number(r.covers_to), bytes: Number(r.bytes), updatedAt: r.updated_at });

/** Cắt về trần của tầng tại ranh giới câu gần nhất (không cắt giữa từ) */
export function bizcityClipSummary(text: string, scope: MemoryScope): string {
  const max = MEMORY_SCOPE_MAX_CHARS[scope];
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if ([...t].length <= max) return t;
  const head = [...t].slice(0, max).join("");
  const cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "), head.lastIndexOf("\n"));
  return (cut > max * 0.5 ? head.slice(0, cut + 1) : head).trim();
}

/** Khoá tầng người (D94-34): person_id của site nếu có, không thì `platform:platform_uid` */
export function bizcityPersonKeyOf(o: { personId?: string | null; platform?: string | null; platformUid?: string | null }): string {
  if (o.personId) return o.personId;
  if (o.platform && o.platformUid) return `${o.platform}:${o.platformUid}`;
  return "";
}

export async function bizcityGetSummary(accountId: string, scope: MemoryScope, scopeKey = ""): Promise<MemorySummaryRow | null> {
  const r = await getDb().get<Row>("SELECT * FROM memory_summaries WHERE account_id = ? AND scope = ? AND scope_key = ?", [accountId, scope, scopeKey]);
  return r ? toRow(r) : null;
}

export async function bizcityPutSummary(accountId: string, scope: MemoryScope, scopeKey: string, p: { summary: string; asOf?: string; coversTo?: number }): Promise<MemorySummaryRow> {
  const summary = bizcityClipSummary(p.summary, scope);
  const now = nowIso();
  const row: Row = {
    tenant_id: tenantIdOf(accountId),
    account_id: accountId,
    scope,
    scope_key: scopeKey,
    summary,
    as_of: p.asOf ?? now,
    covers_to: p.coversTo ?? 0,
    bytes: Buffer.byteLength(summary, "utf8"),
    updated_at: now,
  };
  // [2026-11-14 09:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 HOTFIX — the raw SQLite "ON CONFLICT … DO UPDATE" failed on MariaDB (log 21:4x "near 'CONFLICT (account_i'"),
  // so no memory summary was ever saved on the MySQL cell. One upsert through upsertSql (ON DUPLICATE KEY UPDATE on MySQL).
  const db = getDb();
  const COLS = ["tenant_id", "account_id", "scope", "scope_key", "summary", "as_of", "covers_to", "bytes", "updated_at"];
  const sql = upsertSql(
    { table: "memory_summaries", insert: COLS, conflict: ["account_id", "scope", "scope_key"], update: Object.fromEntries(["tenant_id", "summary", "as_of", "covers_to", "bytes", "updated_at"].map((c) => [c, `EXCLUDED.${c}`])) },
    db.dialect,
  );
  await db.run(sql, [row.tenant_id, row.account_id, row.scope, row.scope_key, row.summary, row.as_of, row.covers_to, row.bytes, row.updated_at]);
  return toRow(row);
}

export async function bizcityDeleteSummary(accountId: string, scope: MemoryScope, scopeKey = ""): Promise<boolean> {
  return (await getDb().run("DELETE FROM memory_summaries WHERE account_id = ? AND scope = ? AND scope_key = ?", [accountId, scope, scopeKey])).changes > 0;
}

/** Các tầng của một số, mới nhất trước (trang Memory theo cây; nội dung do caller che theo tenant-redact) */
export async function bizcityListSummaries(accountId: string, scope?: MemoryScope, limit = 200): Promise<MemorySummaryRow[]> {
  const rows = scope
    ? await getDb().all<Row>("SELECT * FROM memory_summaries WHERE account_id = ? AND scope = ? ORDER BY updated_at DESC LIMIT ?", [accountId, scope, limit])
    : await getDb().all<Row>("SELECT * FROM memory_summaries WHERE account_id = ? ORDER BY updated_at DESC LIMIT ?", [accountId, limit]);
  return rows.map(toRow);
}

/** Tầng đã đổi sau mốc (cho cuộn lên L1) */
export async function bizcitySummariesChangedSince(accountId: string, scopes: readonly MemoryScope[], sinceIso: string, limit = 50): Promise<MemorySummaryRow[]> {
  if (scopes.length === 0) return [];
  const marks = scopes.map(() => "?").join(", ");
  const rows = await getDb().all<Row>(`SELECT * FROM memory_summaries WHERE account_id = ? AND scope IN (${marks}) AND updated_at > ? ORDER BY updated_at DESC LIMIT ?`, [accountId, ...scopes, sinceIso, limit]);
  return rows.map(toRow);
}

/** Byte thang của tenant - vào ước lượng 5 % (R-M595-8) */
export async function bizcityLadderBytes(tenantId: number): Promise<number> {
  const r = await getDb().get<{ n: number | null }>("SELECT COALESCE(SUM(bytes), 0) AS n FROM memory_summaries WHERE tenant_id = ?", [tenantId]);
  return Number(r?.n ?? 0);
}

/** Đếm theo tầng cho một tenant (ô tổng trang Memory) */
export async function bizcityLadderCounts(tenantId: number): Promise<Record<MemoryScope, { rows: number; bytes: number }>> {
  const out = Object.fromEntries(MEMORY_SCOPES.map((s) => [s, { rows: 0, bytes: 0 }])) as Record<MemoryScope, { rows: number; bytes: number }>;
  const rows = await getDb().all<{ scope: string; rows: number; bytes: number | null }>("SELECT scope, COUNT(*) AS rows, COALESCE(SUM(bytes), 0) AS bytes FROM memory_summaries WHERE tenant_id = ? GROUP BY scope", [tenantId]);
  for (const r of rows) if ((MEMORY_SCOPES as readonly string[]).includes(r.scope)) out[r.scope as MemoryScope] = { rows: Number(r.rows), bytes: Number(r.bytes ?? 0) };
  return out;
}
