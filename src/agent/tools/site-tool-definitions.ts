// @mcp bizcity-mcp-standard@1 cell-client
import { jsonSchema, tool } from "ai";
import { callSiteTool, listSiteTools, mcpEligible, siteScopeOf, type SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";
import { brainLogger } from "../../brain-core/log.js";
import { recordMcpCall, type TurnAxis } from "../turn-axis.js";
import { isAgentRole } from "../turn-role.js";
import { interpretMcpResult, mcpResultText } from "./mcp-result.js";
import { CANONICAL_MCP_TOOLS } from "./owner-tools/mcp-first.js";
import { ownerModeAllowedForTenant } from "./tenant-tool-policy.js";
import type { ToolAxisScope } from "../turn-axis.js";
import type { ToolContext, ToolDefinition } from "./tool-catalog-types.js";
import { ketQuaLoi } from "./tool-failure-result.js";

const log = brainLogger("mcp-site-tools");

/**
 * PHASE-0.88 L1-1 (Q88-5, Q88-6) - the site's MCP tools as cell `ToolDefinition`s, built per turn from `axis.siteTools`
 * (the principal's own `tools/list`). Only owner/staff turns ever carry `siteTools` (customers never trigger an MCP
 * request); each definition still goes through every gate of `listAvailableTools` (agent/account switches, tenant plan
 * capability) plus its own: role owner|staff, `_meta.bizcity.mode` ∈ the principal's modes (`*business` = any business
 * mode) and not excluded by the plan (`owner_agent.<mode>`), never in scheduled turns.
 *
 * Not offered: the canonical tools of Q88-5 (the cell keys `biz_*` / `notebook_search` call them MCP-first), an old
 * name kept for one version (`deprecated_alias_of`), and any key that collides with a cell-native tool.
 */

/** `*business` of `_meta.bizcity.mode` (staff.notify) = any of these modes */
export const BUSINESS_MODES = ["sales", "orders", "customers", "stock", "booking", "automation"] as const;

const KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CANONICAL_NAMES = new Set<string>(Object.values(CANONICAL_MCP_TOOLS));
const CANONICAL_KEYS = new Set<string>(Object.keys(CANONICAL_MCP_TOOLS));

/** LLM key of a site tool (D-MCP-1): `_meta.bizcity.llm_alias`, else the dotted name with `_` */
export function siteToolKey(d: SiteToolDescriptor): string {
  return d.bizcity.llmAlias || d.name.replace(/\./g, "_");
}

export function siteModeAllowed(mode: string, axis: ToolAxisScope | undefined, tenantId: number): boolean {
  if (!axis || !isAgentRole(axis.role)) return false;
  const modes = axis.modes as readonly string[];
  if (mode === "*business") return BUSINESS_MODES.some((m) => modes.includes(m) && ownerModeAllowedForTenant(m, tenantId));
  return modes.includes(mode) && ownerModeAllowedForTenant(mode, tenantId);
}

/**
 * Provider-safe copy of a site inputSchema (see tool-schema-provider-compat.test.ts): object root with `properties`,
 * no `$schema`, array `items` always an object; a confirm=always tool always accepts `confirm_token`.
 */
export function siteInputSchema(d: SiteToolDescriptor): Record<string, unknown> {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(clean);
    if (!v || typeof v !== "object") return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === "$schema" || k === "$id") continue;
      out[k] = k === "items" && Array.isArray(x) ? clean(x[0] ?? {}) : clean(x);
    }
    return out;
  };
  const root = clean(d.inputSchema) as Record<string, unknown>;
  const props = root.properties && typeof root.properties === "object" && !Array.isArray(root.properties) ? { ...(root.properties as Record<string, unknown>) } : {};
  if (d.bizcity.confirm === "always" && !props.confirm_token) {
    props.confirm_token = { type: "string", description: "Mã xác nhận từ bản xem trước - chỉ gửi khi người dùng đã đồng ý" };
  }
  return { ...root, type: "object", properties: props };
}

function descriptionOf(d: SiteToolDescriptor): string {
  const base = d.description.slice(0, 900);
  return d.bizcity.confirm === "always"
    ? `${base} (Công cụ ghi cần xác nhận: lần gọi đầu chỉ trả bản xem trước + confirm_token; chỉ gọi lại kèm confirm_token sau khi người dùng đồng ý.)`
    : base;
}

/** Turn one site descriptor into a ToolDefinition (null when the cell must not offer it) */
export function siteToolDefinition(d: SiteToolDescriptor, nativeKeys: ReadonlySet<string>): ToolDefinition | null {
  const key = siteToolKey(d);
  if (!KEY_RE.test(key) || CANONICAL_NAMES.has(d.name) || CANONICAL_KEYS.has(key) || d.bizcity.deprecatedAliasOf || nativeKeys.has(key)) return null;
  const mode = d.bizcity.mode;
  return {
    key,
    label: d.title,
    description: d.description.slice(0, 200),
    group: d.readOnly ? "read" : "action",
    runsInScheduledTurn: false,
    turnAvailable: (t) => siteModeAllowed(mode, t.axis, t.tenantId),
    build: (ctx: ToolContext) =>
      tool({
        description: descriptionOf(d),
        inputSchema: jsonSchema<Record<string, unknown>>(siteInputSchema(d) as Parameters<typeof jsonSchema>[0]),
        execute: async (input: Record<string, unknown>) => {
          const axis = ctx.axis;
          // Belt and braces: the schema never has this tool on a customer/scheduled turn
          if (!mcpEligible(axis, ctx.isolated)) return ketQuaLoi("not_owner_turn: chỉ chủ/nhân sự (nhắn riêng cho số này) mới dùng được công cụ của website.");
          const t0 = Date.now();
          const r = await callSiteTool(siteScopeOf(axis), d.name, input ?? {}, { readOnly: d.readOnly, seq: ((axis as TurnAxis).mcpCalls?.length ?? 0) + 1 });
          recordMcpCall(axis as TurnAxis, { tool: d.name, ms: Date.now() - t0, ok: interpretMcpResult(r).kind === "ok", degraded: false });
          return mcpResultText(key, d.title, d.readOnly, r);
        },
      }),
  };
}

export function siteToolDefinitions(tools: readonly SiteToolDescriptor[] | undefined, nativeKeys: ReadonlySet<string>): ToolDefinition[] {
  const out: ToolDefinition[] = [];
  for (const d of tools ?? []) {
    const def = siteToolDefinition(d, nativeKeys);
    if (def && !out.some((x) => x.key === def.key)) out.push(def);
  }
  return out;
}

/**
 * Start of an owner/staff turn (agent-loop): list the principal's site tools once (cached 60 s) and keep them on the
 * axis for the schema, the persona and the canonical tools. Customer / scheduled / non-tenant turns: no request at all.
 * Never throws - a failed listing leaves the turn on the pack path.
 */
export async function attachSiteTools(axis: TurnAxis | undefined, isolated = false): Promise<void> {
  if (!mcpEligible(axis, isolated)) return;
  try {
    const r = await listSiteTools(siteScopeOf(axis));
    axis!.siteTools = r.tools;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Lấy tool MCP của website lỗi - lượt này dùng gói");
  }
}

/** Some action (write) site tool is in this turn's tool set - gates the L1-10 persona rule */
export function hasActionSiteTool(defs: readonly ToolDefinition[], siteTools: readonly SiteToolDescriptor[] | undefined): boolean {
  if (!siteTools?.length) return false;
  const actionKeys = new Set(siteTools.filter((d) => !d.readOnly).map(siteToolKey));
  return defs.some((d) => actionKeys.has(d.key) && d.group === "action");
}
