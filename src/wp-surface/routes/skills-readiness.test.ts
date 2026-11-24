import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-test-harness.js";

/** PHASE-0.117 S117-K2 — GET /wp/skills/readiness: per person, from the bundle the cell keeps; unknown person ⇒ 404, never a green tick. */
// [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 — test.

let ctx: WpTestContext;
const fixture = (): Record<string, any> => JSON.parse(readFileSync(new URL("../../../contracts/fixtures/s116/user-workspace.v1.json", import.meta.url), "utf8")).valid as Record<string, any>;

before(async () => {
  ctx = await bootWpTest({});
});
after(async () => ctx.close());

async function call(keyId: number, ref: string, q = "") {
  const res = await ctx.app.request(`/wp/skills/readiness${q}`, { method: "GET", headers: { ...hdr(keyId), "x-bizcity-user-ref": ref } });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe("PHASE-0.117 S117-K2 — skills readiness route", () => {
  it("R1 no / bad user_ref ⇒ 400; no bundle ⇒ 404 workspace_not_found", async () => {
    assert.equal((await call(201, "")).status, 400);
    const r = await call(201, "c".repeat(64));
    assert.equal(r.status, 404);
    assert.equal(r.json.code, "workspace_not_found");
  });

  it("R2 with a bundle: per-step table, unknown executor ⇒ unsupported, skill state is the worst step", async () => {
    const ws = fixture();
    const put = await ctx.app.request("/wp/user-workspace", { method: "PUT", headers: hdr(202), body: JSON.stringify({ ...ws, rev: 1 }) });
    assert.equal(put.status, 201);
    const r = await call(202, ws.user_ref, "?executors=sheets.values.get,nope.nope");
    assert.equal(r.status, 200);
    assert.equal(r.json.contract, "skill-readiness@1.0.0");
    assert.equal(r.json.steps.length, 2);
    assert.equal(r.json.steps[1].state, "unsupported");
    assert.equal(r.json.state, "unsupported");
  });

  it("R3 without ?executors: list of offerable executors, none unsupported; bad id ⇒ 400", async () => {
    const ws = fixture();
    const r = await call(202, ws.user_ref);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.executors));
    assert.ok(r.json.executors.every((e: { state: string }) => e.state !== "unsupported"));
    assert.equal((await call(202, ws.user_ref, "?executors=DROP%20TABLE")).status, 400);
  });

  it("R4 another tenant does not see the bundle", async () => {
    assert.equal((await call(203, fixture().user_ref)).status, 404);
  });
});

describe("PHASE-0.117 S117-K3 — same answer on the Composio pipe path", () => {
  it("R5 /wp/composio/skills/readiness answers like /wp/skills/readiness", async () => {
    const ws = fixture();
    const a = await call(202, ws.user_ref, "?executors=sheets.values.get");
    const res = await ctx.app.request(`/wp/composio/skills/readiness?executors=sheets.values.get`, { method: "GET", headers: { ...hdr(202), "x-bizcity-user-ref": ws.user_ref } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), a.json);
  });
});

describe("PHASE-0.117 S117-K4 — POST /wp/skills/draft", () => {
  it("D1 one model call ⇒ draft twin-skill@1 with only executors the person may use; nothing stored", async () => {
    const { MockLanguageModelV4 } = await import("ai/test");
    const { thanhKetQuaStream } = await import("../../agent/streaming-model-test-helper.js");
    const compile = await import("../../skills/skill-compile.js");
    compile.resetSkillCompileState();
    const reply = JSON.stringify({ intent: ["xem sổ"], steps: [{ id: "read", executor: "util.time.read", say: "xem giờ" }, { executor: "sheets.values.get", say: "đọc sổ" }, { executor: "gmail.purge", say: "xoá thư" }] });
    let calls = 0;
    const model = new MockLanguageModelV4({ doStream: async () => { calls++; return thanhKetQuaStream({ content: [{ type: "text", text: reply }], finishReason: "stop", usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }, warnings: [] } as never); } });
    compile.setSkillCompileDefaultsForTest({ model: () => model, slot: async () => null, recordUsage: async () => undefined });
    const ws = fixture();
    const res = await ctx.app.request("/wp/composio/skills/draft", { method: "POST", headers: { ...hdr(202), "x-bizcity-user-ref": ws.user_ref }, body: JSON.stringify({ name: "Xem sổ", text: "Mỗi tối đọc sổ thu chi trên Google Sheets" }) });
    const j = (await res.json()) as Record<string, any>;
    compile.setSkillCompileDefaultsForTest({});
    assert.equal(res.status, 200);
    assert.equal(calls, 1);
    assert.equal(j.by, "model");
    assert.equal(j.draft.contract, "twin-skill@1.0.0");
    assert.deepEqual(j.draft.steps.map((s: { executor: string }) => s.executor), ["util.time.read"]);
    assert.ok(j.unresolved.some((u: string) => u.includes("xoá thư")));
    assert.ok(j.unresolved.some((u: string) => u.includes("đọc sổ")), "Composio off in tests ⇒ sheets not offered ⇒ not taken");
    assert.deepEqual(j.hints.connectors, ["sheets"]);
  });

  it("D2 bad body ⇒ 400; unknown person ⇒ 404; no model call", async () => {
    const ws = fixture();
    const bad = await ctx.app.request("/wp/skills/draft", { method: "POST", headers: { ...hdr(202), "x-bizcity-user-ref": ws.user_ref }, body: JSON.stringify({ name: "", text: "x" }) });
    assert.equal(bad.status, 400);
    const none = await ctx.app.request("/wp/skills/draft", { method: "POST", headers: { ...hdr(209), "x-bizcity-user-ref": ws.user_ref }, body: JSON.stringify({ name: "A", text: "đọc gmail mỗi sáng" }) });
    assert.equal(none.status, 404);
  });
});

describe("PHASE-0.117 S117-K1 / D117-24 — POST /wp/skills/check", () => {
  it("C1 checks against the real registry, completes approvals, never calls a model", async () => {
    const skill = {
      contract: "twin-skill@1.0.0", skill_id: "xem-so", name: "Xem sổ", version: 1, body_hash: "0123456789abcdef",
      owner: { user_ref: "a".repeat(64), visibility: "private" }, status: "draft", intent: { examples: [] }, inputs: { required: [], defaults: {} },
      connectors: [{ id: "zalo_personal", executors: ["zalo.message.send_other"] }],
      steps: [{ id: "send", executor: "zalo.message.send_other", to: { contact_ref: "contact:abcd1234" } }],
      policy: { approvals: [] }, result: { outputs: [], evidence: {} },
    };
    const res = await ctx.app.request("/wp/composio/skills/check", { method: "POST", headers: hdr(202), body: JSON.stringify({ skill }) });
    const j = (await res.json()) as Record<string, any>;
    assert.equal(res.status, 200);
    assert.equal(j.valid, false, "send not fed by reply.compose");
    assert.ok(j.errors.some((e: { code: string }) => e.code === "send_source"));
    assert.deepEqual(j.skill.policy.approvals, ["send"]);
  });

  it("C2 no skill ⇒ 400", async () => {
    const res = await ctx.app.request("/wp/skills/check", { method: "POST", headers: hdr(202), body: JSON.stringify({}) });
    assert.equal(res.status, 400);
  });
});
