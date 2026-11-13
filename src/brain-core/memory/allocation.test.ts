import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/** PHASE-0.91 R-MEMORY-5-95 M-8b - estimated cell / client allocation per tenant */
let dataDir: string;
let alloc: typeof import("./allocation.js");

before(async () => {
  dataDir = setupTestEnv();
  alloc = await import("./allocation.js");
  const { getDb, nowIso } = await import("../../db/index.js");
  const { createAccount } = await import("../../config/account-store.js");
  await createAccount({ id: "a7", label: "a7", tenantId: 7 });
  const db = getDb();
  const now = nowIso();
  await db.run("INSERT INTO knowledge_chunks (tenant_id, notebook_id, chunk_id, text, updated_at) VALUES (7, 1, 'c1', ?, ?)", ["x".repeat(400), now]);
  await db.run("INSERT INTO memories (tenant_id, account_id, subject_id, content, learned_in_thread_id, created_at) VALUES (7, 'a7', 's', ?, 't', ?)", ["y".repeat(50), now]);
  await db.run("INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, summary) VALUES (7, 'a7', 't', 0, '', 1, ?)", ["z".repeat(50)]);
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("memory allocation (estimate)", () => {
  it("counts knowledge-like storage of the tenant only", async () => {
    const c = await alloc.cellKnowledgeBytes(7);
    // [2026-10-08 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-9 — + ladder (memory_summaries) vào ước lượng
    assert.deepEqual(c, { chunks: 400, memories: 50, packs: 0, summaries: 50, ladder: 0, mcpCache: 0, total: 500 });
    assert.equal((await alloc.cellKnowledgeBytes(8)).total, 0);
  });

  it("percent vs knowledge.stats, cached 1 h; unknown site ⇒ null", async () => {
    alloc.resetAllocationCache();
    let calls = 0;
    const deps = {
      scope: async () => ({ keyId: 7, accountId: "a7", principalHash: "a".repeat(64), turnId: "t" }),
      call: async () => (calls++, { ok: true as const, result: { structuredContent: { data: { bytes: 5000 } } } }),
      now: () => 1000,
    };
    const a = await alloc.allocationOf(7, deps);
    assert.equal(a.percent, 10);
    assert.equal(a.overGuide, true);
    await alloc.allocationOf(7, deps);
    assert.equal(calls, 1, "site size cached");
    alloc.resetAllocationCache();
    assert.equal((await alloc.allocationOf(7, { scope: async () => null })).percent, null);
    assert.equal(alloc.allocationPercent(10, 0), null);
  });
});
