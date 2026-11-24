import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../../agent/turn-axis.js";

/**
 * PHASE-0.91 R-MEMORY-5-95 M-1 (doc 91 §2) - Guru knowledge is read from the SITE first (`knowledge.search`, 5 s), cached
 * 10 minutes; the cell's local copy only when the site cannot answer; a policy refusal is the answer (no copy). Without
 * an MCP scope nothing changes (local copy, as before).
 */

let dataDir: string;
let client: typeof import("../mcp/hub-mcp-client.js");
let retrieve: typeof import("./retrieve.js");
let knowledge: typeof import("./store.js");
let cache: typeof import("./mcp-cache.js");
let grounding: typeof import("../memory/grounding.js");

const KEY = 12;
const ACC = "120001";
const NB = 801;
const SCOPE = { keyId: KEY, accountId: ACC, principalHash: "guru:public", turnId: "t1" };
const axis = (): TurnAxis =>
  ({ role: "customer", tenantId: KEY, accountId: ACC, traceId: "t1", packsRead: [], modes: [], blocks: ["base"], userHash: "" }) as unknown as TurnAxis;

let calls = 0;
let answer: () => { status: number; body: unknown } = () => ({ status: 500, body: {} });
const fakeFetch = (async () => {
  calls++;
  const a = answer();
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;
const rpc = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result } });
const passages = (text: string) => rpc({ structuredContent: { success: true, data: { passages: [{ citation_id: "src:1#p2", notebook_id: NB, title: "FAQ", content: text, score: { final: 0.8 } }] } } });

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../mcp/hub-mcp-client.js");
  retrieve = await import("./retrieve.js");
  knowledge = await import("./store.js");
  cache = await import("./mcp-cache.js");
  grounding = await import("../memory/grounding.js");
  client.setHubMcpFetchForTest(fakeFetch);
  await knowledge.replaceNotebookChunks(KEY, NB, [{ chunk_id: `${NB}:1`, source_id: 1, source_title: "FAQ", text: "Giao hàng 2 ngày (bản sao).", hash: "", updated_at: "" } as never]);
  await knowledge.markNotebookSynced(KEY, { notebookId: NB, guruRef: "guru:3", title: "FAQ", version: "v1" });
});

beforeEach(() => {
  calls = 0;
  cache.resetKnowledgeMcpCacheForTest();
});

after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("retrieveKnowledge · MCP first (M-1)", () => {
  it("no MCP scope ⇒ local copy, no request (behaviour before M-1)", async () => {
    const r = await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng");
    assert.equal(r.source, "local_copy");
    assert.match(r.hits[0]!.text, /bản sao/);
    assert.equal(calls, 0);
  });

  it("the site answers ⇒ its passages, source mcp, one mcp_calls row; the local copy is not read", async () => {
    answer = () => passages("Giao hàng 2 ngày (website).");
    const ax = axis();
    const r = await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: SCOPE, axis: ax } });
    assert.equal(r.source, "mcp");
    assert.deepEqual(r.hits.map((h) => [h.chunk_id, h.source_title, h.text]), [["src:1#p2", "FAQ", "Giao hàng 2 ngày (website)."]]);
    assert.equal(ax.mcpCalls?.length, 1);
    assert.equal(ax.mcpCalls![0]!.ok, true);
    assert.deepEqual(grounding.groundingOf({ knowledge: { hits: 1, notebooks: {}, retrieve_ms: 0, source: "mcp" }, mcp_calls: ax.mcpCalls }), { grounded: true });
  });

  it("the same question within 10 minutes ⇒ cache, no second request, still grounded", async () => {
    answer = () => passages("Giao hàng 2 ngày (website).");
    await retrieve.retrieveKnowledge(KEY, [NB], "Giao  hàng", { mcp: { scope: SCOPE } });
    const r = await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: SCOPE } });
    assert.equal(r.source, "cache");
    assert.equal(calls, 1);
    assert.deepEqual(grounding.groundingOf({ knowledge: { hits: 1, notebooks: {}, retrieve_ms: 0, source: "cache" } }), { grounded: true });
    assert.ok(cache.knowledgeMcpCacheBytes(KEY) > 0);
    retrieve.invalidateKnowledgeIndex(KEY);
    assert.equal(cache.knowledgeMcpCacheBytes(KEY), 0, "a knowledge change drops the cached answers");
  });

  it("the cache key never mixes principals", async () => {
    answer = () => passages("A");
    await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: SCOPE } });
    await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: { ...SCOPE, principalHash: "ab".repeat(32) } } });
    assert.equal(calls, 2);
  });

  it("the site cannot answer (Hub 504) ⇒ local copy, degraded row, grounded=false mcp_unreachable", async () => {
    answer = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
    const ax = axis();
    const r = await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: SCOPE, axis: ax } });
    assert.equal(r.source, "local_copy");
    assert.match(r.hits[0]!.text, /bản sao/);
    assert.equal(ax.mcpCalls![0]!.degraded, true);
    assert.deepEqual(grounding.groundingOf({ knowledge: { hits: 1, notebooks: {}, retrieve_ms: 0, source: "local_copy" }, mcp_calls: ax.mcpCalls }), { grounded: false, reason: "mcp_unreachable" });
  });

  it("a policy refusal ⇒ no hits and no local copy (source mcp_denied)", async () => {
    answer = () => rpc({ isError: true, structuredContent: { success: false, code: "MCP_SCOPE_DENIED", message: "no" } });
    const ax = axis();
    const r = await retrieve.retrieveKnowledge(KEY, [NB], "giao hàng", { mcp: { scope: SCOPE, axis: ax } });
    assert.equal(r.source, "mcp_denied");
    assert.equal(r.hits.length, 0);
    assert.equal(ax.mcpCalls![0]!.ok, false);
  });

  it("hitsFromSearchData skips passages without text or citation id", () => {
    const hits = retrieve.hitsFromSearchData({ passages: [{ citation_id: "src:1#p1", content: "x", title: "T" }, { content: "no id" }, { citation_id: "src:1#p3", content: "  " }, null] });
    assert.deepEqual(hits.map((h) => h.chunk_id), ["src:1#p1"]);
  });

  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-B4 — public Kho tri thức passages of the Guru (site-gated) join the notebook ones
  it("vault_passages become hits after the notebook passages (≤ 3, empty text skipped)", () => {
    const hits = retrieve.hitsFromSearchData({ passages: [{ citation_id: "src:1#p1", content: "Sổ tay", title: "FAQ", score: 0.1 }], vault_passages: [{ title: "Chính sách đổi trả", folder: "Sản phẩm & dịch vụ", text: "Đổi trong 7 ngày." }, { title: "rỗng", text: "  " }] });
    assert.deepEqual(hits.map((h) => [h.chunk_id, h.source_title, h.notebook_id]), [["src:1#p1", "FAQ", 0], ["kho:1", "Chính sách đổi trả (Kho tri thức · Sản phẩm & dịch vụ)", 0]]);
  });

  it("a Guru with Kho tri thức folders but no notebook still asks the site (vault: true); without the flag nothing is asked", async () => {
    answer = () => rpc({ structuredContent: { success: true, data: { passages: [], vault_passages: [{ title: "Đổi trả", folder: "CSKH", text: "Đổi trong 7 ngày." }] } } });
    const none = await retrieve.retrieveKnowledge(KEY, [], "đổi trả", { mcp: { scope: SCOPE, axis: axis() } });
    assert.equal(calls, 0);
    assert.equal(none.hits.length, 0);
    const r = await retrieve.retrieveKnowledge(KEY, [], "đổi trả", { vault: true, mcp: { scope: SCOPE, axis: axis() } });
    assert.equal(calls, 1);
    assert.equal(r.source, "mcp");
    assert.deepEqual(r.hits.map((h) => h.text), ["Đổi trong 7 ngày."]);
  });
});
