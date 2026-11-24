import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { s85Body, s85Fixture } from "../../brain-core/s85-fixture.js";
import type { TenantSnapshot } from "../../brain-core/entitlement/schema.js";

/** "Kiểm tra gói quyền" - the plan view is the same decision a turn takes, never more (no hash/domain/secret). */

let dataDir: string;
let view: typeof import("./tenant-plan-view.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let database: typeof import("../../conversation/database.js");

const KEY_ID = 123;
const NOW = new Date("2026-09-30T09:00:00Z");
const AGENT = fakeAgentProfile();

function v11(patch: Record<string, unknown> = {}): TenantSnapshot {
  return schema.tenantSnapshotSchema.parse({ ...s85Body<Record<string, unknown>>("tenant-snapshot.v11"), ...patch });
}
function v10(): TenantSnapshot {
  const { capabilities: _c, currency: _u, tz: _t, ...rest } = s85Body<Record<string, unknown>>("tenant-snapshot.v11");
  return schema.tenantSnapshotSchema.parse({ ...rest, contract: "bizcity-provider-plane/1.0" });
}

before(async () => {
  dataDir = setupTestEnv();
  view = await import("./tenant-plan-view.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  database = await import("../../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  await store.deleteSnapshot(KEY_ID);
  store.resetSnapshotCache();
});

const by = (v: { tools: Array<{ key: string; ok: boolean; reason?: string }> }, k: string) => v.tools.find((t) => t.key === k);

describe("planViewForTenant", () => {
  it("metered list holds the media/search tools with their catalog labels", () => {
    const keys = view.meteredTools().map((t) => t.key);
    for (const k of ["create_image", "create_voice", "create_music", "create_video", "web_search", "scrape_social_data"]) assert.ok(keys.includes(k), k);
    assert.equal(view.meteredTools().find((t) => t.key === "create_image")?.label.length ? true : false, true);
  });

  it("no snapshot => snapshot_missing on every metered tool", async () => {
    const v = await view.planViewForTenant(KEY_ID, AGENT, NOW);
    assert.equal(v.has_snapshot, false);
    assert.equal(v.has_capabilities, false);
    // S89-C2: the "open" capability tools (create_file, poll, ...) stay ok without a snapshot (nothing guessed); the rest fail closed
    const strict = v.tools.filter((t) => t.ok === false);
    assert.ok(strict.length > 0 && strict.every((t) => t.reason === "snapshot_missing"));
    assert.equal(by(v, "create_image")?.reason, "snapshot_missing");
    assert.equal(by(v, "create_word_document")?.ok, true);
    assert.equal(by(v, "get_datetime")?.ok, true);
  });

  it("legacy 1.0 snapshot (no capabilities) => create_image blocked as plan_excludes_tool, has_capabilities false", async () => {
    await store.putSnapshot(v10(), NOW.getTime());
    const v = await view.planViewForTenant(KEY_ID, AGENT, NOW);
    assert.equal(v.has_capabilities, false);
    assert.equal(v.snapshot_contract, "bizcity-provider-plane/1.0");
    assert.deepEqual([by(v, "create_image")?.ok, by(v, "create_image")?.reason], [false, "plan_excludes_tool"]);
    assert.equal(v.plan, "pro");
    assert.equal(v.budget?.remaining_usd, 7.4);
  });

  it("1.1 snapshot => per-tool decision follows capabilities (music excluded)", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    const v = await view.planViewForTenant(KEY_ID, AGENT, NOW);
    assert.equal(v.has_capabilities, true);
    assert.equal(by(v, "create_music")?.reason, "plan_excludes_tool");
    assert.equal(by(v, "web_search")?.ok, true);
  });

  it("expired snapshot => snapshot_expired + expired flag", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    const later = new Date(Date.parse(v11().expires_at) + 60_000);
    const v = await view.planViewForTenant(KEY_ID, AGENT, later);
    assert.equal(v.expired, true);
    assert.equal(by(v, "web_search")?.reason, "snapshot_expired");
  });

  it("cell owner (tenant 0) => cell_owner, all ok", async () => {
    const v = await view.planViewForTenant(0, AGENT, NOW);
    assert.equal(v.cell_owner, true);
    assert.ok(v.tools.every((t) => t.ok));
  });

  it("never leaks the key hash / domain / model policy", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    const json = JSON.stringify(await view.planViewForTenant(KEY_ID, AGENT, NOW));
    assert.ok(!/sha256:|tenant\.example|model_policy|"key":{/.test(json));
  });

  it("fixture brain-overview.plan carries the same keys the view produces", async () => {
    await store.putSnapshot(v10(), NOW.getTime());
    const v = await view.planViewForTenant(KEY_ID, AGENT, NOW);
    const fx = (s85Fixture<{ response: { body: { accounts: Array<{ plan: Record<string, unknown> }> } } }>("brain-overview.plan")).response.body.accounts[0]!.plan;
    for (const k of Object.keys(fx)) assert.ok(k in v, `view lacks ${k}`);
    for (const k of Object.keys(v)) assert.ok(k in fx, `fixture lacks ${k}`);
  });
});
