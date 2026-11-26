// @mcp bizcity-mcp-standard@1 cell-client
import { callSiteTool, mcpEligible, siteScopeOf, type SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import { recordMcpCall, type SiteToolsListing, type ToolAxisScope, type TurnAxis } from "../../turn-axis.js";
import { interpretMcpResult, isMcpPolicyCode, mcpDataText, needsConfirmationText, policyRefusalText, toolErrorText, toolUnavailableText } from "../mcp-result.js";
import { laKetQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";

/**
 * PHASE-0.88 Q88-5 / L1-5 - the cell keys the model already knows stay the LLM aliases of the canonical MCP tools.
 * On an owner/staff turn the tool asks the site first (5 s ceiling). Customer turns never get here (these tools are
 * owner-block tools) and `mcpEligible` refuses them anyway. Each attempt is one `mcp_calls` row of the trace.
 *
 * R-MCP-OAUTH-ID §0b.5 / R-TAA-5 v1.4 - packs are only the cache + fallback of the site, never a way around its policy:
 *   - the site could not answer (Hub 429/502/504/413, network, timeout, JSON-RPC transport error, listing failed)
 *     ⇒ the projection-pack path that existed before, with the `degraded` line;
 *   - the site answered with a policy refusal (`MCP_POLICY_CODES`, e.g. MCP_ROLE_GROUP_DENIED) ⇒ the refusal in
 *     Vietnamese with the site's hint, NO pack read; any other tool-level error ⇒ that error, no pack either;
 *   - the site's listing for this principal succeeded but lacks the canonical tool ⇒ not available to this person
 *     (the registry hides the cell key, see `canonicalHidden`; a call anyway is refused, no pack).
 */
export const CANONICAL_MCP_TOOLS = {
  biz_sales: "sales.summary",
  biz_orders: "order.status",
  biz_customer_find: "crm.customer.lookup",
  biz_stock: "inventory.check",
  notebook_search: "knowledge.search",
} as const;

export type CanonicalKey = keyof typeof CANONICAL_MCP_TOOLS;

type ListingFacts = Partial<Pick<ToolAxisScope, "siteTools" | "siteToolsListing">>;

/**
 * State of this turn's tools/list. Set by `attachSiteTools`; when absent, a non-empty `siteTools` can only come from a
 * successful listing (⇒ ok), anything else is "never listed" (⇒ treated like failed: packs serve).
 */
export function siteListingOf(axis: ListingFacts | undefined): SiteToolsListing | null {
  if (!axis) return null;
  if (axis.siteToolsListing) return axis.siteToolsListing;
  return axis.siteTools?.length ? { state: "ok" } : null;
}

/** Schema gate: the site listed this person's tools and the canonical tool of `key` is not among them */
export function canonicalHidden(axis: ListingFacts | undefined, key: CanonicalKey): boolean {
  if (siteListingOf(axis)?.state !== "ok") return false;
  const name = CANONICAL_MCP_TOOLS[key];
  return !axis!.siteTools?.some((d) => d.name === name);
}

/** The site descriptor of a canonical tool when this turn may call it over MCP; null ⇒ not advertised / not eligible */
export function advertisedSiteTool(axis: TurnAxis | undefined, key: CanonicalKey): SiteToolDescriptor | null {
  if (!mcpEligible(axis)) return null;
  const name = CANONICAL_MCP_TOOLS[key];
  return axis!.siteTools?.find((d) => d.name === name) ?? null;
}

/** Keep only the arguments the site schema declares (none declared ⇒ all), dropping undefined */
export function argsForSchema(schema: Record<string, unknown>, args: Record<string, unknown>): Record<string, unknown> {
  const props = schema.properties && typeof schema.properties === "object" ? Object.keys(schema.properties as object) : null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    if (props && !props.includes(k)) continue;
    out[k] = v;
  }
  return out;
}

export type McpFirstOptions = {
  axis: TurnAxis | undefined;
  key: CanonicalKey;
  /** arguments for the site tool (filtered by its inputSchema) */
  args: Record<string, unknown>;
  /** Vietnamese label of the result header */
  title: string;
  /** pack kind of the fallback - its as_of goes into the degraded line */
  packKind: string;
  /** the pre-0.88 pack path, unchanged - only run when the site could not answer */
  fallback: () => Promise<string | KetQuaLoiTool>;
  /** [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P7 — what the copy cannot cover, said with the degraded line */
  degradedNote?: string;
  /** [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P20 — read ceiling of THIS call (Hub/relay cap it at 8 s); default READ_TIMEOUT_MS */
  timeoutMs?: number;
  /** [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — reshape the site's data before the model reads it (order / compact lines); absent ⇒ the data as sent */
  shape?: (data: Record<string, unknown>) => Record<string, unknown>;
};

export async function mcpFirst(o: McpFirstOptions): Promise<string | KetQuaLoiTool> {
  const name = CANONICAL_MCP_TOOLS[o.key];
  // Whatever the eligibility now: a listing state only ever comes from the site (customers never carry one)
  const listing = siteListingOf(o.axis);
  // The site refused this principal on tools/list (policy code) ⇒ no pack
  if (listing?.state === "denied") return policyRefusalText({ code: listing.code ?? "MCP_SCOPE_DENIED", hint: listing.hint });
  // The site listed this person's tools without this one ⇒ not theirs (the schema normally hides the key)
  if (canonicalHidden(o.axis, o.key)) return toolUnavailableText(name);
  const desc = advertisedSiteTool(o.axis, o.key);
  // Customer/old paths (readPack still refuses them), or the listing failed / never ran ⇒ the pack path as before
  if (!desc) return o.fallback();
  const axis = o.axis!;
  const t0 = Date.now();
  const r = await callSiteTool(siteScopeOf(axis), desc.name, argsForSchema(desc.inputSchema, o.args), {
    readOnly: true,
    seq: (axis.mcpCalls?.length ?? 0) + 1,
    ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
  });
  const ms = Date.now() - t0;
  const out = interpretMcpResult(r);
  if (out.kind === "ok") {
    recordMcpCall(axis, { tool: desc.name, ms, ok: true, degraded: false });
    // A read tool never asks for confirmation; if a site ever does, the model still gets the same instruction
    return out.data.status === "needs_confirmation" ? needsConfirmationText(o.key, out.data) : mcpDataText(o.title, o.shape ? o.shape(out.data) : out.data);
  }
  // The site answered: a policy refusal or any other tool-level error is the answer - never the pack
  // ... except a retryable non-policy error (fixture bridge.tools_call.sales_summary fallback.when isError_retryable):
  // the site said it could not serve right now, which is "could not answer"
  if (out.kind === "tool_error" && !(out.retryable === true && !isMcpPolicyCode(out.code))) {
    recordMcpCall(axis, { tool: desc.name, ms, ok: false, degraded: false });
    return isMcpPolicyCode(out.code) ? policyRefusalText(out) : toolErrorText(out);
  }
  if (out.kind === "fail" && isMcpPolicyCode(out.code)) {
    recordMcpCall(axis, { tool: desc.name, ms, ok: false, degraded: false });
    return policyRefusalText(out);
  }
  // The site could not answer (Hub refusal, network, timeout, JSON-RPC transport) ⇒ the cell copy, said plainly
  recordMcpCall(axis, { tool: desc.name, ms, ok: false, degraded: true });
  const fb = await o.fallback();
  if (laKetQuaLoi(fb)) return fb;
  const asOf = [...axis.packsRead].reverse().find((p) => p.kind === o.packKind)?.as_of || "không rõ";
  const why = out.kind === "tool_error" ? `website tạm chưa phục vụ được (${out.code})` : out.timeout ? "website chưa trả lời kịp" : "chưa kết nối được website";
  // PHASE-0.99 S99-P7 — the copy has this number's notebooks only, so say what could not be searched
  return `Lưu ý (degraded): ${why} - số liệu từ bản sao lúc ${asOf}, có thể chưa có thay đổi mới nhất. Nói rõ điều này khi trả lời.${o.degradedNote ? ` ${o.degradedNote}` : ""}\n${fb}`;
}
