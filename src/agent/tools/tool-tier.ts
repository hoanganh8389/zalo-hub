import type { ToolDefinition, ToolTier } from "./tool-catalog-types.js";

/**
 * PHASE-0.90 S90-T2 (doc 60, tool tiers) - pure readers of the tier metadata of a cell tool definition. No behaviour hangs
 * on them yet: the agent loop never branches on a platform (acceptance T-T3); the Zalo tools are still kept off other
 * surfaces by the port (`platform: "zalo"` ⇒ needs `port.zalo`).
 *
 *   tier       "cell"    brain tool, works on any channel
 *              "channel" needs the platform's own port (derived: a tool that declares `platform` is "channel")
 *   platforms  where it may appear; ["*"] = anywhere
 */
type TierFields = Pick<ToolDefinition, "tier" | "platform" | "platforms">;

export function toolTierOf(def: TierFields): ToolTier {
  return def.tier ?? (def.platform ? "channel" : "cell");
}

export function toolPlatformsOf(def: TierFields): string[] {
  if (def.platforms?.length) return [...def.platforms];
  return def.platform ? [def.platform] : ["*"];
}
