// @mcp bizcity-mcp-standard@1 cell-client
import type { TurnRole } from "../../agent/turn-role.js";
import { isAgentRole } from "../../agent/turn-role.js";
import { getBinding, listLocalNotebooks, loadNotebookChunks } from "../knowledge/store.js";
import { brainLogger } from "../log.js";
import type { CatalogItem, CustomerItem } from "../packs/pack-items.js";
import { bizcityCatalogMapForTurn, bizcityCatalogMapGroupDetail, type BizCityCatalogMapGroup } from "../packs/catalog-map.js";
import { isPackKind, readPack, type NotebookMetaItem, type OwnerKnowledgeItem, type PackKind, type PackRefusal, type StoredPack } from "../packs/store.js";
import { postHubMcp, type HubMcpDeps } from "./hub-mcp-client.js";
import { buildResourceUri, guruUriRefOf, parseResourceUri, type ResourceRef } from "./resource-uri.js";
import { mcpEligible, READ_TIMEOUT_MS, siteScopeOf, type McpTurnFacts } from "./site-tools.js";

const log = brainLogger("mcp-resources");

/**
 * PHASE-0.88 L2-5 (doc 20 §1 principles 2/3/5) - `resolveResource(uri, turn)`: read one `bizcity://` resource for the
 * principal of a turn, CACHE FIRST from the cell's own stores (pack = cache of the resource, principle 2):
 *
 *   bizcity://pack/{kind}                    → readPack (same role → mode → user_hash gates as the tools)
 *   bizcity://notebook/{id}                  → pack `notebook_meta` of THIS principal
 *   bizcity://notebook/{id}/passage/{pid}    → pack `owner_knowledge` of THIS principal (chunk `{id}:{pid}`)
 *   bizcity://guru/{ref}/notebook/{id}       → C-4 knowledge store - only the Guru answering this number (R-GP-3)
 *   bizcity://customer/{contact_id}/context  → pack `customers` (per person for a CRM lead/agent, D-TAA-7)
 *   bizcity://product/catalog | /{id}        → pack `catalog` (audience base: customers read it too)
 *   bizcity://product/group/{id}            → pack `catalog_map` (audience base; customer turn: only groups in the Guru scope) — [2026-10-09 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2
 *   bizcity://guru/{ref}                     → no cell cache (profile lives in the bundle) ⇒ MCP only
 *
 * Cache miss ⇒ ONLY for an owner/staff turn (`mcpEligible`) the cell asks the site `resources/read` through the Hub
 * (5 s ceiling, D-MCP-2). A customer turn reads the cache only and NEVER causes a Hub call (principle 5, R-TAA-5 v1.3).
 * A gate refusal (role / mode) is final - it never turns into an MCP attempt. Never logs the uri body, principal or text.
 */

export type ResourceSource = "cache" | "mcp";

export type ResourceRefusal =
  | "invalid_uri"
  /** customer turn asked for an owner/staff resource */
  | "not_owner_turn"
  | "mode_not_allowed"
  /** not in this principal's copy and no MCP for this turn (customer, scheduled, cache-only caller, MCP not configured) */
  | "not_found"
  /** cache miss and the MCP read failed (timeout, Hub/site down) */
  | "unavailable";

export type ResourceOk = { ok: true; uri: string; mimeType: string; text: string; as_of: string; source: ResourceSource };
export type ResourceRead = ResourceOk | { ok: false; uri: string; code: ResourceRefusal };

/**
 * Facts of the turn reading the resource. A `TurnAxis` fits as is; a customer turn without an axis passes
 * `{ role: "customer", modes: [], userHash: "", traceId: "", tenantId, accountId }`.
 */
export type ResourceTurn = McpTurnFacts & {
  role: TurnRole;
  modes: readonly string[];
  /** Guru answering this number (`guru:12`) - the only Guru whose notebooks the turn may read */
  guruRef?: string | null;
  /** scheduled turn: cache only (no MCP) */
  isolated?: boolean;
  /** evidence collectors of a TurnAxis (optional) */
  packsRead?: { kind: string; version: string; as_of: string }[];
  mcpCalls?: { tool: string; ms: number; ok: boolean; degraded: boolean }[];
  /** [2026-10-09 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2b — phạm vi danh mục Woo của Guru (lượt khách); [] / vắng = mọi nhóm */
  productCatIds?: readonly number[];
};

type Miss = { miss: true };
type Refused = { refused: ResourceRefusal };
type CacheOutcome = ResourceOk | Miss | Refused;

const JSON_MIME = "application/json";
const MD_MIME = "text/markdown";
const MISS: Miss = { miss: true };

const ok = (uri: string, mimeType: string, text: string, as_of: string): ResourceOk => ({ ok: true, uri, mimeType, text, as_of, source: "cache" });

function noteRead(turn: ResourceTurn, pack: StoredPack): void {
  if (!turn.packsRead) return;
  if (!turn.packsRead.some((x) => x.kind === pack.kind && x.version === pack.version)) turn.packsRead.push({ kind: pack.kind, version: pack.version, as_of: pack.asOf });
}

/** readPack refusal → outcome: gates are final, a missing/foreign copy is a miss (the site filters by principal) */
function packRefusal(code: PackRefusal): CacheOutcome {
  if (code === "not_owner_turn" || code === "mode_not_allowed") return { refused: code };
  return MISS;
}

async function pack<T>(turn: ResourceTurn, kind: PackKind): Promise<{ pack: StoredPack; items: T[] } | CacheOutcome> {
  const r = await readPack<T>(turn.tenantId, turn.accountId, kind, { role: turn.role, modes: turn.modes, userHash: turn.userHash });
  if (!r.ok) return packRefusal(r.code);
  noteRead(turn, r.pack);
  return { pack: r.pack, items: r.items };
}

const isOutcome = (v: unknown): v is CacheOutcome => !!v && typeof v === "object" && ("miss" in v || "refused" in v || "ok" in v);

/** Cache read of one parsed ref. Pure over the stores; never calls the network. */
async function fromCache(ref: ResourceRef, uri: string, turn: ResourceTurn): Promise<CacheOutcome> {
  switch (ref.type) {
    case "pack": {
      if (!isPackKind(ref.kind)) return MISS; // kind of a later wave: the site may know it
      const p = await pack<unknown>(turn, ref.kind);
      if (isOutcome(p)) return p;
      return ok(uri, JSON_MIME, JSON.stringify({ kind: ref.kind, version: p.pack.version, as_of: p.pack.asOf, items: p.items }), p.pack.asOf);
    }
    case "notebook": {
      const p = await pack<NotebookMetaItem>(turn, "notebook_meta");
      if (isOutcome(p)) return p;
      const m = p.items.find((x) => x.notebook_id === ref.notebookId);
      if (!m) return MISS;
      const asOf = m.updated_at || p.pack.asOf;
      // Same shape as the site's resources/read (fixture `read.result`)
      return ok(uri, JSON_MIME, JSON.stringify({ id: m.notebook_id, title: m.title, day_key: m.day_key, sources: m.source_count, as_of: asOf }), asOf);
    }
    case "passage": {
      const p = await pack<OwnerKnowledgeItem>(turn, "owner_knowledge");
      if (isOutcome(p)) return p;
      const id = `${ref.notebookId}:${ref.passageId}`;
      const c = p.items.find((x) => x.chunk_id === id && x.notebook_id === ref.notebookId);
      if (!c) return MISS;
      return ok(uri, MD_MIME, c.text, c.updated_at || p.pack.asOf);
    }
    case "customer_context": {
      const p = await pack<CustomerItem>(turn, "customers");
      if (isOutcome(p)) return p;
      const c = p.items.find((x) => x.contact_ref === String(ref.contactId));
      if (!c) return MISS;
      return ok(uri, JSON_MIME, JSON.stringify({ ...c, as_of: p.pack.asOf }), p.pack.asOf);
    }
    case "product_catalog":
    case "product": {
      const p = await pack<CatalogItem>(turn, "catalog");
      if (isOutcome(p)) return p;
      if (ref.type === "product_catalog") return ok(uri, JSON_MIME, JSON.stringify({ version: p.pack.version, as_of: p.pack.asOf, items: p.items }), p.pack.asOf);
      const item = p.items.find((x) => x.id === ref.productId);
      return item ? ok(uri, JSON_MIME, JSON.stringify({ ...item, as_of: p.pack.asOf }), p.pack.asOf) : MISS;
    }
    case "product_group": {
      // [2026-10-09 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2/F2b — chi tiết một nhóm từ bản cell; lượt khách chỉ thấy nhóm trong phạm vi Guru (+ con cháu)
      const p = await pack<BizCityCatalogMapGroup>(turn, "catalog_map");
      if (isOutcome(p)) return p;
      const groups = isAgentRole(turn.role) ? p.items : bizcityCatalogMapForTurn(p.items, turn.productCatIds);
      const g = bizcityCatalogMapGroupDetail(groups, ref.groupId);
      return g ? ok(uri, JSON_MIME, JSON.stringify({ ...g, as_of: p.pack.asOf }), p.pack.asOf) : MISS;
    }
    case "guru_notebook": {
      // R-GP-3: only the Guru answering this number; any other ref is "not found" for this turn (never listed, never read)
      if (guruUriRefOf(turn.guruRef) !== ref.ref || turn.tenantId <= 0) return { refused: "not_found" };
      const b = await getBinding(turn.tenantId, turn.guruRef!);
      if (!b || !b.notebookIds.includes(ref.notebookId)) return { refused: "not_found" };
      const nb = (await listLocalNotebooks(turn.tenantId)).find((n) => n.notebookId === ref.notebookId);
      if (!nb) return MISS;
      const chunks = await loadNotebookChunks(turn.tenantId, ref.notebookId);
      const body = chunks.map((c) => `## ${c.source_title || "Tài liệu"}\n\n${c.text.trim()}`).join("\n\n");
      return ok(uri, MD_MIME, nb.title ? `# ${nb.title}\n\n${body}` : body, nb.syncedAt);
    }
    case "guru":
      // Profile + instruction: owner/staff only, no cell cache to serve from
      return isAgentRole(turn.role) ? MISS : { refused: "not_owner_turn" };
  }
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

let rpcId = 0;
const nextId = () => (rpcId = (rpcId + 1) % 1_000_000_000) || 1;

/** `resources/read` through the Hub pipe (owner/staff only - the caller checked `mcpEligible`) */
async function fromMcp(uri: string, turn: ResourceTurn, deps: HubMcpDeps): Promise<ResourceRead> {
  const t0 = Date.now();
  const r = await postHubMcp({ jsonrpc: "2.0", id: nextId(), method: "resources/read", params: { uri } }, { ...siteScopeOf(turn), timeoutMs: READ_TIMEOUT_MS }, deps);
  const ms = Date.now() - t0;
  if (!r.ok) {
    turn.mcpCalls?.push({ tool: "resources/read", ms, ok: false, degraded: false });
    // -32002 = Resource not found (fixture read_denied): also what another user's notebook looks like - no leak either way
    const notFound = r.code === "jsonrpc_-32002";
    log.info({ kind: r.kind, code: r.code }, "Đọc resource qua MCP không thành");
    return { ok: false, uri, code: notFound ? "not_found" : "unavailable" };
  }
  const contents = Array.isArray(r.result.contents) ? r.result.contents : [];
  const first = contents.map(obj).find((c) => c && typeof c.text === "string");
  turn.mcpCalls?.push({ tool: "resources/read", ms, ok: !!first, degraded: false });
  if (!first) return { ok: false, uri, code: "not_found" };
  const text = first.text as string;
  let asOf = typeof obj(first.annotations)?.lastModified === "string" ? (obj(first.annotations)!.lastModified as string) : "";
  if (!asOf && (first.mimeType === JSON_MIME || first.mimeType === undefined)) {
    try {
      const j = obj(JSON.parse(text));
      if (typeof j?.as_of === "string") asOf = j.as_of;
    } catch {
      /* text not JSON - as_of stays unknown */
    }
  }
  return { ok: true, uri, mimeType: typeof first.mimeType === "string" ? first.mimeType : JSON_MIME, text, as_of: asOf, source: "mcp" };
}

export type ResolveOptions = {
  /** never fall back to MCP even on an owner/staff turn (e.g. product_lookup: catalog cache only) */
  cacheOnly?: boolean;
  deps?: HubMcpDeps;
};

export async function resolveResource(uri: string, turn: ResourceTurn, opts: ResolveOptions = {}): Promise<ResourceRead> {
  const ref = parseResourceUri(uri);
  if (!ref) return { ok: false, uri: String(uri).slice(0, 200), code: "invalid_uri" };
  const canonical = buildResourceUri(ref);
  if (turn.tenantId <= 0 || !turn.accountId) return { ok: false, uri: canonical, code: "not_found" };
  const c = await fromCache(ref, canonical, turn);
  if ("ok" in c) return c;
  if ("refused" in c) return { ok: false, uri: canonical, code: c.refused };
  // Cache miss: MCP only for an owner/staff principal turn that may speak MCP. Customer ⇒ never a Hub call.
  if (opts.cacheOnly || !mcpEligible(turn, turn.isolated === true)) return { ok: false, uri: canonical, code: "not_found" };
  return fromMcp(canonical, turn, opts.deps ?? {});
}
