/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-26 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C2 (owner: "cần thêm cột tài liệu token bao nhiêu để còn phân phối thông tin về cho hub theo dõi") — tokens of the
// files the cell read, straight from the cell token ledger (the source of truth, R-TOKEN-LEDGER-CELL): every ledger row of the read carries `subject_ref` (migration 060).
// real = what the provider counted (operator view only); billed = what the client is charged (the same number the site's "Sử dụng ▸ Đọc tài liệu" shows). Counts only — no text.
import { getDb } from "../db/index.js";

export type SubjectTokens = { real: number; billed: number; calls: number };
const EMPTY: SubjectTokens = { real: 0, billed: 0, calls: 0 };
const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);

/** tokens per (tenant, file) for the files of one page of the list — ONE query per tenant, never one per row. Never throws (a read-only view). */
export async function bizcitySubjectTokens(rows: readonly { tenantId: number; subjectRef: string }[]): Promise<Map<string, SubjectTokens>> {
  const out = new Map<string, SubjectTokens>();
  const byTenant = new Map<number, Set<string>>();
  for (const r of rows) {
    if (!r.subjectRef) continue;
    (byTenant.get(r.tenantId) ?? byTenant.set(r.tenantId, new Set()).get(r.tenantId)!).add(r.subjectRef);
  }
  try {
    for (const [tenantId, refs] of byTenant) {
      const list = [...refs].slice(0, 200);
      const got = await getDb().all<{ subject_ref: string; real: number | string | null; billed: number | string | null; calls: number | string }>(
        `SELECT subject_ref, SUM(real_tokens) AS real, SUM(billed_tokens) AS billed, COUNT(*) AS calls FROM token_ledger WHERE tenant_id = ? AND subject_ref IN (${list.map(() => "?").join(",")}) GROUP BY subject_ref`,
        [tenantId, ...list],
      );
      for (const g of got) out.set(`${tenantId}|${g.subject_ref}`, { real: n(g.real), billed: n(g.billed), calls: n(g.calls) });
    }
  } catch {
    /* a view: the table still shows without tokens */
  }
  return out;
}

export const tokensOf = (m: Map<string, SubjectTokens>, tenantId: number, subjectRef: string): SubjectTokens => m.get(`${tenantId}|${subjectRef}`) ?? EMPTY;

/** tokens of every file read on one VN day (the ledger rows carrying a subject_ref whose time falls in that day), optionally of one tenant / number. */
export async function bizcityDayTokens(q: { day: string; tenantId?: number; accountId?: string }): Promise<SubjectTokens> {
  try {
    const from = new Date(Date.parse(`${q.day}T00:00:00+07:00`));
    if (Number.isNaN(from.getTime())) return EMPTY;
    const to = new Date(from.getTime() + 86_400_000);
    const where = ["subject_ref IS NOT NULL", "occurred_at >= ?", "occurred_at < ?"];
    const args: (string | number)[] = [from.toISOString(), to.toISOString()];
    if (q.tenantId !== undefined) {
      where.push("tenant_id = ?");
      args.push(q.tenantId);
    }
    if (q.accountId) {
      where.push("account_id = ?");
      args.push(q.accountId);
    }
    const r = await getDb().get<{ real: number | string | null; billed: number | string | null; calls: number | string }>(`SELECT SUM(real_tokens) AS real, SUM(billed_tokens) AS billed, COUNT(*) AS calls FROM token_ledger WHERE ${where.join(" AND ")}`, args);
    return r ? { real: n(r.real), billed: n(r.billed), calls: n(r.calls) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** every tenant that has a read in the log (for the tenant filter — labels are added by the route) */
export async function bizcityDocReadTenants(): Promise<number[]> {
  try {
    return (await getDb().all<{ tenant_id: number | string }>("SELECT DISTINCT tenant_id FROM cell_doc_reads ORDER BY tenant_id")).map((r) => Number(r.tenant_id));
  } catch {
    return [];
  }
}
