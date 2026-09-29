import { Hono } from "hono";
import { getPlatformConfig, platformConfigSchema, putPlatformConfig } from "../../brain-core/platform/config-store.js";
import { createLogger } from "../../shared/logger.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

const log = createLogger("wp-surface");

/**
 * PHASE-0.81 A8.1 - C-2 `PUT/GET /wp/platform/config` (ops console mu-plugin → cell, cell-wide, KHÔNG header tenant).
 * Idempotent theo `version` (≤ bản đang giữ ⇒ `applied:false, reason:"stale"`). Không chứa khoá nào.
 */
export const platformConfigRoutes = new Hono<WpEnv>()
  .put("/platform/config", async (c) => {
    const parsed = platformConfigSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(c, 400, "invalid_platform_config", "Platform config không đúng hợp đồng bizcity-provider-plane/1.0", "Kiểm lại version, purposes và tenant_default_persona.");
    }
    const r = await putPlatformConfig(parsed.data);
    log.info({ event: "platform_config.put", version: parsed.data.version, applied: r.applied }, "wp-surface");
    return c.json(r.applied ? { ok: true, applied: true, version: r.version } : { ok: true, applied: false, reason: "stale", version: r.version });
  })
  .get("/platform/config", (c) => {
    const cfg = getPlatformConfig();
    if (!cfg) return fail(c, 404, "platform_config_missing", "Cell chưa có platform config", "Lưu \"Model theo mục đích\" ở ops console để đẩy xuống cell.");
    return c.json({ ok: true, ...cfg });
  });
