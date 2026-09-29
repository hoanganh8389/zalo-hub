import { Hono } from "hono";
import { providersHealth } from "../../brain-core/platform/providers-health.js";
import type { WpEnv } from "../middleware.js";

/** PHASE-0.81 A8.3 - C-6 `GET /wp/providers/health` (cell-wide, chỉ cần cell secret). Không bao giờ trả khoá thật. */
export const providersHealthRoutes = new Hono<WpEnv>().get("/providers/health", async (c) => c.json(await providersHealth()));
