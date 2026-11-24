// @axis twin-agent-axis@1 seam SEAM-2
import { Bm25Index } from "../brain-core/knowledge/bm25.js";
import { retrieveKnowledge } from "../brain-core/knowledge/retrieve.js";
import { listLocalNotebooks } from "../brain-core/knowledge/store.js";
import { readPack, type NotebookMetaItem, type OwnerKnowledgeItem } from "../brain-core/packs/store.js";
import type { TurnAxis } from "./turn-axis.js";
import { isAgentRole } from "./turn-role.js";

/**
 * PHASE-0.89 S89-Q1/Q2 (doc 44) - after a fast answer, a CHEAP look at which notebooks hold passages matching the question,
 * so the web UI can offer "Tra trong sổ X (9 đoạn)" / "Phân tích chuyên sâu" buttons. No model call, no passage text out:
 * names, ids and counts only (R-CID-11). Owner/staff: their own daily notebooks (`owner_knowledge`, mode `notebook`) +
 * the shop's Guru notebooks; customers: the shop's only. A probe slower than its budget returns nothing.
 */

export type TurnSuggestion =
  | { kind: "notebook"; scope: "mine" | "shop"; notebook_id: number; label: string; hits: number; ask: string }
  | { kind: "deep"; label: string; ask: string };

export const PROBE_MIN_HITS = 2;
export const PROBE_MAX_NOTEBOOKS = 3;
export const PROBE_BUDGET_MS = 150;
const PROBE_K = 50;

export type Count = { scope: "mine" | "shop"; notebook_id: number; label: string; hits: number };

const ownerIndexes = new Map<string, { version: string; index: Bm25Index; nb: Map<string, number> }>();

export function resetProbeIndexes(): void {
  ownerIndexes.clear();
}

// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P15 — exported: notebook_search scores L1 notebooks with the same per-notebook hit counts
export async function countMine(axis: TurnAxis, query: string): Promise<Count[]> {
  if (!isAgentRole(axis.role) || !axis.modes.includes("notebook") || !axis.accountId) return [];
  const reader = { role: axis.role, modes: axis.modes, userHash: axis.userHash };
  const r = await readPack<OwnerKnowledgeItem>(axis.tenantId, axis.accountId, "owner_knowledge", reader);
  if (!r.ok || r.items.length === 0) return [];
  const key = `${axis.tenantId}|${axis.accountId}|${r.pack.userHash}`;
  let e = ownerIndexes.get(key);
  if (!e || e.version !== r.pack.version) {
    e = {
      version: r.pack.version,
      index: new Bm25Index(r.items.map((c) => ({ id: c.chunk_id, text: c.text, title: c.source_title }))),
      nb: new Map(r.items.map((c) => [c.chunk_id, c.notebook_id])),
    };
    ownerIndexes.set(key, e);
  }
  const by = new Map<number, number>();
  for (const h of e.index.search(query, PROBE_K)) {
    const nb = e.nb.get(h.id);
    if (nb !== undefined && h.score > 0) by.set(nb, (by.get(nb) ?? 0) + 1);
  }
  if (by.size === 0) return [];
  const titles = new Map<number, string>();
  const meta = await readPack<NotebookMetaItem>(axis.tenantId, axis.accountId, "notebook_meta", reader);
  if (meta.ok) for (const m of meta.items) titles.set(m.notebook_id, m.title);
  return [...by].map(([notebook_id, hits]) => ({ scope: "mine" as const, notebook_id, hits, label: titles.get(notebook_id) || `Sổ #${notebook_id}` }));
}

// PHASE-0.99 S99-P16 (F9) — exported: a customer turn narrows the Guru notebooks to the best 3 with these counts
export async function countShop(axis: TurnAxis, query: string): Promise<Count[]> {
  const ids = axis.guruNotebookIds ?? [];
  if (ids.length === 0 || axis.tenantId <= 0) return [];
  const r = await retrieveKnowledge(axis.tenantId, ids, query, { k: PROBE_K, maxChars: 1_000_000, accountId: axis.accountId });
  if (r.hits.length === 0) return [];
  const by = new Map<number, number>();
  for (const h of r.hits) by.set(h.notebook_id, (by.get(h.notebook_id) ?? 0) + 1);
  const titles = new Map((await listLocalNotebooks(axis.tenantId)).map((n) => [n.notebookId, n.title]));
  return [...by].map(([notebook_id, hits]) => ({ scope: "shop" as const, notebook_id, hits, label: titles.get(notebook_id) || r.notebooks[String(notebook_id)] || `Tài liệu #${notebook_id}` }));
}

/**
 * Pure: counts ⇒ at most PROBE_MAX_NOTEBOOKS buttons (most hits first, ≥ PROBE_MIN_HITS, never the notebook the person is
 * already asking in) + one "deep" button for an owner allowed `deep_analysis` when ≥ 2 of their own notebooks match.
 */
export function suggestionsOf(counts: Count[], question: string, axis: Pick<TurnAxis, "role" | "modes" | "focusNotebookId">): TurnSuggestion[] {
  const kept = counts
    .filter((c) => c.hits >= PROBE_MIN_HITS && c.notebook_id !== axis.focusNotebookId)
    .sort((a, b) => b.hits - a.hits || a.notebook_id - b.notebook_id)
    .slice(0, PROBE_MAX_NOTEBOOKS);
  const q = question.trim();
  const out: TurnSuggestion[] = kept.map((c) => ({
    kind: "notebook",
    scope: c.scope,
    notebook_id: c.notebook_id,
    label: c.label,
    hits: c.hits,
    // mine: the client re-asks with focus_notebook_id (S89-B5 pins the search); shop has no focus, so the ask names the document
    ask: c.scope === "mine" ? q : `Tra trong tài liệu "${c.label}": ${q}`,
  }));
  const mineMatched = counts.filter((c) => c.scope === "mine" && c.hits >= PROBE_MIN_HITS).length;
  if (axis.role === "owner" && axis.modes.includes("deep_analysis") && mineMatched >= 2) {
    out.push({ kind: "deep", label: "Phân tích chuyên sâu", ask: `Phân tích chuyên sâu trong sổ ghi chú: ${q}` });
  }
  return out;
}

/** Never throws, never slower than `budgetMs` (a late probe is dropped, the answer is already out). */
export async function probeNotebooks(axis: TurnAxis, question: string, budgetMs = PROBE_BUDGET_MS): Promise<TurnSuggestion[]> {
  const q = question.trim();
  if (!q) return [];
  const work = Promise.all([countMine(axis, q).catch(() => [] as Count[]), countShop(axis, q).catch(() => [] as Count[])]).then(([m, s]) =>
    suggestionsOf([...m, ...s], q, axis),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<TurnSuggestion[]>((resolve) => {
    timer = setTimeout(() => resolve([]), budgetMs);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
