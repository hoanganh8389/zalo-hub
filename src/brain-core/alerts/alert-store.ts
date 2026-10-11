import { getDb, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import type { AlertDraft } from "./rules.js";

/**
 * CRUD tối thiểu cho `tenant_alerts` (migration 013, PHASE-0.85 §Z6). `evaluator.ts` là caller duy
 * nhất ghi; route `/wp/brain/alerts` chỉ đọc. `id` là khoá TỰ NHIÊN (không autoincrement) - UPSERT
 * theo đúng `id` là cách "một điều kiện chỉ có MỘT dòng mỗi ngày" mà không cần bảng đếm riêng.
 */

export type AlertRow = {
  id: string;
  tenantId: number;
  code: string;
  severity: string;
  scope: Record<string, unknown>;
  since: string;
  resolvedAt: string | null;
};

/** `cell:<key_id>:<code>:<scope>:<day>` - `scope` rỗng dùng "_" để không để trống giữa hai dấu `:` */
export function alertId(tenantId: number, code: string, scope: string, day: string): string {
  return `cell:${tenantId}:${code}:${scope || "_"}:${day}`;
}

/** Mở cảnh báo (nếu chưa có dòng nào với đúng `id` này) - dòng đã tồn tại thì GIỮ NGUYÊN `since` gốc. */
export async function openAlert(id: string, tenantId: number, draft: AlertDraft, at: string = nowIso()): Promise<void> {
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "tenant_alerts",
        insert: ["id", "tenant_id", "code", "severity", "scope_json", "since", "resolved_at"],
        conflict: ["id"],
        // KHÔNG đè `since`/`resolved_at` khi dòng đã tồn tại - dòng đang mở giữ nguyên mốc mở lần đầu;
        // dòng ĐÃ ĐÓNG (khớp đúng id vì id gồm cả ngày) mà điều kiện bật lại thì mở lại (resolved_at về NULL).
        update: { severity: "EXCLUDED.severity", scope_json: "EXCLUDED.scope_json", resolved_at: "NULL" },
      },
      db.dialect,
    ),
    [id, tenantId, draft.code, draft.severity, JSON.stringify(draft.scope), at, null],
  );
}

/** Đóng cảnh báo đang mở (không đóng lại dòng đã đóng - vô hại nhưng khỏi ghi thừa) */
export async function closeAlert(id: string, at: string = nowIso()): Promise<void> {
  await getDb().run("UPDATE tenant_alerts SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL", [at, id]);
}

/** Cảnh báo còn mở + đã đóng trong N ngày gần đây, cho route `/wp/brain/alerts` (C85-6) */
export async function listAlerts(tenantId: number, sinceIso: string): Promise<AlertRow[]> {
  const rows = await getDb().all<{
    id: string;
    tenant_id: number;
    code: string;
    severity: string;
    scope_json: string;
    since: string;
    resolved_at: string | null;
  }>(
    "SELECT id, tenant_id, code, severity, scope_json, since, resolved_at FROM tenant_alerts WHERE tenant_id = ? AND since >= ? ORDER BY since DESC",
    [tenantId, sinceIso],
  );
  return rows.map((r) => ({
    id: r.id,
    tenantId: Number(r.tenant_id),
    code: r.code,
    severity: r.severity,
    scope: safeJson(r.scope_json),
    since: r.since,
    resolvedAt: r.resolved_at,
  }));
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
