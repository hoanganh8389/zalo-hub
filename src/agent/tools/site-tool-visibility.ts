import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";
import type { TurnRole } from "../turn-role.js";

/**
 * PHASE-0.90 S90-T2 (doc 60, tool tiers) - which site (MCP) tools a turn may SEE, by the additive `_meta.bizcity` keys
 * `tier` / `platform` / `scope` / `roles`. Pure; the agent loop never branches on a platform, this table does.
 *
 *   platform  absent ⇒ every platform (as today). Present ⇒ must contain the turn's platform or "*". A turn whose platform is
 *             unknown ("*") only sees tools that are not tied to a platform.
 *   roles     absent ⇒ no restriction here (the existing mode/role gates still apply). Present ⇒ must contain the turn's role.
 *   scope     absent ⇒ unrestricted for owner/staff. A customer keeps ONLY scope "thread" (fail closed: no scope ⇒ hidden).
 *   tier      carried for the UI/tests; "channel" tools are tied to a platform by their `platform` key.
 */
export type SiteToolVisibility = { role: TurnRole | string | undefined; platform?: string | null };

export function siteToolVisible(d: SiteToolDescriptor, v: SiteToolVisibility): boolean {
  const b = d.bizcity;
  const platform = v.platform || "*";
  if (b.platform?.length && !b.platform.includes("*") && !b.platform.includes(platform)) return false;
  if (b.roles?.length && !b.roles.includes(String(v.role ?? ""))) return false;
  if (v.role === "customer" && b.scope !== "thread") return false;
  return true;
}

export function visibleSiteTools(descriptors: readonly SiteToolDescriptor[], v: SiteToolVisibility): SiteToolDescriptor[] {
  return descriptors.filter((d) => siteToolVisible(d, v));
}
