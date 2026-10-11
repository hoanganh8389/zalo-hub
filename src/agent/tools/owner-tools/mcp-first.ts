// @mcp bizcity-mcp-standard@1 cell-client
import { callSiteTool, mcpEligible, siteScopeOf, type SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import { recordMcpCall, type TurnAxis } from "../../turn-axis.js";
import { interpretMcpResult, mcpDataText, needsConfirmationText } from "../mcp-result.js";
import { laKetQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";

/**
 * PHASE-0.88 Q88-5 / L1-5 - the cell keys the model already knows stay the LLM aliases of the canonical MCP tools.
 * On an owner/staff turn whose site advertises the canonical tool for THIS principal (tools/list, `axis.siteTools`), the
 * tool asks the site first (5 s ceiling); any failure, refusal or timeout falls back to the projection-pack path that
 * existed before, and the text says the numbers come from the copy (`degraded`). Customer turns never get here (these
 * tools are owner-block tools) and `mcpEligible` refuses them anyway. Each attempt is one `mcp_calls` row of the trace.
 */
export const CANONICAL_MCP_TOOLS = {
  biz_sales: "sales.summary",
  biz_orders: "order.status",
  biz_customer_find: "crm.customer.lookup",
  biz_stock: "inventory.check",
  notebook_search: "knowledge.search",
} as const;

export type CanonicalKey = keyof typeof CANONICAL_MCP_TOOLS;

/** The site descriptor of a canonical tool when this turn may call it over MCP; null ⇒ pack path only */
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
  /** the pre-0.88 pack path, unchanged */
  fallback: () => Promise<string | KetQuaLoiTool>;
};

export async function mcpFirst(o: McpFirstOptions): Promise<string | KetQuaLoiTool> {
  const desc = advertisedSiteTool(o.axis, o.key);
  if (!desc) return o.fallback();
  const axis = o.axis!;
  const t0 = Date.now();
  const r = await callSiteTool(siteScopeOf(axis), desc.name, argsForSchema(desc.inputSchema, o.args), {
    readOnly: true,
    seq: (axis.mcpCalls?.length ?? 0) + 1,
  });
  const ms = Date.now() - t0;
  const out = interpretMcpResult(r);
  if (out.kind === "ok") {
    recordMcpCall(axis, { tool: desc.name, ms, ok: true, degraded: false });
    // A read tool never asks for confirmation; if a site ever does, the model still gets the same instruction
    return out.data.status === "needs_confirmation" ? needsConfirmationText(o.key, out.data) : mcpDataText(o.title, out.data);
  }
  recordMcpCall(axis, { tool: desc.name, ms, ok: false, degraded: true });
  const fb = await o.fallback();
  if (laKetQuaLoi(fb)) return fb;
  const asOf = [...axis.packsRead].reverse().find((p) => p.kind === o.packKind)?.as_of || "không rõ";
  const why = out.kind === "fail" ? (out.timeout ? "website chưa trả lời kịp" : "chưa kết nối được website") : `website báo ${out.code}`;
  return `Lưu ý (degraded): ${why} - số liệu từ bản sao lúc ${asOf}, có thể chưa có thay đổi mới nhất. Nói rõ điều này khi trả lời.\n${fb}`;
}
