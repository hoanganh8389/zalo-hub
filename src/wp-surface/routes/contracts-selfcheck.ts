import { Hono } from "hono";
import { cachedCatalogSelfCheck } from "../../contracts/catalog-selfcheck.js";
import type { WpEnv } from "../middleware.js";

/** `GET /wp/contracts/selfcheck` - the cell's own contract check (service auth only, cell-wide, no tenant data); cached 60 s. */
export const contractsSelfcheckRoutes = new Hono<WpEnv>().get("/contracts/selfcheck", (c) => c.json(cachedCatalogSelfCheck()));
