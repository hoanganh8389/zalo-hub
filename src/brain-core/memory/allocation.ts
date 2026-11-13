import { getDb } from "../../db/index.js";
import { listAccountsOfTenant } from "../../config/account-store.js";
import { brainLogger } from "../log.js";
import { knowledgeMcpCacheBytes } from "../knowledge/mcp-cache.js";
import { callSiteTool, type SiteToolScope } from "../mcp/site-tools.js";
import type { HubMcpResult } from "../mcp/hub-mcp-client.js";

const log = brainLogger("memory-allocation");

/**
 * PHASE-0.91 R-MEMORY-5-95 (M-8b, Q91-26) - ESTIMATED allocation of one tenant's knowledge: what the cell keeps vs what the
 * client site holds. Q91-26: "5 %" is an allocation guide, not an exact rule - this number shows the trend on the Memory
 * page and flags a tenant far off the guide; nothing is blocked by it.
 *
 * Cell side counts only knowledge-like storage (never the conversation window, which has its own retention):
 *   knowledge_chunks.text (the C-4 copy, the main violation until M-3) · memories.content · projection_packs.bytes ·
 *   threads.summary.
 * Site side = `knowledge.stats` over MCP (system call with an owner/staff principal of the tenant), cached 1 hour.
 */

/** `mcpCache` = PHASE-0.91 M-1 in-memory cache of site knowledge answers (10 min) - working memory, counted too */
// [2026-10-08 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-9 — + `ladder` = memory_summaries (thang tóm tắt theo tầng, R-M595-2b) vào ước lượng 5 %
export type CellKnowledgeBytes = { chunks: number; memories: number; packs: number; summaries: number; ladder: number; mcpCache: number; total: number };

export async function cellKnowledgeBytes(tenantId: number): Promise<CellKnowledgeBytes> {
  const db = getDb();
  const one = async (sql: string) => Number((await db.get<{ n: number | null }>(sql, [tenantId]))?.n ?? 0);
  const chunks = await one("SELECT COALESCE(SUM(LENGTH(text)), 0) AS n FROM knowledge_chunks WHERE tenant_id = ?");
  const memories = await one("SELECT COALESCE(SUM(LENGTH(content)), 0) AS n FROM memories WHERE tenant_id = ?");
  const packs = await one("SELECT COALESCE(SUM(bytes), 0) AS n FROM projection_packs WHERE tenant_id = ?");
  const summaries = await one("SELECT COALESCE(SUM(LENGTH(summary)), 0) AS n FROM threads WHERE tenant_id = ?");
  const ladder = await one("SELECT COALESCE(SUM(bytes), 0) AS n FROM memory_summaries WHERE tenant_id = ?");
  const mcpCache = knowledgeMcpCacheBytes(tenantId);
  return { chunks, memories, packs, summaries, ladder, mcpCache, total: chunks + memories + packs + summaries + ladder + mcpCache };
}

/** Percent with one decimal; null when the site size is unknown or zero (no ratio to show) */
export function allocationPercent(cellBytes: number, siteBytes: number | null): number | null {
  if (!siteBytes || siteBytes <= 0) return null;
  return Math.round((cellBytes / siteBytes) * 1000) / 10;
}

const SITE_TTL_MS = 3600_000;
const siteCache = new Map<number, { at: number; bytes: number | null }>();

export type AllocationDeps = {
  /** principal scope used for the system call (default: first account of the tenant with an owner-agent principal) */
  scope?: (tenantId: number) => Promise<SiteToolScope | null>;
  call?: (scope: SiteToolScope) => Promise<HubMcpResult>;
  now?: () => number;
};

async function defaultScope(tenantId: number): Promise<SiteToolScope | null> {
  for (const acc of await listAccountsOfTenant(tenantId)) {
    const hash = acc.ownerAgent?.enabled ? acc.ownerAgent.principal?.userHash : undefined;
    if (hash && /^[0-9a-f]{64}$/.test(hash)) return { keyId: tenantId, accountId: acc.id, principalHash: hash, turnId: `alloc-${tenantId}` };
  }
  return null;
}

/** Bytes of knowledge the site holds (MCP knowledge.stats), cached 1 h; null when unknown (no principal, site down) */
export async function siteKnowledgeBytes(tenantId: number, deps: AllocationDeps = {}): Promise<number | null> {
  const now = (deps.now ?? Date.now)();
  const hit = siteCache.get(tenantId);
  if (hit && now - hit.at < SITE_TTL_MS) return hit.bytes;
  let bytes: number | null = null;
  try {
    const scope = await (deps.scope ?? defaultScope)(tenantId);
    if (scope) {
      const r = await (deps.call ?? ((s) => callSiteTool(s, "knowledge.stats", {}, { readOnly: true })))(scope);
      const data = r.ok ? ((r as { result?: { structuredContent?: { data?: { bytes?: unknown } } } }).result?.structuredContent?.data ?? null) : null;
      const n = Number(data?.bytes);
      bytes = Number.isFinite(n) && n >= 0 ? n : null;
    }
  } catch (err) {
    log.warn({ tenantId, err: err instanceof Error ? err.message : String(err) }, "Không lấy được knowledge.stats - tỷ lệ 5/95 tạm để trống");
  }
  siteCache.set(tenantId, { at: now, bytes });
  return bytes;
}

export type Allocation = { tenantId: number; cell: CellKnowledgeBytes; siteBytes: number | null; percent: number | null; overGuide: boolean };

/** Guide of R-M595-3 (an estimate, Q91-26) */
export const ALLOCATION_GUIDE_PERCENT = 5;

export async function allocationOf(tenantId: number, deps: AllocationDeps = {}): Promise<Allocation> {
  const cell = await cellKnowledgeBytes(tenantId);
  const siteBytes = await siteKnowledgeBytes(tenantId, deps);
  const percent = allocationPercent(cell.total, siteBytes);
  return { tenantId, cell, siteBytes, percent, overGuide: percent !== null && percent > ALLOCATION_GUIDE_PERCENT };
}

/** Tests only */
export function resetAllocationCache(): void {
  siteCache.clear();
}
