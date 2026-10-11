// @mcp bizcity-mcp-standard@1 cell-client
import { brainLogger } from "../log.js";
import { hubMcpConfigured, postHubMcp, type HubMcpDeps, type HubMcpResult } from "./hub-mcp-client.js";

const log = brainLogger("mcp-site-tools");

/**
 * PHASE-0.88 L1-1 - the site's tool catalog as seen by ONE owner/staff principal (fixture
 * `mcp/bridge.tools_list.owner.json`): `tools/list` through the Hub pipe, cached 60 s per (key, account, principal),
 * dropped when the Hub announces a change for that number (`/wp/guru/invalidate`, `/wp/packs/invalidate`). A failed
 * listing is remembered for a short time so a dead site does not add a wait to every owner turn; the canonical tools
 * then answer from the packs (degraded) and no dynamic tool is offered.
 *
 * `callSiteTool` = `tools/call` with the R-TAA-5 v1.3 ceilings: 5 s for a read tool (annotations.readOnlyHint), 8 s for
 * a write tool. Stateless; the confirm token of a write lives only in the conversation (Q88-1), never here.
 */

export const SITE_TOOLS_TTL_MS = 60_000;
/** A failed tools/list is retried after this long (not on every turn) */
export const SITE_TOOLS_FAIL_TTL_MS = 15_000;
/** Ceiling of the listing itself - it runs before the model, so it is kept below the 5 s read ceiling */
export const SITE_TOOLS_LIST_TIMEOUT_MS = 3_000;
export const READ_TIMEOUT_MS = 5_000;
export const WRITE_TIMEOUT_MS = 8_000;

export type SiteToolMeta = {
  mode: string;
  scopes: string[];
  confirm: "never" | "always";
  llmAlias: string;
  fallbackPack: string | null;
  /** set on the old name of a renamed tool (L1-4) - the cell never offers those */
  deprecatedAliasOf: string | null;
};

export type SiteToolDescriptor = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  bizcity: SiteToolMeta;
};

export type SiteToolScope = { keyId: number; accountId: string; principalHash: string; turnId: string };

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** One descriptor of `tools/list` → what the cell needs; null when it lacks the 0.88 `_meta.bizcity` block (not offered) */
export function parseSiteToolDescriptor(raw: unknown): SiteToolDescriptor | null {
  const t = obj(raw);
  if (!t) return null;
  const name = str(t.name);
  const b = obj(obj(t._meta)?.bizcity);
  if (!name || !b || !str(b.mode)) return null;
  const ann = obj(t.annotations) ?? {};
  const schema = obj(t.inputSchema) ?? { type: "object", properties: {} };
  return {
    name,
    title: str(t.title) || name,
    description: str(t.description) || str(t.title) || name,
    inputSchema: schema,
    readOnly: ann.readOnlyHint === true,
    destructive: ann.destructiveHint === true,
    bizcity: {
      mode: str(b.mode),
      scopes: Array.isArray(b.scopes) ? b.scopes.filter((s): s is string => typeof s === "string") : [],
      confirm: b.confirm === "always" ? "always" : "never",
      llmAlias: str(b.llm_alias),
      fallbackPack: str(b.fallback_pack) || null,
      deprecatedAliasOf: str(b.deprecated_alias_of) || null,
    },
  };
}

export function parseToolsList(result: Record<string, unknown>): SiteToolDescriptor[] {
  const tools = Array.isArray(result.tools) ? result.tools : [];
  const out: SiteToolDescriptor[] = [];
  for (const raw of tools) {
    const d = parseSiteToolDescriptor(raw);
    if (d && !out.some((x) => x.name === d.name)) out.push(d);
  }
  return out;
}

type CacheEntry = { at: number; ttl: number; tools: SiteToolDescriptor[]; ok: boolean };
const cache = new Map<string, CacheEntry>();
const keyOf = (keyId: number, accountId: string, principalHash: string) => `${keyId}|${accountId}|${principalHash}`;

/** Drop cached listings of one number (or every number of the key when `accountId` is absent). Returns how many. */
export function invalidateSiteTools(keyId: number, accountId?: string): number {
  const prefix = accountId === undefined ? `${keyId}|` : `${keyId}|${accountId}|`;
  let n = 0;
  for (const k of [...cache.keys()]) {
    if (k.startsWith(prefix)) {
      cache.delete(k);
      n++;
    }
  }
  return n;
}

export function resetSiteToolsCacheForTest(): void {
  cache.clear();
}

let rpcId = 0;
const nextId = () => (rpcId = (rpcId + 1) % 1_000_000_000) || 1;

export type ListSiteToolsResult = { ok: boolean; tools: SiteToolDescriptor[]; cached: boolean };

export async function listSiteTools(scope: SiteToolScope, deps: HubMcpDeps = {}, now = Date.now()): Promise<ListSiteToolsResult> {
  const k = keyOf(scope.keyId, scope.accountId, scope.principalHash);
  const hit = cache.get(k);
  if (hit && now - hit.at < hit.ttl) return { ok: hit.ok, tools: hit.tools, cached: true };
  const r = await postHubMcp(
    { jsonrpc: "2.0", id: nextId(), method: "tools/list", params: {} },
    { ...scope, timeoutMs: SITE_TOOLS_LIST_TIMEOUT_MS },
    deps,
  );
  if (!r.ok) {
    cache.set(k, { at: now, ttl: SITE_TOOLS_FAIL_TTL_MS, tools: [], ok: false });
    log.info({ keyId: scope.keyId, kind: r.kind, code: r.code }, "Không lấy được danh sách tool MCP của website - lượt này dùng gói");
    return { ok: false, tools: [], cached: false };
  }
  const tools = parseToolsList(r.result);
  cache.set(k, { at: now, ttl: SITE_TOOLS_TTL_MS, tools, ok: true });
  return { ok: true, tools, cached: false };
}

export type CallSiteToolOptions = { timeoutMs?: number; readOnly?: boolean; seq?: number };

/** `tools/call` with the read/write ceiling; `idempotency_key = turn_id:tool:n` rides in params._meta (L1-1) */
export function callSiteTool(scope: SiteToolScope, name: string, args: Record<string, unknown>, o: CallSiteToolOptions = {}, deps: HubMcpDeps = {}): Promise<HubMcpResult> {
  const timeoutMs = o.timeoutMs ?? (o.readOnly === false ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);
  return postHubMcp(
    {
      jsonrpc: "2.0",
      id: nextId(),
      method: "tools/call",
      params: { name, arguments: args, _meta: { idempotency_key: `${scope.turnId}:${name}:${o.seq ?? 1}` } },
    },
    { ...scope, timeoutMs },
    deps,
  );
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Facts the eligibility rule needs (a TurnAxis fits) */
export type McpTurnFacts = { role: string; tenantId: number; accountId: string; userHash: string; traceId: string };

/**
 * L1-1 / Q88-5 / R-TAA-5 v1.3: MCP only for an owner/staff principal turn (never customer, so never a group - D-TAA-5),
 * never a scheduled turn, only for a tenant number with a well-formed principal, and only when the cell can reach the Hub.
 */
export function mcpEligible(t: McpTurnFacts | undefined, isolated = false): t is McpTurnFacts {
  return !!t && (t.role === "owner" || t.role === "staff") && !isolated && t.tenantId > 0 && t.accountId !== "" && HEX64.test(t.userHash) && hubMcpConfigured();
}

export function siteScopeOf(t: McpTurnFacts): SiteToolScope {
  return { keyId: t.tenantId, accountId: t.accountId, principalHash: t.userHash, turnId: t.traceId };
}
