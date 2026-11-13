import { getDb, nowIso, type DbExecutor } from "../db/index.js";
import { intParam } from "../db/sql.js";

/**
 * Nhật ký hành động có hậu quả trên `/wp/*` (01 §5.1: brain ghi, config, xoá
 * tenant, drain). Ghi `request_id` (= `X-BizCity-Request-Id` của Hub) để đối
 * chiếu với audit phía Hub. KHÔNG ghi nội dung tin/prompt/secret (R-DDV-TRACE).
 */

export type AuditEntry = {
  tenantId: number;
  accountId?: string;
  actor?: string;
  action: string;
  detail?: Record<string, unknown> | string;
  requestId?: string;
};

// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — `x` tuỳ chọn: ghi trong giao dịch của người gọi (`withTx` ⇒ `tx`). SQLite chặn getDb() bên trong withTx
// (đợi giao dịch xong ⇒ treo), nên nơi ghi dưới khoá (sổ uy tín rep-ledger.ts) PHẢI truyền `tx`. Mặc định = getDb() như cũ.
export async function audit(entry: AuditEntry, x: DbExecutor = getDb()): Promise<void> {
  const detail = typeof entry.detail === "string" ? entry.detail : JSON.stringify(entry.detail ?? {});
  await x.run(
    "INSERT INTO audit_log (tenant_id, account_id, actor, action, detail, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [entry.tenantId, entry.accountId ?? "", entry.actor ?? "hub", entry.action, detail.slice(0, 4000), entry.requestId ?? "", nowIso()],
  );
}

export async function listAudit(tenantId: number, limit = 100): Promise<
  { id: number; accountId: string; actor: string; action: string; detail: string; requestId: string; createdAt: string }[]
> {
  const rows = await getDb().all<{
    id: number;
    account_id: string;
    actor: string;
    action: string;
    detail: string;
    request_id: string;
    created_at: string;
  }>("SELECT id, account_id, actor, action, detail, request_id, created_at FROM audit_log WHERE tenant_id = ? ORDER BY id DESC LIMIT ?", [
    tenantId,
    intParam(limit, 100),
  ]);
  return rows.map((r) => ({
    id: Number(r.id),
    accountId: r.account_id,
    actor: r.actor,
    action: r.action,
    detail: r.detail,
    requestId: r.request_id,
    createdAt: r.created_at,
  }));
}
