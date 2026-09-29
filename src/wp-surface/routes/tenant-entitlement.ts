import { Hono, type Context } from "hono";
import { deleteSnapshot, getSnapshotRecord, putSnapshot } from "../../brain-core/entitlement/store.js";
import { tenantSnapshotSchema } from "../../brain-core/entitlement/schema.js";
import { audit } from "../../tenant/audit-log.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";

/**
 * PHASE-0.81 A2.3 - C-1 `PUT/GET/DELETE /wp/tenants/:key/entitlement` (Hub → cell, loopback). Dưới `requireService` +
 * `requireTenant`; `X-BizCity-Key-Id` phải bằng `:key` (403 `tenant_mismatch`), thân sai hợp đồng ⇒ 400 `invalid_snapshot`.
 * PUT idempotent theo `updated_at` (cũ/bằng ⇒ `applied:false, reason:"stale"`). DELETE ⇒ tenant im lặng.
 */
function keyMatches(c: Context<WpEnv>): boolean {
  return c.req.param("key") === String(c.get("tenant").keyId);
}

export const tenantEntitlementRoutes = new Hono<WpEnv>()
  .put("/tenants/:key/entitlement", async (c) => {
    if (!keyMatches(c)) return fail(c, 403, "tenant_mismatch", "X-BizCity-Key-Id khác key trong đường dẫn", "Hub phải gửi đúng key_id của snapshot trong cả header và path.");
    const raw = await c.req.json().catch(() => null);
    const parsed = tenantSnapshotSchema.safeParse(raw);
    if (!parsed.success || parsed.data.key_id !== c.get("tenant").keyId) {
      return fail(c, 400, "invalid_snapshot", "Snapshot không đúng hợp đồng bizcity-provider-plane/1.0", "Kiểm lại các trường bắt buộc của C-1 và key_id trong thân.");
    }
    const r = await putSnapshot(parsed.data);
    logWp(c, "entitlement.put", { applied: r.applied, allowed: parsed.data.allowed, budget: parsed.data.budget.state });
    if (r.applied) {
      await audit({
        tenantId: parsed.data.key_id,
        actor: "hub",
        action: "entitlement.put",
        detail: { allowed: parsed.data.allowed, reason: parsed.data.reason, tier: parsed.data.tier, budget: parsed.data.budget.state, expires_at: parsed.data.expires_at },
        requestId: c.get("tenant").requestId,
      });
      return c.json({ ok: true, applied: true, updated_at: parsed.data.updated_at });
    }
    return c.json({ ok: true, applied: false, reason: r.reason ?? "stale" });
  })
  .get("/tenants/:key/entitlement", async (c) => {
    if (!keyMatches(c)) return fail(c, 403, "tenant_mismatch", "X-BizCity-Key-Id khác key trong đường dẫn");
    const keyId = c.get("tenant").keyId;
    const held = await getSnapshotRecord(keyId, 0);
    if (!held) return fail(c, 404, "snapshot_missing", "Cell chưa có snapshot quyền của key này", "Bấm \"Đồng bộ key\" ở Console của Hub để đẩy snapshot.");
    return c.json({ ok: true, key_id: keyId, applied_at: held.appliedAt, snapshot: held.snapshot });
  })
  .delete("/tenants/:key/entitlement", async (c) => {
    if (!keyMatches(c)) return fail(c, 403, "tenant_mismatch", "X-BizCity-Key-Id khác key trong đường dẫn");
    const keyId = c.get("tenant").keyId;
    const deleted = await deleteSnapshot(keyId);
    if (deleted) await audit({ tenantId: keyId, actor: "hub", action: "entitlement.delete", detail: {}, requestId: c.get("tenant").requestId });
    return c.json({ ok: true, deleted });
  });
