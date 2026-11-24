import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 D136-26 (S136-S3) — Quản gia for owner / staff 1-1, the number's Guru for everybody else;
 * owner-agent-block@1.7 `guru_ref` survives bundle → stored JSON → read back.
 *
 * MUTATION CHECK (private mirror only): drop `turn.isGroup` from the gate ⇒ the group test goes red; drop the tenant check ⇒ the
 * other-tenant test goes red; drop `...guruRefField(v.guruRef)` in parseOwnerAgentJson ⇒ the round-trip test goes red.
 */
let dataDir: string;
let og: typeof import("./owner-guru.js");
let oab: typeof import("../config/owner-agent-block.js");

before(async () => {
  dataDir = setupTestEnv({});
  og = await import("./owner-guru.js");
  oab = await import("../config/owner-agent-block.js");
});
after(() => cleanupTestEnv(dataDir));

const block = (guruRef?: string) => ({ enabled: true, principal: null, capture: { files: true, remember: true }, ownerKnowledgeRef: "", staff: [], ...(guruRef ? { guruRef } : {}) });
const acc = (guruRef?: string, tenantId = 7) => ({ tenantId, ownerAgent: block(guruRef) });
const agents = new Map<string, { tenantId: number }>([["t7:guru:42", { tenantId: 7 }], ["t7:guru:43", { tenantId: 9 }]]);
const deps = {
  getAgent: (async (id: string) => (agents.get(id) ?? null)) as never,
  ensureTenantGuruAgent: (async (k: number, g: number) => `t${k}:guru:${g}:made`) as never,
};

describe("ownerGuruAgentIdOf", () => {
  it("owner and staff 1-1 ⇒ the Quản gia agent", async () => {
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:42"), { role: "owner", isGroup: false, skip: false }, deps), "t7:guru:42");
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:42"), { role: "staff", isGroup: false, skip: false }, deps), "t7:guru:42");
  });
  it("customer, group, scheduled / step turn ⇒ null (the number's Guru = Đối ngoại)", async () => {
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:42"), { role: "customer", isGroup: false, skip: false }, deps), null);
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:42"), { role: "owner", isGroup: true, skip: false }, deps), null, "a group has customers in it");
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:42"), { role: "owner", isGroup: false, skip: true }, deps), null);
  });
  it("no / bad guru_ref, block off ⇒ null", async () => {
    assert.equal(await og.ownerGuruAgentIdOf(acc(), { role: "owner", isGroup: false, skip: false }, deps), null);
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:0"), { role: "owner", isGroup: false, skip: false }, deps), null, "guru:0 is the number default, not the Quản gia");
    assert.equal(await og.ownerGuruAgentIdOf({ tenantId: 7, ownerAgent: { ...block("guru:42"), enabled: false } }, { role: "owner", isGroup: false, skip: false }, deps), null);
  });
  it("an agent row of another tenant is never used; a missing row is made lazily (web home)", async () => {
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:43"), { role: "owner", isGroup: false, skip: false }, deps), null);
    assert.equal(await og.ownerGuruAgentIdOf(acc("guru:44"), { role: "owner", isGroup: false, skip: false }, deps), "t7:guru:44:made");
  });
});

describe("owner-agent-block@1.7 guru_ref", () => {
  it("bundle → block → stored JSON → block keeps guruRef; a bad ref is dropped", () => {
    const parsed = oab.ownerAgentBundleSchema.parse({ enabled: true, principal: { user_hash: "a".repeat(32), modes: ["notebook"] }, guru_ref: "guru:42" });
    const { block: b } = oab.ownerAgentFromBundle(parsed);
    assert.equal(b.guruRef, "guru:42");
    assert.equal(oab.parseOwnerAgentJson(JSON.stringify(b))?.guruRef, "guru:42");
    const bad = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse({ enabled: true, guru_ref: "guru:x; drop" })).block;
    assert.equal("guruRef" in bad, false);
  });
});
