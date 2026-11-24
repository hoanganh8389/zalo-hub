// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { OwnerAgentBlock } from "../../config/owner-agent-block.js";

/**
 * PHASE-0.88 L3-3 (fixture `mcp/capabilities.manifest.json`) - the manifest the cell builds from bundle principals, the
 * C-1 plan gates and the cached tools/list: same keys as the fixture, null tools when never listed (no site call),
 * plan-denied modes leave labels + tools, principal_ref = 8 hex only.
 */

type Json = Record<string, unknown>;
let dataDir: string;
let client: typeof import("../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../brain-core/mcp/site-tools.js");
let man: typeof import("./mcp-capabilities-manifest.js");
let checksum: typeof import("../../../contracts/checksum.js");

const KEY = 7;
const ACC = "100001";
const OWNER = "aa11".repeat(16);
const STAFF = "cc33".repeat(16);
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(checksum.mcpDir(), `${name}.json`), "utf8")) as Json;
const at = (obj: unknown, dotted: string): unknown => dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);

const block: OwnerAgentBlock = {
  enabled: true,
  principal: { userHash: OWNER, modes: ["sales", "orders", "customers", "notebook"], uidVerifiedAt: null },
  capture: { files: true, remember: true },
  ownerKnowledgeRef: "",
  staff: [
    { uid: "222", userHash: STAFF, modes: ["customers"], capture: { files: false, remember: false }, uidVerifiedAt: null },
    { uid: "333", userHash: "dd44".repeat(16), modes: [], capture: { files: false, remember: false }, uidVerifiedAt: null },
  ],
};

let requests = 0;
let status = 200;
const fakeFetch = (async () => {
  requests++;
  return new Response(JSON.stringify(status === 200 ? at(fx("bridge.tools_list.owner"), "response.body") : { ok: false, code: "callback_unreachable" }), {
    status,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv();
  checksum = await import("../../../contracts/checksum.js");
  client = await import("../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../brain-core/mcp/site-tools.js");
  man = await import("./mcp-capabilities-manifest.js");
  client.setHubMcpFetchForTest(fakeFetch);
});

beforeEach(() => {
  site.resetSiteToolsCacheForTest();
  requests = 0;
  status = 200;
});

after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("capability manifest (L3-3)", () => {
  it("chưa list lần nào ⇒ site null, tools null, KHÔNG gọi website; staff không mode bị bỏ; khoá khớp fixture", () => {
    const m = man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: block }, Date.parse("2026-10-01T10:00:05Z"));
    assert.equal(requests, 0);
    const want = at(fx("capabilities.manifest"), "overview_field.mcp") as Json;
    assert.deepEqual(Object.keys(m).sort(), Object.keys(want).sort());
    assert.deepEqual(Object.keys(m.site).sort(), Object.keys(want.site as Json).sort());
    assert.deepEqual(m.site, { reachable: null, last_list_at: null, last_error_code: null, tools: null });
    assert.deepEqual(m.principals.map((p) => [p.role, p.principal_ref, p.tools]), [["owner", "aa11aa11", null], ["staff", "cc33cc33", null]]);
    for (const p of m.principals) assert.deepEqual(Object.keys(p).sort(), Object.keys((want.principals as Json[])[0]!).sort());
    assert.deepEqual(m.principals[0]!.labels_vi, ["Doanh số", "Đơn hàng", "Khách hàng", "Sổ ghi chú"]);
    assert.equal(m.as_of, "2026-10-01T10:00:05.000Z");
    assert.ok(!JSON.stringify(m).includes(OWNER) && !JSON.stringify(m).includes("222"), "không hash đầy đủ, không UID");
  });

  it("sau tools/list của chủ ⇒ tools = tên chuẩn theo mode; site reachable + số tool; staff vẫn null", async () => {
    await site.listSiteTools({ keyId: KEY, accountId: ACC, principalHash: OWNER, turnId: "t1" });
    const m = man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: block });
    assert.deepEqual(m.principals[0]!.tools, ["sales.summary", "crm.customer.update", "order.create"]);
    assert.equal(m.principals[1]!.tools, null);
    assert.equal(m.site.reachable, true);
    assert.equal(m.site.tools, 3);
    assert.equal(m.site.last_error_code, null);
    assert.match(String(m.site.last_list_at), /^\d{4}-\d\d-\d\dT/);
  });

  it("gói C-1 tắt owner_agent.orders ⇒ plan_denied_modes, nhãn + tool order.create biến mất", async () => {
    const store = await import("../../brain-core/entitlement/store.js");
    const schema = await import("../../brain-core/entitlement/schema.js");
    const s85 = await import("../../brain-core/s85-fixture.js");
    const base = s85.s85Body<{ capabilities: Record<string, unknown> }>("tenant-snapshot.v11");
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...base, key_id: KEY, capabilities: { ...base.capabilities, "owner_agent.orders": { allowed: false, reason: "plan_excludes_mode" } } }),
      Date.now(),
    );
    await site.listSiteTools({ keyId: KEY, accountId: ACC, principalHash: OWNER, turnId: "t1" });
    const m = man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: block });
    assert.deepEqual(m.principals[0]!.plan_denied_modes, ["orders"]);
    assert.deepEqual(m.principals[0]!.modes, ["sales", "orders", "customers", "notebook"]);
    assert.ok(!m.principals[0]!.labels_vi.includes("Đơn hàng"));
    assert.ok(!m.principals[0]!.tools!.includes("order.create"));
    await store.deleteSnapshot(KEY);
    store.resetSnapshotCache();
  });

  it("tools/list lỗi ⇒ site unreachable + mã lỗi, tools null; khối Owner Agent tắt ⇒ principals rỗng", async () => {
    status = 502;
    await site.listSiteTools({ keyId: KEY, accountId: ACC, principalHash: OWNER, turnId: "t1" });
    const m = man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: block });
    assert.deepEqual([m.site.reachable, m.site.last_error_code, m.site.tools], [false, "callback_unreachable", null]);
    assert.equal(m.principals[0]!.tools, null);
    assert.deepEqual(man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: { ...block, enabled: false } }).principals, []);
    assert.deepEqual(man.mcpManifestForAccount(KEY, { id: ACC, ownerAgent: null }).principals, []);
  });
});
