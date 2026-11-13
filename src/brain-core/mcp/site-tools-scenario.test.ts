/**
 * Bizcity Central Brain - test mã kịch bản theo client (D91-28) và nhận diện R1 một lần mỗi lượt (AX-2.7 / AX-1.9).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-05 05:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.7 — B-3.1/B-3.2/B-3.3 (checklist 111): hai tenant cùng slug không chạm nhau; list_scenarios một lần/lượt
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let site: typeof import("./site-tools.js");

const HASH = "ab".repeat(32);
const scope = { keyId: 7, accountId: "100001", principalHash: HASH, turnId: "zh-7-t1" };
type Seen = { body: { params: { name: string; arguments: Record<string, unknown> } } };

function respond(seen: Seen[]): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    seen.push({ body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { success: true, data: { items: [] } } } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "cell-secret-test", HUB_BASE_URL: "https://hub.test/wp-json/bizcity/v1" });
  site = await import("./site-tools.js");
});

beforeEach(() => site.bizcityResetTurnMemoForTest());

after(() => cleanupTestEnv(dataDir));

describe("scenario_ref (D91-28)", () => {
  it("bizcityScenarioRef / bizcityParseScenarioRef: `<key_id>:<slug>`, bare slug has no key, bad slug ⇒ null", () => {
    assert.equal(site.bizcityScenarioRef(7, "fb_post"), "7:fb_post");
    assert.deepEqual(site.bizcityParseScenarioRef("7:fb_post"), { keyId: 7, slug: "fb_post" });
    assert.deepEqual(site.bizcityParseScenarioRef("FB_POST"), { keyId: null, slug: "fb_post" });
    assert.equal(site.bizcityParseScenarioRef("7:"), null);
    assert.equal(site.bizcityParseScenarioRef("../etc"), null);
  });

  it("bizcityCheckScenarioArgs: same tenant ⇒ only the slug is sent (scenario_ref never leaves the cell); other tenant ⇒ scenario_wrong_tenant", () => {
    assert.deepEqual(site.bizcityCheckScenarioArgs(7, { scenario: "7:fb_post", input: { a: 1 } }), { ok: true, args: { scenario: "fb_post", input: { a: 1 } } });
    assert.deepEqual(site.bizcityCheckScenarioArgs(7, { scenario_ref: "7:fb_post", scenario: "x" }), { ok: true, args: { scenario: "fb_post" } });
    const wrong = site.bizcityCheckScenarioArgs(7, { scenario: "8:fb_post" });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.ok ? "" : wrong.code, "scenario_wrong_tenant");
    const missing = site.bizcityCheckScenarioArgs(7, {});
    assert.equal(missing.ok ? "" : missing.code, "invalid_param");
  });

  it("two tenants with the same slug fb_post: tenant 7's turn asking for 8:fb_post never reaches the site (403 scenario_wrong_tenant)", async () => {
    const seen: Seen[] = [];
    const r = await site.callSiteTool(scope, "automation.run_scenario", { scenario: "8:fb_post" }, { readOnly: false }, { fetch: respond(seen) });
    assert.equal(r.ok, false);
    assert.equal(r.ok ? "" : r.code, "scenario_wrong_tenant");
    assert.equal(r.ok ? 0 : r.status, 403);
    assert.equal(seen.length, 0, "no byte goes to the site");
    const ok = await site.callSiteTool(scope, "automation.run_scenario", { scenario: "7:fb_post" }, { readOnly: false }, { fetch: respond(seen) });
    assert.equal(ok.ok, true);
    assert.deepEqual(seen[0]!.body.params.arguments, { scenario: "fb_post" });
  });

  it("other tools are untouched (a `scenario` arg of another tool is not rewritten)", async () => {
    const seen: Seen[] = [];
    await site.callSiteTool(scope, "sales.summary", { scenario: "8:x" }, { readOnly: true }, { fetch: respond(seen) });
    assert.deepEqual(seen[0]!.body.params.arguments, { scenario: "8:x" });
  });
});

describe("R1: automation.list_scenarios once per turn (AX-1.9)", () => {
  it("same turn ⇒ one call to the site; a new turn ⇒ a fresh call; another number / principal ⇒ its own call", async () => {
    const seen: Seen[] = [];
    const deps = { fetch: respond(seen) };
    await site.callSiteTool(scope, "automation.list_scenarios", {}, { readOnly: true }, deps);
    await site.callSiteTool(scope, "automation.list_scenarios", {}, { readOnly: true, seq: 2 }, deps);
    assert.equal(seen.length, 1);
    await site.callSiteTool({ ...scope, turnId: "zh-7-t2" }, "automation.list_scenarios", {}, { readOnly: true }, deps);
    await site.callSiteTool({ ...scope, accountId: "100002" }, "automation.list_scenarios", {}, { readOnly: true }, deps);
    await site.callSiteTool({ ...scope, principalHash: "cd".repeat(32) }, "automation.list_scenarios", {}, { readOnly: true }, deps);
    assert.equal(seen.length, 4);
  });

  it("a failed call is not memoised (the next call in the same turn tries again)", async () => {
    let n = 0;
    const flaky = (async () => {
      n++;
      return new Response("{}", { status: 503 });
    }) as typeof fetch;
    await site.callSiteTool(scope, "automation.list_scenarios", {}, { readOnly: true }, { fetch: flaky });
    await site.callSiteTool(scope, "automation.list_scenarios", {}, { readOnly: true }, { fetch: flaky });
    assert.equal(n, 2);
  });
});
