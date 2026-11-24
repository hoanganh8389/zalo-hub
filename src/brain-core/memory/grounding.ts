import type { TurnMeta } from "../trace/turn-meta.js";

/**
 * PHASE-0.91 R-MEMORY-5-95 R-M595-4 (M-8c, Q91-27) - was this turn's answer GROUNDED in a site MCP result?
 *
 * Pure: reads only what the trace already records (knowledge hits, packs read, MCP calls, tool names). A turn that used no
 * knowledge and no business data is not judged (`null`). Otherwise it is grounded when at least one MCP call succeeded;
 * else the reason tells ops what to fix:
 *   no_mcp_call      - knowledge came from the cell's own copy / a pack, no MCP at all (the 5/95 violation to remove, M-1/M-3)
 *   mcp_unreachable  - the site could not answer, the turn fell back to a pack (degraded)
 *   mcp_denied       - the site refused the call (policy, scope)
 * Never content, never ids - this lands in the trace and in the Memory page's "căn cứ MCP" rate.
 */

export type GroundReason = "no_mcp_call" | "mcp_unreachable" | "mcp_denied";
export type Grounding = { grounded: boolean | null; reason?: GroundReason };

/** Cell keys that answer from knowledge or business data (the canonical MCP names are covered by `mcp_calls`) */
const KNOWLEDGE_TOOL_RE = /^(notebook_search|knowledge_|biz_|sales_|order_|crm_|inventory_|booking_)/;

export function groundingOf(meta: Pick<TurnMeta, "knowledge" | "packs_read" | "mcp_calls">, toolsUsed: readonly string[] = []): Grounding {
  const mcp = meta.mcp_calls ?? [];
  const usedKnowledge =
    (meta.knowledge?.hits ?? 0) > 0 || (meta.packs_read?.length ?? 0) > 0 || mcp.length > 0 || toolsUsed.some((t) => KNOWLEDGE_TOOL_RE.test(t));
  if (!usedKnowledge) return { grounded: null };
  if (mcp.some((c) => c.ok && !c.degraded)) return { grounded: true };
  // PHASE-0.91 M-1: knowledge served from the 10-minute cache of an earlier site answer is grounded in the site too
  if (meta.knowledge?.source === "cache" && !mcp.some((c) => c.degraded)) return { grounded: true };
  if (mcp.some((c) => c.degraded)) return { grounded: false, reason: "mcp_unreachable" };
  if (mcp.length > 0) return { grounded: false, reason: "mcp_denied" };
  return { grounded: false, reason: "no_mcp_call" };
}
