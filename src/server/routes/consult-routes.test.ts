/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7/CU1/CU2 — /api/consult/{summary,gaps,proposals}: hình đúng lane CU + selfcheck
// phase-095-consult (4 chỉ số là số, 3 mảng, proposals[]), không lộ 64 hex / SĐT / person_ref / account_id; Client & MCP: packs[] + catalog_map
// cap 32 KB, tools có group/roles/input_schema, chi tiết có consult.min_score; Trace: meta.consult đi qua.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-consult-123";
const KEY = 38;
const ACC = "0562608899";
const OWNER_HASH = "b".repeat(64);
const PERSON = "0123456789abcdef";
const HEX64 = /[0-9a-f]{64}/i;
const PHONE = /(?:\+?84|0)\d{9,10}/;
let dataDir: string;
let app: Hono;
let cookie: string;

const get = async (p: string) => {
  const r = await app.request(p, { headers: { cookie } });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
};
const leak = (j: unknown) => HEX64.test(JSON.stringify(j)) || PHONE.test(JSON.stringify(j)) || JSON.stringify(j).includes(PERSON);

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { touchTenant } = await import("../../tenant/tenant-store.js");
  const { createAccount, updateAccount } = await import("../../config/account-store.js");
  await touchTenant(KEY, "ci_38", "www.tranghana.vn");
  await createAccount({ id: ACC, label: "0562 608 899", tenantId: KEY });
  await updateAccount(ACC, { ownerAgent: { enabled: true, principal: { userHash: OWNER_HASH, modes: ["sales"], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } });
  const packs = await import("../../brain-core/packs/store.js");
  const { cleanPackItems } = await import("../../brain-core/packs/pack-items.js");
  const groups = [{ id: 31, name: "Sữa bột trẻ em", parent: 30, count: 64, in_stock: 58, price_min: 189000, price_max: 1290000, facets: { "độ tuổi": ["1-3 tuổi"] }, ask_first: ["Bé mấy tháng/tuổi?"], strategic_count: 3 }];
  await packs.replacePack(KEY, ACC, { kind: "catalog_map", userHash: packs.SITE_PACK_HASH, version: "v-9f3a", asOf: "2026-10-09T09:00:00+07:00", items: cleanPackItems("catalog_map", groups) });
  const store = await import("../../conversation/consult-trace-store.js");
  const base = { tenantId: KEY, accountId: ACC, domain: "product", candidates: [], excluded: [], askNext: [] as string[] };
  for (let i = 0; i < 4; i++) {
    await store.bizcityRecordConsultTrace({ ...base, personRef: `p:${PERSON.slice(0, 15)}${i}`, needKeys: ["goals"], suggested: [], belowThreshold: true, groupRef: "cat:31" }, { groupOf: async () => ({ ref: "cat:31", askFirst: ["Bé mấy tháng/tuổi?"] }) });
  }
  for (let i = 0; i < 6; i++) {
    const id = await store.bizcityRecordConsultTrace({ ...base, personRef: `p:fedcba987654321${i}`, needKeys: ["age"], suggested: ["product:587"], belowThreshold: false });
    if (i === 0) await store.bizcityMarkConsultChosen(ACC, "p:fedcba9876543210", ["product:587"]);
    assert.ok(id);
  }
  await store.bizcityFinalizeConsultTraces(new Date(Date.now() + 25 * 3600_000));
  const { getDb } = await import("../../db/index.js");
  await getDb().run("INSERT INTO consult_proposals (tenant_id, account_id, kind, target_ref, target_label, evidence_count, status, site_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [KEY, ACC, "category_ask", "product_cat:31", "Sữa bột trẻ em", 4, "pending", "77", new Date().toISOString()]);
});

after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/consult (S95-G7)", () => {
  it("summary: 4 chỉ số là số (selfcheck), ngưỡng mặc định 60, không lộ gì", async () => {
    const r = await get(`/api/consult/summary?tenantId=${KEY}`);
    assert.equal(r.status, 200);
    for (const k of ["questions_before_first_suggestion", "chosen_rate", "no_match_rate", "proposals_week", "sessions"]) assert.equal(typeof r.json[k], "number", k);
    assert.equal(r.json.sessions, 10);
    assert.equal(r.json.no_match_rate, 0.4);
    assert.equal(r.json.chosen_rate, 0.167);
    assert.equal(r.json.proposals_week, 1);
    assert.deepEqual(r.json.threshold, { min_score: 60, source: "default" });
    assert.equal(leak(r.json), false);
    const one = await get(`/api/consult/summary?tenantId=${KEY}&accountId=${ACC}&days=30`);
    assert.equal(one.json.sessions, 10);
    assert.equal(leak(one.json), false);
  });
  it("gaps: ba mảng, nhóm hiện bằng tên từ catalog_map, món bị từ chối ≥ 40 %", async () => {
    const r = await get(`/api/consult/gaps?tenantId=${KEY}`);
    assert.equal(r.status, 200);
    assert.ok(["no_match", "missing_ask", "declined"].every((k) => Array.isArray(r.json[k])));
    assert.deepEqual(r.json.no_match, [{ group: "Sữa bột trẻ em", group_ref: "cat:31", need_keys: ["goals"], count: 4 }]);
    assert.deepEqual(r.json.missing_ask, [{ group: "Sữa bột trẻ em", group_ref: "cat:31", ask: "goals", count: 4 }]);
    assert.deepEqual(r.json.declined, [{ ref: "product:587", suggested: 6, chosen: 1, declined_rate: 0.833 }]);
    assert.equal(leak(r.json), false);
  });
  it("proposals: {kind, target_label, status, sent_at}; lỗi tham số ⇒ 400/404", async () => {
    const r = await get(`/api/consult/proposals?tenantId=${KEY}`);
    const p = (r.json.proposals as Record<string, unknown>[])[0]!;
    assert.deepEqual([p.kind, p.target_label, p.status], ["category_ask", "Sữa bột trẻ em", "pending"]);
    assert.equal(typeof p.sent_at, "string");
    assert.equal(leak(r.json), false);
    assert.equal((await get("/api/consult/summary?tenantId=abc")).status, 400);
    assert.equal((await get("/api/consult/gaps?tenantId=999")).status, 404);
    assert.equal((await get(`/api/consult/gaps?tenantId=${KEY}&accountId=khac`)).status, 404);
    assert.equal((await app.request(`/api/consult/summary?tenantId=${KEY}`)).status, 401);
  });
});

describe("Client & MCP + Trace (S95-CU1/CU2)", () => {
  it("packs: mảng packs[] (selfcheck) có catalog_map ≤ 32 KB, cap 32768; mẫu có count/price/ask_first, không món", async () => {
    const r = await get(`/api/client-mcp/${KEY}/packs?account_id=${ACC}`);
    const cm = (r.json.packs as Record<string, unknown>[]).find((p) => p.kind === "catalog_map")!;
    assert.equal(cm.cap, 32768);
    assert.ok((cm.bytes as number) <= 32768);
    assert.deepEqual(r.json.packs, r.json.items);
    const s = await get(`/api/client-mcp/${KEY}/packs/catalog_map/sample?account_id=${ACC}`);
    const g0 = (s.json.items as Record<string, unknown>[])[0]!;
    assert.ok(["count", "price_min", "price_max", "ask_first"].every((k) => k in g0) && !("items" in g0));
  });
  it("chi tiết client mang consult.min_score (mặc định 60); tool rows có group/roles/input_schema", async () => {
    const d = await get(`/api/client-mcp/${KEY}?account_id=${ACC}`);
    assert.deepEqual(d.json.consult, { enabled: true, min_score: 60, source: "default" });
    const view = await import("../client-mcp-view.js");
    const site = await import("../../brain-core/mcp/site-tools.js");
    const desc = site.parseSiteToolDescriptor({ name: "commerce.search_products", title: "Tìm", description: "Tìm", inputSchema: { type: "object", properties: { need: {}, group_id: {}, facets: {} } }, annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "stock", scopes: [], confirm: "never", group: "knowledge", roles: ["owner", "staff", "customer"] } } })!;
    const [row] = view.bizcityToolRows([desc], "guest", { system: site.CELL_SYSTEM_MCP_TOOLS, customerAllowed: site.CUSTOMER_TOOLS_ALLOWED });
    assert.equal(row!.group, "knowledge");
    assert.deepEqual(row!.roles, ["owner", "staff", "customer"]);
    assert.ok(["need", "group_id", "facets"].every((k) => k in ((row!.input_schema.properties ?? {}) as object)));
  });
  it("Trace: meta.consult của lượt đi nguyên qua /api/traces (không câu chữ)", async () => {
    const { saveTurnMeta } = await import("../../brain-core/trace/turn-meta.js");
    const { getDb } = await import("../../db/index.js");
    const ins = await getDb().run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at) VALUES (?, ?, ?, ?, ?)", [KEY, ACC, "t1", "zalo", new Date().toISOString()]);
    const consult = { domain: "product", step_reached: 5 as const, questions_asked: 3, restated: true, tool: "commerce.search_products", ms: 1200, candidates: [{ ref: "product:412", score: 99, basis: "advice", excluded: false }], threshold: 60, picked: ["product:412"], next_tool: "order" };
    await saveTurnMeta(ins.lastInsertId, { consult });
    const { bizcityTraceTurnMeta } = await import("./trace-routes.js");
    assert.deepEqual((await bizcityTraceTurnMeta(ins.lastInsertId, ACC))?.consult, consult);
  });
});
