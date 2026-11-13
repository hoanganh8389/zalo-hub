import { Hono } from "hono";
import { buildToolCatalog } from "../../agent/tools/tool-catalog-export.js";
import { env } from "../../config/env.js";
import type { WpEnv } from "../middleware.js";
import { dropsSummary } from "../../ops/tool-drops-summary.js"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L3

/**
 * PHASE-0.89 S89-C1 - `GET /wp/tools/catalog` (`cell-tool-catalog@1`, doc 10 §2). Cell-wide: service auth only (no
 * `X-BizCity-Key-Id`), nothing of any tenant inside. The Hub builds its plan form "Nhóm 3 - Tool trên cell" from it.
 */
export const toolsCatalogRoutes = new Hono<WpEnv>()
  .get("/tools/catalog", (c) => c.json(buildToolCatalog(env.CELL_ID)))
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L3 — `GET /wp/tools/drops?days=7`: counts only (gate · native tool key · turns) + the tool-fit rate; cell-wide like the catalog, nothing of any tenant inside
  .get("/tools/drops", async (c) => {
    try {
      return c.json(await dropsSummary(Number(c.req.query("days")) || 7));
    } catch {
      return c.json({ error: { code: "drops_unavailable", message: "Chưa đọc được số liệu công cụ bị lọc.", hint: "Thử lại sau ít phút.", help_code: "tool_scope" } }, 500);
    }
  });
