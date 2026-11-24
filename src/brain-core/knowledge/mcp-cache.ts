import { createHash } from "node:crypto";
import type { KnowledgeHit } from "./retrieve.js";

/**
 * PHASE-0.91 R-MEMORY-5-95 M-1 (doc 91 §2, 1-2) - short-lived cache of the site's `knowledge.search` answers, in memory
 * only. It is part of the cell's 5 % working memory: a TTL of 10 minutes and a hard entry ceiling, never written to disk.
 * Key = (tenant, number, principal, notebooks, hash of the folded query) - a customer's and an owner's answers never mix,
 * and the query text itself is never kept as a key.
 */

export const KNOWLEDGE_MCP_CACHE_TTL_MS = 10 * 60_000;
export const KNOWLEDGE_MCP_CACHE_MAX_ENTRIES = 2_000;

type Entry = { at: number; tenantId: number; hits: KnowledgeHit[]; bytes: number };
const cache = new Map<string, Entry>();

export type McpCacheKeyParts = { tenantId: number; accountId: string; principal: string; notebookIds: readonly number[]; query: string; k: number };

export function mcpCacheKey(p: McpCacheKeyParts): string {
  const q = p.query.trim().toLowerCase().replace(/\s+/g, " ");
  const qh = createHash("sha256").update(q).digest("hex").slice(0, 32);
  const nb = [...p.notebookIds].sort((a, b) => a - b).join(",");
  // the principal of an owner turn is already a hash; hash it again so no key ever carries it as is
  const ph = createHash("sha256").update(p.principal).digest("hex").slice(0, 16);
  return `${p.tenantId}|${p.accountId}|${ph}|${nb}|${p.k}|${qh}`;
}

export function getCachedKnowledge(key: string, now = Date.now()): KnowledgeHit[] | null {
  const e = cache.get(key);
  if (!e) return null;
  if (now - e.at >= KNOWLEDGE_MCP_CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return e.hits;
}

export function putCachedKnowledge(key: string, tenantId: number, hits: KnowledgeHit[], now = Date.now()): void {
  cache.delete(key);
  const bytes = hits.reduce((n, h) => n + Buffer.byteLength(h.text) + Buffer.byteLength(h.source_title), 0);
  cache.set(key, { at: now, tenantId, hits, bytes });
  // Map keeps insertion order: drop the oldest first
  while (cache.size > KNOWLEDGE_MCP_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Bytes this cache holds for one tenant (M-8b allocation counts them as cell working memory) */
export function knowledgeMcpCacheBytes(tenantId: number, now = Date.now()): number {
  let n = 0;
  for (const e of cache.values()) if (e.tenantId === tenantId && now - e.at < KNOWLEDGE_MCP_CACHE_TTL_MS) n += e.bytes;
  return n;
}

/** Guru/notebook change announced by the Hub ⇒ drop the tenant's cached answers (or all when absent) */
export function invalidateKnowledgeMcpCache(tenantId?: number): number {
  let n = 0;
  for (const [k, e] of [...cache]) {
    if (tenantId === undefined || e.tenantId === tenantId) {
      cache.delete(k);
      n++;
    }
  }
  return n;
}

export function resetKnowledgeMcpCacheForTest(): void {
  cache.clear();
}
