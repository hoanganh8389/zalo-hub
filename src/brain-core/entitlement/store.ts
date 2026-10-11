import { getDb, nowIso } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import { brainLogger } from "../log.js";
import type { SnapshotDenyReason, TenantSnapshot } from "./schema.js";
import { hydrateSpend, resetSpend } from "./spend-counter.js";

const log = brainLogger("entitlement");

/**
 * A2.2 - bản snapshot C-1 mỗi tenant (`tenant_entitlements`). Hub là owner (R-PROVIDER-FLOW): cell chỉ giữ bản mới nhất
 * theo `updated_at`, không bao giờ sửa. Đọc qua cache RAM 30 s; `peekSnapshot` (đồng bộ) cho chỗ không await được
 * (`resolveLanguageModel`) - cổng `evaluate()` chạy trước mỗi lượt nên cache luôn được làm tươi trước khi peek.
 */

export const SNAPSHOT_CACHE_MS = 30_000;

type Held = { snapshot: TenantSnapshot; appliedAt: string };
const cache = new Map<number, { held: Held | null; at: number }>();

function ms(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

type Row = { body: string; applied_at: string };

async function readRow(tenantId: number): Promise<Held | null> {
  const row = await getDb().get<Row>("SELECT body, applied_at FROM tenant_entitlements WHERE tenant_id = ?", [tenantId]);
  if (!row) return null;
  try {
    return { snapshot: JSON.parse(row.body) as TenantSnapshot, appliedAt: row.applied_at };
  } catch {
    log.error({ tenantId }, "Snapshot trong DB hỏng JSON - coi như không có (tenant im lặng tới khi Hub đẩy lại)");
    return null;
  }
}

/** Nhận snapshot từ Hub. `updated_at` ≤ bản đang giữ ⇒ `stale`, idempotent (Hub đẩy lại vô hại). */
export async function putSnapshot(snapshot: TenantSnapshot, now = Date.now()): Promise<{ applied: boolean; reason?: "stale" }> {
  const tenantId = snapshot.key_id;
  const current = await readRow(tenantId);
  if (current && ms(snapshot.updated_at) <= ms(current.snapshot.updated_at)) {
    cache.set(tenantId, { held: current, at: now });
    return { applied: false, reason: "stale" };
  }
  const appliedAt = nowIso();
  const db = getDb();
  await db.run(
    upsertSql(
      {
        table: "tenant_entitlements",
        insert: ["tenant_id", "body", "allowed", "updated_at", "expires_at", "applied_at"],
        conflict: ["tenant_id"],
        update: {
          body: "EXCLUDED.body",
          allowed: "EXCLUDED.allowed",
          updated_at: "EXCLUDED.updated_at",
          expires_at: "EXCLUDED.expires_at",
          applied_at: "EXCLUDED.applied_at",
        },
      },
      db.dialect,
    ),
    [tenantId, JSON.stringify(snapshot), snapshot.allowed ? 1 : 0, snapshot.updated_at, snapshot.expires_at, appliedAt],
  );
  cache.set(tenantId, { held: { snapshot, appliedAt }, at: now });
  resetSpend(tenantId, snapshot.updated_at);
  log.info(
    { tenantId, allowed: snapshot.allowed, reason: snapshot.reason || undefined, budget: snapshot.budget.state, expiresAt: snapshot.expires_at },
    "Đã nhận snapshot quyền của tenant",
  );
  return { applied: true };
}

/** Bản đang giữ + lúc áp. Cache 30 s; hết hạn cache thì đọc DB. */
export async function getSnapshotRecord(tenantId: number, now = Date.now()): Promise<Held | null> {
  if (tenantId <= 0) return null;
  const hit = cache.get(tenantId);
  if (hit && now - hit.at < SNAPSHOT_CACHE_MS) return hit.held;
  const held = await readRow(tenantId);
  cache.set(tenantId, { held, at: now });
  return held;
}

export async function getSnapshot(tenantId: number, now = Date.now()): Promise<TenantSnapshot | null> {
  return (await getSnapshotRecord(tenantId, now))?.snapshot ?? null;
}

/** Đọc đồng bộ bản đã cache (bất kể tuổi). null = chưa từng đọc hoặc không có. */
export function peekSnapshot(tenantId: number): TenantSnapshot | null {
  return cache.get(tenantId)?.held?.snapshot ?? null;
}

export async function deleteSnapshot(tenantId: number, now = Date.now()): Promise<boolean> {
  const r = await getDb().run("DELETE FROM tenant_entitlements WHERE tenant_id = ?", [tenantId]);
  cache.set(tenantId, { held: null, at: now });
  if (r.changes > 0) log.warn({ tenantId }, "Snapshot của tenant đã bị xoá - mọi lượt tenant im lặng");
  return r.changes > 0;
}

export async function countSnapshots(): Promise<number> {
  const row = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM tenant_entitlements");
  return Number(row?.n ?? 0);
}

export type EvaluateResult = { ok: true; snapshot: TenantSnapshot } | { ok: false; reason: SnapshotDenyReason; snapshot?: TenantSnapshot };

/** Lý do từ chối thuần từ một snapshot (không đọc DB) - dùng chung cho cổng và cho test */
export function denyReasonOf(snapshot: TenantSnapshot | null, nowMs: number, spentUsd = 0): SnapshotDenyReason | null {
  if (!snapshot) return "snapshot_missing";
  if (nowMs > ms(snapshot.expires_at)) return "snapshot_expired";
  if (!snapshot.allowed) return snapshot.reason?.trim() || "entitlement_denied";
  if (snapshot.budget.state === "exhausted") return "budget_exhausted";
  const remaining = snapshot.budget.remaining_usd;
  if (typeof remaining === "number" && spentUsd > 0 && spentUsd >= remaining) return "budget_exhausted";
  return null;
}

/**
 * Cổng C-1 (R-PF-7, R-BC-4): tenant > 0 được gọi model khi và chỉ khi có snapshot còn hạn, `allowed`, ngân sách chưa
 * cạn (kể cả phần cell tự tiêu từ lúc nhận snapshot - A2.5). Tenant 0 (cell-local) không qua cổng này.
 */
export async function evaluate(tenantId: number, now = Date.now()): Promise<EvaluateResult> {
  const snapshot = await getSnapshot(tenantId, now);
  // PHASE-0.85 §Z3: nạp chi tiêu bền TRƯỚC khi tính - `evaluate()` chạy đầu mỗi lượt nên cache RAM
  // đã ấm sẵn cho `spentSince()` đồng bộ ở tenant-tool-policy.ts sau đó (đúng nếp `peekSnapshot`).
  const spent = snapshot ? await hydrateSpend(tenantId, snapshot.updated_at) : 0;
  const reason = denyReasonOf(snapshot, now, spent);
  if (reason) return snapshot ? { ok: false, reason, snapshot } : { ok: false, reason };
  return { ok: true, snapshot: snapshot! };
}

/** Chỉ cho test */
export function resetSnapshotCache(): void {
  cache.clear();
}
