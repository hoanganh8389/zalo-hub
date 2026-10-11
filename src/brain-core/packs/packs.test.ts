// @axis twin-agent-axis@1 pack projection-pack@1
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../../wp-surface/middleware.js";

/**
 * PHASE-0.87 BC-3 - pack store + sync against a fake Hub serving the `taa/packs.*` fixtures. Invariants: 304 writes
 * nothing; a failed pull keeps the old copy; over the byte cap keeps the old copy; reads refuse with
 * `not_owner_turn` / `mode_not_allowed` / `not_own_notebook`; owner mismatch stores nothing; unbind deletes.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let sync: typeof import("./sync.js");
let store: typeof import("./store.js");
let accounts: typeof import("../../config/account-store.js");

const KEY = 7;
const ACC = "100001";
const HASH = fx("bundle.owner_agent").account.owner_agent.principal.user_hash as string;

const hub = {
  list: structuredClone(fx("packs.list").response.body) as Json,
  pages: {
    owner_knowledge: structuredClone(fx("packs.owner_knowledge.page").response.body) as Json,
    notebook_meta: structuredClone(fx("packs.notebook_meta.page").response.body) as Json,
  } as Record<string, Json>,
  failPages: false,
  calls: [] as string[],
};

const fakeFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = new URL(String(input));
  hub.calls.push(url.pathname);
  const h = new Headers(init?.headers);
  const m = url.pathname.match(/\/zalo-hub\/packs(?:\/([a-z_]+))?$/);
  if (!m) return Response.json({ code: "not_found" }, { status: 404 });
  if (!m[1]) {
    if (h.get("if-none-match") === hub.list.etag) return new Response(null, { status: 304 });
    return Response.json(hub.list);
  }
  if (hub.failPages) return Response.json({ ok: false, code: "source_unavailable" }, { status: 503 });
  const page = hub.pages[m[1]];
  return page ? Response.json(page) : Response.json(fx("packs.owner_knowledge.page").response_kind_unknown.body, { status: 404 });
}) as typeof fetch;
const deps = { fetch: fakeFetch };

const owner = { role: "owner" as const, modes: ["notebook"], userHash: HASH };

before(async () => {
  ctx = await bootWpTest({ HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", ACC);
  sync = await import("./sync.js");
  store = await import("./store.js");
  accounts = await import("../../config/account-store.js");
  const res = await app.request("/wp/config", {
    method: "PUT",
    headers: hdr(KEY),
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: 1, key_id: KEY, accounts: [fx("bundle.owner_agent").account] }),
  });
  assert.equal(res.status, 200);
  sync.stopPackSync(); // bundle đã xếp lịch kéo nền - test tự gọi
});

after(async () => {
  sync.stopPackSync();
  await ctx.close();
});

beforeEach(() => {
  sync.resetPackSyncMemory();
  hub.failPages = false;
  hub.calls = [];
});

const acc = async () => (await accounts.getAccount(ACC))!;

describe("pack sync (BC-3)", () => {
  it("kéo 2 kind đợt 1 từ Hub, bỏ qua kind đợt sau; đọc được khi là lượt chủ đúng mode + đúng user_hash", async () => {
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal(r.code, "ok");
    assert.deepEqual(r.pulled.sort(), ["notebook_meta", "owner_knowledge"]);
    assert.ok(!hub.calls.some((c) => c.endsWith("/packs/sales")), "kind enabled:false không bị kéo");
    const read = await store.readPack<{ text: string }>(KEY, ACC, "owner_knowledge", owner);
    assert.ok(read.ok);
    assert.equal(read.items.length, 3);
    assert.equal(read.pack.version, "v-1a2b3c4d");
    assert.equal(read.pack.asOf, "2026-10-01T09:10:00Z");
  });

  it("list 304 ⇒ không ghi gì (synced_at giữ nguyên, không gọi trang)", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const before1 = await store.getPackMeta(KEY, ACC, "owner_knowledge");
    hub.calls = [];
    await new Promise((r) => setTimeout(r, 5));
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal(r.code, "not_modified");
    assert.ok(!hub.calls.some((c) => /\/packs\/[a-z_]+$/.test(c)));
    assert.equal((await store.getPackMeta(KEY, ACC, "owner_knowledge"))!.syncedAt, before1!.syncedAt);
  });

  it("kéo lỗi (Hub 503 giữa chừng) ⇒ giữ nguyên bản cũ", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    hub.list = { ...hub.list, etag: '"p-new"', packs: hub.list.packs.map((p: Json) => (p.kind === "owner_knowledge" ? { ...p, version: "v-99999999" } : p)) };
    hub.failPages = true;
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal(r.code, "partial");
    const m = await store.getPackMeta(KEY, ACC, "owner_knowledge");
    assert.equal(m!.version, "v-1a2b3c4d", "bản cũ còn nguyên");
    assert.equal((await store.readPack(KEY, ACC, "owner_knowledge", owner)).ok, true);
  });

  it("vượt trần byte của tenant ⇒ capped, giữ bản cũ", async () => {
    hub.list = { ...hub.list, etag: '"p-cap"', packs: hub.list.packs.map((p: Json) => (p.kind === "owner_knowledge" ? { ...p, version: "v-cap00001" } : p)) };
    const r = await sync.syncAccountPacks(KEY, await acc(), { ...deps, capBytes: 50 });
    assert.equal(r.capped, true);
    assert.notEqual((await store.getPackMeta(KEY, ACC, "owner_knowledge"))!.version, "v-cap00001");
  });

  it("đọc gói: khách ⇒ not_owner_turn; thiếu mode ⇒ mode_not_allowed; user_hash khác ⇒ not_own_notebook", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const c1 = await store.readPack(KEY, ACC, "owner_knowledge", { role: "customer", modes: ["notebook"], userHash: HASH });
    assert.deepEqual(c1, { ok: false, code: "not_owner_turn" });
    const c2 = await store.readPack(KEY, ACC, "owner_knowledge", { role: "owner", modes: ["astro_self"], userHash: HASH });
    assert.deepEqual(c2, { ok: false, code: "mode_not_allowed" });
    const c3 = await store.readPack(KEY, ACC, "owner_knowledge", { role: "owner", modes: ["notebook"], userHash: "ab".repeat(32) });
    assert.deepEqual(c3, { ok: false, code: "not_own_notebook" });
    const c4 = await store.readPack(KEY, "100999", "owner_knowledge", owner);
    assert.deepEqual(c4, { ok: false, code: "pack_missing" }, "số khác không đọc chéo được");
  });

  it("chủ số của gói khác principal bundle ⇒ không lưu gì (owner_mismatch)", async () => {
    const saved = hub.list;
    hub.list = { ...saved, etag: '"p-mm"', owner_user_id_hash: "cd".repeat(32) };
    try {
      await store.deletePack(KEY, ACC, "owner_knowledge");
      const r = await sync.syncAccountPacks(KEY, await acc(), deps);
      assert.equal(r.code, "owner_mismatch");
      assert.equal(await store.getPackMeta(KEY, ACC, "owner_knowledge"), null);
    } finally {
      hub.list = saved;
    }
  });

  it("invalidate (SEAM-5): route đánh dấu stale ⇒ lần sync sau kéo lại dù list 304", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const body = fx("packs.invalidate").cell_request.body;
    // PHASE-0.88 L1-1: the same notice drops the cached MCP tools/list of this number
    const siteTools = await import("../mcp/site-tools.js");
    const mcpFetch = (async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }), { status: 200 })) as typeof fetch;
    await siteTools.listSiteTools({ keyId: KEY, accountId: ACC, principalHash: "ef".repeat(32), turnId: "t" }, { fetch: mcpFetch });
    const res = await app.request("/wp/packs/invalidate", { method: "POST", headers: hdr(KEY), body: JSON.stringify(body) });
    assert.equal(res.status, 202);
    assert.equal(siteTools.invalidateSiteTools(KEY, ACC), 0, "packs/invalidate đã xoá cache tool MCP của số này");
    const j = await json<{ kinds: string[]; marked: number }>(res);
    assert.deepEqual(j.kinds, ["owner_knowledge", "notebook_meta"]);
    assert.equal(j.marked, 2);
    sync.stopPackSync();
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.deepEqual(r.pulled.sort(), ["notebook_meta", "owner_knowledge"]);
    assert.equal((await store.getPackMeta(KEY, ACC, "owner_knowledge"))!.stale, false);
    const other = await app.request("/wp/packs/invalidate", { method: "POST", headers: hdr(999), body: JSON.stringify(body) });
    assert.equal(other.status, 404, "tenant khác không invalidate được số này");
    sync.stopPackSync();
  });

  it("GET /wp/brain/packs: chỉ metadata, không nội dung, không user_hash", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const res = await app.request(`/wp/brain/packs?account_id=${ACC}`, { headers: hdr(KEY) });
    const text = await res.text();
    const body = JSON.parse(text) as { items: { kind: string; version: string; bytes: number }[] };
    assert.deepEqual(body.items.map((i) => i.kind).sort(), ["notebook_meta", "owner_knowledge"]);
    assert.ok(body.items.every((i) => i.bytes > 0));
    assert.ok(!text.includes("Bảng giá"), "không lộ nội dung");
    assert.ok(!text.includes(HASH));
  });

  it("list báo enabled:false ⇒ xoá bản tại cell; bundle bỏ principal ⇒ xoá; gỡ số ⇒ xoá theo account", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const saved = hub.list;
    hub.list = { ...saved, etag: '"p-off"', packs: saved.packs.map((p: Json) => (p.kind === "notebook_meta" ? { kind: p.kind, enabled: false, reason: "turned_off" } : p)) };
    try {
      const r = await sync.syncAccountPacks(KEY, await acc(), deps);
      assert.deepEqual(r.deleted, ["notebook_meta"]);
    } finally {
      hub.list = saved;
    }
    const noOwner = { ...(await acc()), ownerAgent: null };
    const r2 = await sync.syncAccountPacks(KEY, noOwner, deps);
    assert.equal(r2.code, "disabled");
    assert.deepEqual(await store.listPacks(KEY, ACC), []);

    await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal((await store.listPacks(KEY, ACC)).length, 2);
    await accounts.deleteAccount(ACC);
    assert.deepEqual(await store.listPacks(KEY, ACC), [], "ACCOUNT_OWNED_TABLES dọn projection_packs");
  });
});
