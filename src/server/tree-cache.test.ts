import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearTreeCache, treeCached } from "./tree-cache.js";

/** PHASE-0.91 SS-E2/SP-E1 - the dashboard tree cache: TTL, per-namespace clear, failed loads not kept */
describe("tree-cache", () => {
  it("serves within TTL, reloads after it, clears by namespace", async () => {
    let n = 0;
    const load = async () => ++n;
    assert.equal(await treeCached("a", "k", 1000, load, 0), 1);
    assert.equal(await treeCached("a", "k", 1000, load, 500), 1);
    assert.equal(await treeCached("a", "k", 1000, load, 1500), 2);
    assert.equal(await treeCached("b", "k", 1000, load, 1500), 3, "namespaces are separate");
    clearTreeCache("a");
    assert.equal(await treeCached("a", "k", 1000, load, 1600), 4);
    assert.equal(await treeCached("b", "k", 1000, load, 1600), 3, "clearing a does not touch b");
  });

  it("a failed load is not cached", async () => {
    let calls = 0;
    await assert.rejects(treeCached("c", "k", 10_000, async () => {
      calls++;
      throw new Error("db");
    }, 0));
    await new Promise((r) => setImmediate(r));
    assert.equal(await treeCached("c", "k", 10_000, async () => (calls++, "ok"), 1), "ok");
    assert.equal(calls, 2);
  });
});
