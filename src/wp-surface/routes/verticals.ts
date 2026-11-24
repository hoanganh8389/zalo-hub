// @axis twin-agent-axis@1 mode vertical
import { Hono } from "hono";
import { VERTICALS } from "../../agent/verticals/registry.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.89 S89-B1 - `GET /wp/twin-agent/verticals`: the picker list (brain-vertical@1) for the site's Ask Brain / Twin GPT.
 * Hub → cell only (tenant route). Names and rules only: no instruction text, no domain list (the recipe stays in the cell).
 * The site shows the entries whose `roles` include the user's role; the cell enforces the same gate on every turn, so a
 * hidden entry is a convenience, never the protection.
 */
export const verticalsRoutes = new Hono<WpEnv>().get("/twin-agent/verticals", (c) =>
  c.json({
    ok: true,
    contract: "brain-vertical@1",
    verticals: VERTICALS.map((v) => ({
      id: v.id,
      label: v.label,
      roles: v.roles,
      tools: v.allow.length,
      restricted_sources: Boolean(v.search?.domains?.length),
      disclaimer: Boolean(v.disclaimer),
    })),
  }),
);
