// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * PHASE-0.88 L2-5 - `resolveResource` cache-first per kind with the pack gates (owner / staff / customer), customer turns
 * never reach the Hub (even on a miss), owner/staff miss ⇒ `resources/read` through the (mocked) Hub pipe, catalog
 * (audience base) readable by customers from the cache.
 */

let dataDir: string;
let res: typeof import("./resources.js");
let store: typeof import("../packs/store.js");
let knowledge: typeof import("../knowledge/store.js");

const KEY = 71;
const ACC = "710001";
const OWNER = "a1".repeat(32);
const STAFF = "b2".repeat(32);

type Turn = import("./resources.js").ResourceTurn;
const owner = (over: Partial<Turn> = {}): Turn => ({ role: "owner", modes: ["notebook", "customers"], userHash: OWNER, traceId: "zh-71-t1", tenantId: KEY, accountId: ACC, guruRef: "guru:5", packsRead: [], mcpCalls: [], ...over });
const staff = (over: Partial<Turn> = {}): Turn => owner({ role: "staff", modes: ["notebook"], userHash: STAFF, ...over });
const customer = (over: Partial<Turn> = {}): Turn => owner({ role: "customer", modes: [], userHash: "", traceId: "", ...over });

type Seen = { url: string; body: string; headers: Record<string, string> };
function hub(json: unknown, seen: Seen[], status = 200): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
const READ_OK = {
  jsonrpc: "2.0",
  id: 1,
  result: { contents: [{ uri: "bizcity://notebook/78", mimeType: "application/json", text: '{"id":78,"title":"Zalo …899 02/10","as_of":"2026-10-02T09:00:00Z"}' }] },
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "cell-secret-test", HUB_BASE_URL: "https://hub.test/wp-json/bizcity/v1" });
  res = await import("./resources.js");
  store = await import("../packs/store.js");
  knowledge = await import("../knowledge/store.js");
  const ko = (id: string, nb: number, text: string) => ({ chunk_id: id, notebook_id: nb, source_id: 1, source_title: "ghi chú", text, hash: "", updated_at: "" });
  await store.replacePack(KEY, ACC, { kind: "owner_knowledge", userHash: OWNER, version: "v-o", asOf: "2026-10-01T09:10:00Z", items: [ko("77:9", 77, "Giá nhập hộp 500g: 80.000đ.")] });
  await store.replacePack(KEY, ACC, { kind: "owner_knowledge", userHash: STAFF, version: "v-s", asOf: "2026-10-01T09:20:00Z", items: [ko("90:1", 90, "Ca chiều của nhân sự.")] });
  await store.replacePack(KEY, ACC, {
    kind: "notebook_meta", userHash: OWNER, version: "v-m", asOf: "2026-10-01T09:00:00Z",
    items: [{ notebook_id: 77, title: "Zalo …899 01/10", day_key: "20261001", workspace_id: "w", source_count: 3, updated_at: "2026-10-01T09:00:00Z" }],
  });
  await store.replacePack(KEY, ACC, {
    kind: "customers", userHash: OWNER, version: "v-c", asOf: "2026-10-01T08:00:00Z",
    items: [{ contact_ref: "731", name: "Chị Lan", phone_masked: "…678", orders: 2, total_spent: 500000, last_order_at: "", crm_stage: "khách quen", last_contact_at: "" }],
  });
  await store.replacePack(KEY, ACC, {
    kind: "catalog", userHash: OWNER, version: "v-cat", asOf: "2026-10-01T07:00:00Z",
    items: [
      { id: 42, name: "Mật ong rừng 500g", price: 120000, currency: "VND", stock: "instock", short_description: "Mật ong nguyên chất", permalink: "https://shop.test/p/42" },
      { id: 43, name: "Mật ong rừng 1kg", price: 220000, currency: "VND", stock: "low", short_description: "", permalink: "" },
    ],
  });
  await knowledge.setBindings(KEY, [{ guruRef: "guru:5", notebookIds: [501], versions: { "501": "v-k" } }]);
  await knowledge.replaceNotebookChunks(KEY, 501, [{ chunk_id: "501:1", source_id: 9, source_title: "Chính sách", text: "Đổi trả trong 7 ngày.", hash: "", updated_at: "" }]);
  await knowledge.markNotebookSynced(KEY, { notebookId: 501, guruRef: "guru:5", title: "Chính sách shop", version: "v-k" });
});

after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("resolveResource · cache hit theo từng loại (L2-5)", () => {
  it("notebook/{id} ⇒ notebook_meta của chính chủ, đúng hình dạng resources/read của fixture; ghi packs_read", async () => {
    const t = owner();
    const r = await res.resolveResource("bizcity://notebook/77", t);
    assert.ok(r.ok);
    assert.equal(r.source, "cache");
    assert.equal(r.mimeType, "application/json");
    assert.deepEqual(JSON.parse(r.text), { id: 77, title: "Zalo …899 01/10", day_key: "20261001", sources: 3, as_of: "2026-10-01T09:00:00Z" });
    assert.equal(r.as_of, "2026-10-01T09:00:00Z");
    assert.deepEqual(t.packsRead?.map((p) => p.kind), ["notebook_meta"]);
  });

  it("notebook/{id}/passage/{pid} ⇒ đoạn trong owner_knowledge của ĐÚNG principal (chủ không đọc của nhân sự và ngược lại)", async () => {
    const r = await res.resolveResource("bizcity://notebook/77/passage/9", owner());
    assert.ok(r.ok && r.mimeType === "text/markdown" && r.text.includes("80.000đ"));
    const s = await res.resolveResource("bizcity://notebook/90/passage/1", staff());
    assert.ok(s.ok && s.text.includes("Ca chiều"));
    // Nhân sự hỏi đoạn của chủ: không có trong bản của họ ⇒ miss ⇒ MCP (site lọc theo principal) - ở đây Hub trả -32002
    const seen: Seen[] = [];
    const x = await res.resolveResource("bizcity://notebook/77/passage/9", staff(), { deps: { fetch: hub({ jsonrpc: "2.0", id: 1, error: { code: -32002, message: "Resource not found" } }, seen) } });
    assert.deepEqual(x, { ok: false, uri: "bizcity://notebook/77/passage/9", code: "not_found" });
    assert.equal(seen.length, 1);
    assert.ok(!JSON.stringify(x).includes("80.000"));
  });

  it("pack/{kind} ⇒ readPack với cùng cổng: thiếu mode ⇒ mode_not_allowed (không thử MCP); khách ⇒ not_owner_turn", async () => {
    const r = await res.resolveResource("bizcity://pack/owner_knowledge", owner());
    assert.ok(r.ok);
    assert.equal(JSON.parse(r.text).kind, "owner_knowledge");
    const seen: Seen[] = [];
    const deps = { deps: { fetch: hub(READ_OK, seen) } };
    assert.deepEqual(await res.resolveResource("bizcity://pack/sales", owner(), deps), { ok: false, uri: "bizcity://pack/sales", code: "mode_not_allowed" });
    assert.deepEqual(await res.resolveResource("bizcity://pack/owner_knowledge", customer(), deps), { ok: false, uri: "bizcity://pack/owner_knowledge", code: "not_owner_turn" });
    assert.equal(seen.length, 0, "cổng vai/mode là quyết định cuối - không gọi Hub");
  });

  it("customer/{id}/context ⇒ gói customers (mode customers); nhân sự không có mode ⇒ mode_not_allowed", async () => {
    const r = await res.resolveResource("bizcity://customer/731/context", owner());
    assert.ok(r.ok);
    assert.equal(JSON.parse(r.text).phone_masked, "…678");
    const s = await res.resolveResource("bizcity://customer/731/context", staff());
    assert.equal(s.ok, false);
    assert.equal((s as { code: string }).code, "mode_not_allowed");
  });

  it("guru/{ref}/notebook/{id} ⇒ kho C-4, chỉ Guru đang trả lời số (khách cũng đọc được); Guru khác / notebook không gắn ⇒ not_found", async () => {
    const r = await res.resolveResource("bizcity://guru/5/notebook/501", customer());
    assert.ok(r.ok && r.mimeType === "text/markdown" && r.text.includes("7 ngày") && r.text.startsWith("# Chính sách shop"));
    const seen: Seen[] = [];
    const deps = { deps: { fetch: hub(READ_OK, seen) } };
    assert.equal((await res.resolveResource("bizcity://guru/6/notebook/501", owner(), deps)).ok, false);
    assert.equal((await res.resolveResource("bizcity://guru/5/notebook/502", owner(), deps)).ok, false);
    assert.equal(seen.length, 0, "R-GP-3: Guru khác không bao giờ được đọc, kể cả qua MCP");
  });

  it("product/catalog + product/{id} ⇒ gói catalog, KHÁCH đọc được từ cache (audience base); id không có ⇒ khách not_found, không Hub", async () => {
    const seen: Seen[] = [];
    const deps = { deps: { fetch: hub(READ_OK, seen) } };
    const all = await res.resolveResource("bizcity://product/catalog", customer(), deps);
    assert.ok(all.ok && all.source === "cache");
    assert.equal(JSON.parse(all.text).items.length, 2);
    const one = await res.resolveResource("bizcity://product/42", customer(), deps);
    assert.ok(one.ok);
    assert.equal(JSON.parse(one.text).price, 120000);
    const none = await res.resolveResource("bizcity://product/99", customer(), deps);
    assert.deepEqual(none, { ok: false, uri: "bizcity://product/99", code: "not_found" });
    assert.equal(seen.length, 0);
  });

  it("URI sai ⇒ invalid_uri; số không phải tenant ⇒ not_found", async () => {
    assert.equal(((await res.resolveResource("notebook://sales-handbook", owner())) as { code: string }).code, "invalid_uri");
    assert.equal(((await res.resolveResource("bizcity://notebook/77", owner({ tenantId: 0 }))) as { code: string }).code, "not_found");
  });
});

describe("resolveResource · hết cache (L2-5, R-TAA-5 v1.3)", () => {
  it("lượt KHÁCH hết cache ⇒ không bao giờ gọi Hub (kể cả guru/{ref}, notebook, pack lạ)", async () => {
    const seen: Seen[] = [];
    const deps = { deps: { fetch: hub(READ_OK, seen) } };
    for (const uri of ["bizcity://notebook/78", "bizcity://guru/5", "bizcity://pack/future_kind", "bizcity://product/catalog"]) {
      const r = await res.resolveResource(uri, customer({ accountId: "710002" }), deps);
      assert.equal(r.ok, false, uri);
    }
    assert.equal(seen.length, 0);
  });

  it("lượt CHỦ hết cache ⇒ resources/read qua Hub (5 s, principal + turn), trả source mcp, ghi mcp_calls", async () => {
    const seen: Seen[] = [];
    const t = owner();
    const r = await res.resolveResource("bizcity://notebook/78", t, { deps: { fetch: hub(READ_OK, seen) } });
    assert.ok(r.ok);
    assert.equal(r.source, "mcp");
    assert.equal(r.as_of, "2026-10-02T09:00:00Z");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, "https://hub.test/wp-json/bizcity/v1/zalo-hub/mcp?key_id=71&account_id=710001");
    const body = JSON.parse(seen[0]!.body) as { method: string; params: { uri: string } };
    assert.equal(body.method, "resources/read");
    assert.equal(body.params.uri, "bizcity://notebook/78");
    assert.equal(seen[0]!.headers["x-bizcity-principal"], OWNER);
    assert.equal(seen[0]!.headers["x-bizcity-timeout-ms"], "5000");
    assert.deepEqual(t.mcpCalls?.map((c) => [c.tool, c.ok]), [["resources/read", true]]);
  });

  it("lượt chủ: Hub lỗi ⇒ unavailable; cacheOnly / lượt lịch ⇒ không gọi", async () => {
    const seen: Seen[] = [];
    const r = await res.resolveResource("bizcity://guru/5", owner(), { deps: { fetch: hub({ ok: false, code: "hub_down", message: "x" }, seen, 502) } });
    assert.deepEqual(r, { ok: false, uri: "bizcity://guru/5", code: "unavailable" });
    const s2: Seen[] = [];
    assert.equal((await res.resolveResource("bizcity://notebook/78", owner(), { cacheOnly: true, deps: { fetch: hub(READ_OK, s2) } })).ok, false);
    assert.equal((await res.resolveResource("bizcity://notebook/78", owner({ isolated: true }), { deps: { fetch: hub(READ_OK, s2) } })).ok, false);
    assert.equal(s2.length, 0);
  });
});
