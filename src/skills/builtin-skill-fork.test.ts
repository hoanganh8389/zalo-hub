import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUILTIN_SKILLS, forkNameOf, reorderedSkill, skillMdBody } from "./builtin-skills.js";
import { forkBuiltinSkill } from "./builtin-skill-fork.js";

// [2026-10-24 12:23 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-3 — fork a built-in skill: reorder only, a DRAFT through skills.propose under the owner, refusals named.

const OWNER = "a".repeat(64);
const acc = { id: "acc1", tenantId: 77, ownerAgent: { principal: { userHash: OWNER } } };
const S = BUILTIN_SKILLS.find((s) => s.name === "meeting.full_cycle")!;

describe("PHASE-0.130 W3-3 — fork a built-in skill", () => {
  it("reorder: a permutation renumbers the steps; anything else is refused", () => {
    const r = reorderedSkill(S, [2, 1, 3])!;
    assert.deepEqual(r.steps.map((x) => [x.n, x.executor]), [[1, S.steps[1]!.executor], [2, S.steps[0]!.executor], [3, S.steps[2]!.executor]]);
    assert.equal(reorderedSkill(S, null), S);
    assert.equal(reorderedSkill(S, [1, 1, 3]), null);
    assert.equal(reorderedSkill(S, [1, 2]), null);
    assert.equal(reorderedSkill(S, [0, 1, 2]), null);
  });

  it("sends ONE skills.propose draft under the owner with the reordered body, scope number, from_job builtin:<name>", async () => {
    const calls: { scope: unknown; name: string; args: Record<string, unknown> }[] = [];
    const r = await forkBuiltinSkill({ name: S.name, accountId: "acc1", order: [2, 1, 3] }, { account: async () => acc as never, call: async (scope, name, args) => (calls.push({ scope, name, args }), { ok: true, result: { content: [{ type: "text", text: "{\"ok\":true}" }], structuredContent: { ok: true } } }) });
    assert.deepEqual(r, { ok: true, name: forkNameOf(S), steps: 3 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.name, "skills.propose");
    assert.deepEqual((calls[0]!.scope as { keyId: number; principalHash: string }).keyId, 77);
    assert.equal((calls[0]!.scope as { principalHash: string }).principalHash, OWNER);
    assert.match(String(calls[0]!.args.name), /^[a-z0-9][a-z0-9-]{1,60}$/);
    assert.equal(calls[0]!.args.scope, "number");
    assert.equal(calls[0]!.args.from_job, `builtin:${S.name}`);
    assert.equal(calls[0]!.args.body_md, skillMdBody(reorderedSkill(S, [2, 1, 3])!));
    assert.doesNotMatch(String(calls[0]!.args.body_md), /^---/);
  });

  it("refusals: unknown skill · bad order · no account · no owner · the site refuses (transport or tool error)", async () => {
    const call = async () => ({ ok: true, result: {} }) as never;
    assert.equal((await forkBuiltinSkill({ name: "nope", accountId: "acc1" }, { account: async () => acc as never, call })).ok, false);
    assert.deepEqual(await forkBuiltinSkill({ name: S.name, accountId: "acc1", order: [1, 1, 1] }, { account: async () => acc as never, call }), { ok: false, code: "bad_order" });
    assert.deepEqual(await forkBuiltinSkill({ name: S.name, accountId: "x" }, { account: async () => null, call }), { ok: false, code: "no_account" });
    assert.deepEqual(await forkBuiltinSkill({ name: S.name, accountId: "acc1" }, { account: async () => ({ ...acc, ownerAgent: null }) as never, call }), { ok: false, code: "no_owner" });
    const refused = await forkBuiltinSkill({ name: S.name, accountId: "acc1" }, { account: async () => acc as never, call: async () => ({ ok: false, kind: "http", status: 409, code: "skill_exists", message: "x" }) as never });
    assert.deepEqual(refused, { ok: false, code: "site_refused", detail: "skill_exists" });
  });
});
