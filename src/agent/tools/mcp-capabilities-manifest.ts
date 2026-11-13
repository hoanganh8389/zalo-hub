// @mcp bizcity-mcp-standard@1 cell-client
import type { AccountConfig } from "../../config/account-store.js";
import type { AgentMode } from "../../config/owner-agent-block.js";
import { CELL_SYSTEM_MCP_TOOLS, peekSiteTools, siteListState } from "../../brain-core/mcp/site-tools.js";
import { siteModeAllowed, siteToolSuperseded } from "./site-tool-definitions.js";
import { ownerModeAllowedForTenant } from "./tenant-tool-policy.js";

/**
 * PHASE-0.88 L3-3 (fixture `mcp/capabilities.manifest.json`, contract bizcity-mcp-capabilities@1.0.0) - what the agent of
 * ONE number can use, computed in the cell from what it already holds (no route, no table, never a site call):
 *   - principals: the bundle's owner_agent principal + staff[] with ≥ 1 mode (same rule as resolveTurnRole)
 *   - plan_denied_modes: modes the C-1 snapshot gates off (`owner_agent.<mode>`, decideOwnerMode)
 *   - tools: canonical names of the principal's LAST cached tools/list, filtered by the same mode/plan gate as the turn
 *     (null ⇒ never listed for this principal, or the last listing failed)
 *   - site: how the number's site answered tools/list lately (null fields ⇒ never listed)
 * Principals are identified by role + the first 8 hex of user_hash only - never a UID or the full hash.
 * Served as `mcp` of GET /wp/brain/overview: an ARRAY with one entry per number (the route is per key and lists every
 * number of the tenant, or one with ?account_id).
 */

export const MCP_CAPABILITIES_CONTRACT = "bizcity-mcp-capabilities@1.0.0";

/** fixture `mode_labels_vi` - the words of "Agent dùng được: …" */
export const MODE_LABELS_VI: Record<AgentMode, string> = {
  notebook: "Sổ ghi chú",
  sales: "Doanh số",
  orders: "Đơn hàng",
  customers: "Khách hàng",
  stock: "Tồn kho",
  astro_self: "Lá số",
  deep_analysis: "Phân tích sâu",
  booking: "Lịch hẹn",
  automation: "Tự động hoá",
  channel: "Kênh khách", // PHASE-0.90 Q90-9
  content: "Dựng trang web", // [2026-10-16 10:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B5
  site_admin: "Giao diện website", // [2026-10-17 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 W4
};

export type McpManifestPrincipal = {
  role: "owner" | "staff";
  principal_ref: string;
  modes: AgentMode[];
  plan_denied_modes: AgentMode[];
  tools: string[] | null;
  labels_vi: string[];
};

export type McpManifest = {
  contract: typeof MCP_CAPABILITIES_CONTRACT;
  account_id: string;
  site: { reachable: boolean | null; last_list_at: string | null; last_error_code: string | null; tools: number | null };
  principals: McpManifestPrincipal[];
  as_of: string;
};

const iso = (ms: number) => new Date(ms).toISOString();

function principalEntry(keyId: number, accountId: string, role: "owner" | "staff", userHash: string, modes: AgentMode[]): McpManifestPrincipal {
  const denied = modes.filter((m) => !ownerModeAllowedForTenant(m, keyId));
  const allowed = modes.filter((m) => !denied.includes(m));
  const listed = peekSiteTools(keyId, accountId, userHash);
  const axis = { role, modes, capture: { files: false, remember: false } };
  const tools =
    listed && listed.ok
      ? listed.tools.filter((d) => !d.bizcity.deprecatedAliasOf && !CELL_SYSTEM_MCP_TOOLS.has(d.name) && !siteToolSuperseded(d.name) && siteModeAllowed(d.bizcity.mode, axis, keyId)).map((d) => d.name)
      : null;
  return {
    role,
    principal_ref: userHash.toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 8),
    modes: [...modes],
    plan_denied_modes: denied,
    tools,
    labels_vi: allowed.map((m) => MODE_LABELS_VI[m] ?? m),
  };
}

export function mcpManifestForAccount(keyId: number, acc: Pick<AccountConfig, "id" | "ownerAgent">, now = Date.now()): McpManifest {
  const oa = acc.ownerAgent;
  const principals: McpManifestPrincipal[] = [];
  if (oa?.enabled) {
    if (oa.principal) principals.push(principalEntry(keyId, acc.id, "owner", oa.principal.userHash, oa.principal.modes));
    for (const s of oa.staff ?? []) if (s.modes.length > 0) principals.push(principalEntry(keyId, acc.id, "staff", s.userHash, s.modes));
  }
  const st = siteListState(keyId, acc.id);
  return {
    contract: MCP_CAPABILITIES_CONTRACT,
    account_id: acc.id,
    site: st
      ? { reachable: st.reachable, last_list_at: iso(st.lastListAt), last_error_code: st.lastErrorCode, tools: st.tools }
      : { reachable: null, last_list_at: null, last_error_code: null, tools: null },
    principals,
    as_of: iso(now),
  };
}
