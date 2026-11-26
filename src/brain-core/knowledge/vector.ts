// @axis twin-agent-axis@1 pack owner_knowledge
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { embedMany } from "ai";
import { getEffectiveLlmSettings } from "../../config/runtime-llm-settings.js";
import { peekSnapshot } from "../entitlement/store.js";
import { brainLogger } from "../log.js";
import { purposeConfig } from "../platform/config-store.js";
import { isOpenAiDirect, openAiModelId, openAiPolicyForm } from "../llm/openai-direct.js";
import { recordSideCallUsage } from "../usage/record.js";

const log = brainLogger("vector");

/**
 * PHASE-0.87 BC-5 wave 3 - vector retrieval AT THE CELL (R-BRAIN-CORE: hot path = RAM + provider; the site never embeds).
 *
 * - Off until ops sets a model for platform purpose `embeddings` (C-2 `purposes.embeddings.primary`): no model ⇒ BM25 only,
 *   nothing is spent. Same endpoint + platform key as the tenant's LLM calls (provider boundary of brain-core).
 * - Vectors live in RAM per (scope key, version). A new version is embedded in the BACKGROUND; until it is ready the
 *   search answers with BM25 (never waits for a full build inside a turn). A failed build is retried after 10 min.
 * - At query time one embed call for the question, capped by `QUERY_TIMEOUT_MS`; timeout/error ⇒ BM25 only.
 * - Tenant > 0: only while its snapshot allows (budget not exhausted). Usage reported as purpose `embeddings` (C-3).
 * - Ranking = reciprocal rank fusion of the BM25 list and the cosine list (no score calibration between the two).
 */

export const QUERY_TIMEOUT_MS = 1_500;
export const BUILD_RETRY_MS = 10 * 60_000;
export const MAX_DOCS = 5_000;
const BATCH = 64;
const RRF_K = 60;

export type Embedder = (texts: string[], who: { tenantId: number; accountId: string }, signal?: AbortSignal) => Promise<number[][]>;

let testEmbedder: Embedder | null | undefined;

/** Test only: force an embedder (or `null` = not configured); `undefined` = back to the real configuration */
export function setEmbedderForTest(e: Embedder | null | undefined): void {
  testEmbedder = e;
  entries.clear();
}

function tenantAllows(tenantId: number): boolean {
  if (tenantId <= 0) return true;
  const s = peekSnapshot(tenantId);
  return !!s && s.allowed && s.budget.state !== "exhausted" && Date.parse(s.expires_at) > Date.now();
}

/** The embedder of this tenant, or null when vectors are off (no model configured / no key / tenant not allowed) */
export function embedderFor(tenantId: number): Embedder | null {
  if (testEmbedder !== undefined) return testEmbedder && tenantAllows(tenantId) ? testEmbedder : null;
  // [2026-10-13 06:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B43 — mục đích của cell là `embedding`; `embeddings` (tên C-2 cũ) vẫn đọc được
  const model = (purposeConfig("embedding")?.primary?.trim() || purposeConfig("embeddings")?.primary?.trim()) ?? "";
  if (!model || !tenantAllows(tenantId)) return null;
  const base = getEffectiveLlmSettings();
  if (base.provider !== "openai-compatible" || !base.apiKey || !base.baseUrl) return null;
  const { baseUrl, apiKey } = base;
  // [2026-11-26 Johnny Chu - Chu Hoàng Anh] OpenAI trực tiếp: id embedding của hãng khác (google/…, qwen/…) OpenAI không có ⇒ tắt vector (rơi về BM25);
  // id `openai/text-embedding-3-small` ⇒ `text-embedding-3-small`.
  const embedModel = isOpenAiDirect(baseUrl) ? (openAiPolicyForm(model) ? openAiModelId(model) : "") : model;
  if (!embedModel) return null;
  return async (texts, who, signal) => {
    const startedAt = Date.now();
    // [2026-10-13 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G5) — "extractor" cho embeddings: SDK bỏ `usage.cost` của nhà cung cấp, nên đọc nó ở chính phản hồi (bản sao) của từng lần gọi. Thiếu cost ⇒ recordLlmUsage định giá theo bảng giá.
    const spent: { usd: number | null } = { usd: null };
    const provider = createOpenAICompatible({
      name: "bizcity-embed",
      baseURL: baseUrl,
      apiKey,
      fetch: async (url, init) => {
        const res = await fetch(url, init);
        try {
          const cost = ((await res.clone().json()) as { usage?: { cost?: unknown } } | null)?.usage?.cost;
          if (typeof cost === "number" && Number.isFinite(cost)) spent.usd = (spent.usd ?? 0) + cost;
        } catch {
          /* chỉ để đo - phản hồi gốc vẫn nguyên */
        }
        return res;
      },
    });
    let r: Awaited<ReturnType<typeof embedMany>>;
    try {
      r = await embedMany({ model: provider.textEmbeddingModel(embedModel), values: texts, maxParallelCalls: 2, abortSignal: signal, maxRetries: 1 });
    } catch (err) {
      // [2026-10-13 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G5) — lỗi không còn im lặng: log + một hàng sổ is_error (mọi tenant, kể cả 0), rồi ném lại như trước (caller rơi về BM25)
      log.warn({ tenantId: who.tenantId, err: err instanceof Error ? err.message : String(err) }, "Embedding thất bại");
      await recordSideCallUsage({ tenantId: who.tenantId, accountId: who.accountId, purpose: "embeddings", model, usage: null, startedAt, isError: true, errorCode: err instanceof Error ? err.name || "error" : "error" });
      throw err;
    }
    // [2026-10-13 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G5) — mọi tenant (kể cả 0) vào sổ cái; chờ ghi xong (không `void`) - recordSideCallUsage không ném
    await recordSideCallUsage({
      tenantId: who.tenantId,
      accountId: who.accountId,
      purpose: "embeddings",
      model,
      usage: { prompt_tokens: r.usage?.tokens ?? 0, completion_tokens: 0, cost_usd: spent.usd, cached_tokens: 0, reasoning_tokens: 0 },
      startedAt,
    });
    return r.embeddings;
  };
}

type Entry = { version: string; ids: string[]; vecs: Float32Array[] | null; building: boolean; failedAt: number };
const entries = new Map<string, Entry>();

export function resetVectorIndexes(): void {
  entries.clear();
}

function unit(v: readonly number[]): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  const d = Math.sqrt(n) || 1;
  return Float32Array.from(v, (x) => x / d);
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

async function build(key: string, e: Entry, docs: readonly { id: string; text: string }[], embed: Embedder, who: { tenantId: number; accountId: string }): Promise<void> {
  try {
    const vecs: Float32Array[] = [];
    for (let i = 0; i < docs.length; i += BATCH) {
      const part = await embed(docs.slice(i, i + BATCH).map((d) => d.text.slice(0, 4000)), who);
      for (const v of part) vecs.push(unit(v));
    }
    if (entries.get(key) === e) e.vecs = vecs;
  } catch (err) {
    e.failedAt = Date.now();
    log.warn({ tenantId: who.tenantId, err: err instanceof Error ? err.message : String(err) }, "Dựng vector lỗi - dùng BM25, thử lại sau");
  } finally {
    e.building = false;
  }
}

/** Is the vector copy of (key, version) ready? Starts a background build when it is not (never awaited). */
export function ensureVectors(key: string, version: string, docs: readonly { id: string; text: string }[], who: { tenantId: number; accountId: string }): boolean {
  const embed = embedderFor(who.tenantId);
  if (!embed || docs.length === 0) return false;
  let e = entries.get(key);
  if (e && e.version === version) {
    if (e.vecs) return true;
    if (e.building || Date.now() - e.failedAt < BUILD_RETRY_MS) return false;
  }
  const capped = docs.slice(0, MAX_DOCS);
  e = { version, ids: capped.map((d) => d.id), vecs: null, building: true, failedAt: 0 };
  entries.set(key, e);
  void build(key, e, capped, embed, who);
  return false;
}

/** Cosine top-k ids for `query`, or null (vectors off / not ready / query embed failed or slow) ⇒ caller keeps BM25 */
export async function vectorRank(
  key: string,
  version: string,
  docs: readonly { id: string; text: string }[],
  query: string,
  who: { tenantId: number; accountId: string },
  k = 20,
): Promise<string[] | null> {
  if (!query.trim() || !ensureVectors(key, version, docs, who)) return null;
  const e = entries.get(key)!;
  const embed = embedderFor(who.tenantId);
  if (!embed || !e.vecs) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), QUERY_TIMEOUT_MS);
  try {
    const [qv] = await Promise.race([
      embed([query.slice(0, 2000)], who, ctl.signal),
      new Promise<never>((_, rej) => ctl.signal.addEventListener("abort", () => rej(new Error("query_embed_timeout")), { once: true })),
    ]);
    if (!qv) return null;
    const q = unit(qv);
    return e.ids
      .map((id, i) => ({ id, s: dot(q, e.vecs![i]!) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, k)
      .map((x) => x.id);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Reciprocal rank fusion: ids in order of Σ 1/(60+rank) over the lists (ties keep the first list's order) */
export function fuseRanks(lists: readonly (readonly string[])[], k: number): { id: string; score: number }[] {
  const score = new Map<string, number>();
  const first = new Map<string, number>();
  lists.forEach((l, li) =>
    l.forEach((id, r) => {
      score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + r + 1));
      if (!first.has(id)) first.set(id, li * 1e6 + r);
    }),
  );
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1] || first.get(a[0])! - first.get(b[0])!)
    .slice(0, k)
    .map(([id, s]) => ({ id, score: s }));
}
