/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P15 (doc 60 §1) — gom sổ ứng viên để chấm điểm trước khi tìm: L1 từ bản sao (notebook_meta + số đoạn khớp), L2 từ knowledge.list_notebooks (cache 5 phút).
import { readPack, type NotebookMetaItem } from "../brain-core/packs/store.js";
import { callSiteTool, mcpEligible, siteScopeOf } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult } from "./tools/mcp-result.js";
import { countMine } from "./notebook-probe.js";
import type { FocusCandidate } from "./notebook-focus.js";
import type { TurnAxis } from "./turn-axis.js";

export const LIST_CACHE_MS = 5 * 60_000;
// [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P20 — the list runs BEFORE the search on the person's turn: bound it (3 s), remember a failure
// for a minute, and serve a stale list (≤ 60 min) at once while a fresh one loads in the background.
export const LIST_TIMEOUT_MS = 3_000;
export const LIST_FAIL_BACKOFF_MS = 60_000;
export const LIST_STALE_MAX_MS = 60 * 60_000;
const LIST_TOOL = "knowledge.list_notebooks";

type ListRow = { id: number; title: string; description: string; sources: string[]; updatedAt: string; layer: string; topic?: string; summary?: string; tags?: string[] };

/** [2026-10-12 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P31 — notebook card fields of a site row / pack item (empty ones dropped). */
export function cardOf(raw: { topic?: unknown; summary?: unknown; tags?: unknown }): { topic?: string; summary?: string; tags?: string[] } {
  const out: { topic?: string; summary?: string; tags?: string[] } = {};
  const topic = typeof raw.topic === "string" ? raw.topic.trim().slice(0, 80) : "";
  const summary = typeof raw.summary === "string" ? raw.summary.trim().slice(0, 240) : "";
  const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [];
  if (topic) out.topic = topic;
  if (summary) out.summary = summary;
  if (tags.length) out.tags = tags;
  return out;
}
const listCache = new Map<string, { at: number; rows: ListRow[] }>();
const listFailedAt = new Map<string, number>();
const listRefreshing = new Set<string>();

export function resetNotebookCandidateCache(): void {
  listCache.clear();
  listFailedAt.clear();
  listRefreshing.clear();
}

async function fetchSiteNotebooks(axis: TurnAxis): Promise<ListRow[] | null> {
  try {
    const r = interpretMcpResult(
      await callSiteTool(siteScopeOf(axis), LIST_TOOL, { limit: 100, include_counts: false }, { readOnly: true, seq: (axis.mcpCalls?.length ?? 0) + 1, timeoutMs: LIST_TIMEOUT_MS }),
    );
    if (r.kind !== "ok") return null;
    const rows: ListRow[] = [];
    for (const raw of Array.isArray(r.data.notebooks) ? (r.data.notebooks as Record<string, unknown>[]) : []) {
      const layer = typeof raw.layer === "string" ? raw.layer : "";
      const id = Number(raw.notebook_id);
      if (!layer || !Number.isFinite(id) || id <= 0) continue;
      rows.push({
        id,
        title: String(raw.title ?? ""),
        description: String(raw.description ?? ""),
        sources: Array.isArray(raw.source_titles) ? (raw.source_titles as unknown[]).map(String).slice(0, 5) : [],
        updatedAt: String(raw.updated_at ?? ""),
        layer,
        ...cardOf(raw),
      });
    }
    return rows;
  } catch {
    return null;
  }
}

/**
 * The person's notebooks as the SITE lists them for this turn (owner/staff, delegated, layered by S99-P1/P13). Rows
 * without a `layer` come from a site older than 0.99 — they are ignored (we cannot tell another number's notebook from
 * a personal one), so the cell falls back to L1 only until the site is deployed. Never throws.
 */
export async function listSiteNotebooks(axis: TurnAxis, now = Date.now()): Promise<ListRow[]> {
  if (!mcpEligible(axis) || !axis.siteTools?.some((d) => d.name === LIST_TOOL)) return [];
  const key = `${axis.tenantId}|${axis.accountId}|${axis.userHash}`;
  const hit = listCache.get(key);
  if (hit && now - hit.at < LIST_CACHE_MS) return hit.rows;
  // stale but usable: answer now, refresh behind the turn (one refresh at a time)
  if (hit && now - hit.at < LIST_STALE_MAX_MS) {
    if (!listRefreshing.has(key) && now - (listFailedAt.get(key) ?? 0) >= LIST_FAIL_BACKOFF_MS) {
      listRefreshing.add(key);
      void fetchSiteNotebooks(axis)
        .then((rows) => {
          if (rows) listCache.set(key, { at: Date.now(), rows });
          else listFailedAt.set(key, Date.now());
        })
        .finally(() => listRefreshing.delete(key));
    }
    return hit.rows;
  }
  // a minute of silence after a failure: the person's turn must not wait on a site that just timed out
  if (now - (listFailedAt.get(key) ?? 0) < LIST_FAIL_BACKOFF_MS) return hit?.rows ?? [];
  const rows = await fetchSiteNotebooks(axis);
  if (!rows) {
    listFailedAt.set(key, now);
    return hit?.rows ?? [];
  }
  listCache.set(key, { at: now, rows });
  return rows;
}

/**
 * L1 = the number's daily notebooks from the cell copy (title, day, hit count of this question); L2 = the person's own
 * notebooks from the site list. `hints` feed the question options ("3 ghi chú khớp", "12 tài liệu").
 */
export async function mineCandidates(axis: TurnAxis, query: string): Promise<{ cands: FocusCandidate[]; hints: Map<number, string> }> {
  const reader = { role: axis.role, modes: axis.modes, userHash: axis.userHash };
  const [meta, counts, site] = await Promise.all([
    readPack<NotebookMetaItem>(axis.tenantId, axis.accountId, "notebook_meta", reader).catch(() => null),
    countMine(axis, query).catch(() => []),
    listSiteNotebooks(axis),
  ]);
  const hits = new Map(counts.map((c) => [c.notebook_id, c.hits]));
  const byId = new Map<number, FocusCandidate>();
  const hints = new Map<number, string>();
  if (meta && meta.ok) {
    for (const m of meta.items) {
      const card = cardOf(m);
      byId.set(m.notebook_id, { id: m.notebook_id, layer: "L1", title: m.title || `Sổ #${m.notebook_id}`, dayKey: m.day_key || undefined, updatedAt: m.updated_at, hits: hits.get(m.notebook_id) ?? 0, ...card });
      const h = hits.get(m.notebook_id) ?? 0;
      // S99-P31: a daily notebook's option shows WHAT it is about when the card has a topic
      if (h > 0) hints.set(m.notebook_id, card.topic ? `${card.topic} · ${h} ghi chú khớp` : `${h} ghi chú khớp`);
      else if (card.topic) hints.set(m.notebook_id, card.topic);
    }
  }
  for (const r of site) {
    if (r.layer === "l1") {
      const have = byId.get(r.id);
      const card = cardOf(r);
      if (!have) byId.set(r.id, { id: r.id, layer: "L1", title: r.title, updatedAt: r.updatedAt, hits: hits.get(r.id) ?? 0, ...card });
      else if (!have.topic && !have.tags && (card.topic || card.tags)) byId.set(r.id, { ...have, ...card }); // the live list is fresher than the copy
      if (card.topic && !hints.has(r.id)) hints.set(r.id, card.topic);
      continue;
    }
    if (r.layer !== "l2") continue;
    byId.set(r.id, { id: r.id, layer: "L2", title: r.title, description: r.description, sources: r.sources, updatedAt: r.updatedAt, ...cardOf(r) });
    if (r.sources.length) hints.set(r.id, `${r.sources.length} tài liệu`);
  }
  return { cands: [...byId.values()], hints };
}
