import { Hono } from "hono";
import { audit } from "../../tenant/audit-log.js";
import { applyConfigBundle, configBundleSchema } from "../config-bundle.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/** `PUT /wp/config` - nhận config_bundle, trả `{ok, version_applied, ignored[], warnings[]}` (01 §5.5) */
export const configRoutes = new Hono<WpEnv>().put("/config", async (c) => {
  const t = c.get("tenant");
  const parsed = configBundleSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return fail(c, 400, "invalid_bundle", "config_bundle không hợp lệ", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 500));
  }
  try {
    const result = await applyConfigBundle(t.keyId, parsed.data);
    if (!result.ok) return fail(c, 400, "invalid_bundle", result.warnings.join("; "));
    await audit({
      tenantId: t.keyId,
      action: "config.apply",
      detail: { version: result.version_applied, agents: result.applied.agents.length, accounts: result.applied.accounts.length, ignored: result.ignored.length },
      requestId: t.requestId,
    });
    return c.json({ ok: true, version_applied: result.version_applied, ignored: result.ignored, warnings: result.warnings, applied: result.applied });
  } catch (err) {
    return fail(c, 500, "config_apply_failed", err instanceof Error ? err.message.slice(0, 200) : "apply failed");
  }
});
