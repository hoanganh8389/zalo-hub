// @axis twin-agent-axis@1 pack projection-pack@1
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { SQLITE_PROJECTION_PACKS, SQLITE_PROJECTION_PACKS_PRINCIPAL } from "../../db/migrations/twin-agent-axis-schema.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../../wp-surface/middleware.js";

/**
 * PHASE-0.87 W2-9 (projection-pack@1.2.0, fixture `taa/packs.principal.json`, doc 50 §8 #10): one number, the owner +
 * two staff members (bundle `taa/bundle.owner_agent.staff.json`). Packs of the three coexist (key has user_hash);
 * every list/page call carries `principal=<hash>`; a staff member never reads the owner's or another staff member's
 * per-person pack (`not_own_notebook`); site-wide kinds are stored once (user_hash '') and read by whoever has the mode;
 * a staff member removed from the bundle loses their packs on the next sync; migration 015 keeps old rows.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let sync: typeof import("./sync.js");
let store: typeof import("./store.js");
let accounts: typeof import("../../config/account-store.js");

const KEY = 8;
const ACC = "100001";
const BUNDLE = fx("bundle.owner_agent.staff").account;
const OWNER = BUNDLE.owner_agent.principal.user_hash as string;
const [A, B, C] = (BUNDLE.owner_agent.staff as { user_hash: string }[]).map((s) => s.user_hash) as [string, string, string];

const ownerList = fx("packs.list").response.body as Json;
const staffAList = fx("packs.principal").response_list.body as Json;
const staffBList: Json = {
  ...staffAList,
  owner_user_id_hash: B,
  etag: '"p-b"',
  packs: [
    ...staffAList.packs.filter((p: Json) => p.kind !== "sales"),
    { kind: "sales", audience: "owner_agent", mode: "sales", version: "v-5a1e5000", as_of: "2026-10-01T08:59:00Z", bytes: 400, items: 3, enabled: true },
  ],
};
const okPage = fx("packs.owner_knowledge.page").response.body as Json;
const metaPage = fx("packs.notebook_meta.page").response.body as Json;
const salesPage = fx("packs.business.pages").pages.sales as Json;

/** Each principal's notebook has its own text so a cross read would be visible */
const pageFor = (hash: string, kind: string): Json | null => {
  const who = hash === OWNER ? "chủ" : hash === A ? "nhân sự A" : "nhân sự B";
  if (kind === "owner_knowledge") return { ...okPage, version: `v-ok-${hash.slice(0, 4)}`, items: okPage.items.map((i: Json) => ({ ...i, text: `[${who}] ${i.text}` })) };
  if (kind === "notebook_meta") return { ...metaPage, version: `v-nm-${hash.slice(0, 4)}` };
  if (kind === "sales") return salesPage;
  return null;
};

const hub = { calls: [] as { path: string; principal: string | null }[], unknownPrincipal: false };
const fakeFetch = (async (input: Parameters<typeof fetch>[0]) => {
  const url = new URL(String(input));
  const principal = url.searchParams.get("principal");
  hub.calls.push({ path: url.pathname, principal });
  const m = url.pathname.match(/\/zalo-hub\/packs(?:\/([a-z_]+))?$/);
  if (!m) return Response.json({ code: "not_found" }, { status: 404 });
  if (hub.unknownPrincipal && principal !== OWNER) return Response.json(fx("packs.principal").response_unknown_principal.body, { status: 403 });
  if (!m[1]) {
    if (principal === OWNER) return Response.json(ownerList);
    if (principal === A) return Response.json(staffAList);
    if (principal === B) return Response.json(staffBList);
    return Response.json(fx("packs.principal").response_unknown_principal.body, { status: 403 });
  }
  const page = pageFor(principal ?? "", m[1]);
  return page ? Response.json(page) : Response.json({ ok: false, code: "kind_unknown" }, { status: 404 });
}) as typeof fetch;
const deps = { fetch: fakeFetch };

const reader = (role: "owner" | "staff", userHash: string, modes: string[]) => ({ role, modes, userHash });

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
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.2", version: 1, key_id: KEY, accounts: [BUNDLE] }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  sync.stopPackSync();
});

after(async () => {
  sync.stopPackSync();
  await ctx.close();
});

beforeEach(() => {
  sync.resetPackSyncMemory();
  hub.calls = [];
  hub.unknownPrincipal = false;
});

const acc = async () => (await accounts.getAccount(ACC))!;

describe("packs per principal (W2-9)", () => {
  it("packPrincipalsOf: chủ trước, nhân sự có mode gói; nhân sự không mode bị bỏ", async () => {
    const ps = sync.packPrincipalsOf((await acc()).ownerAgent);
    assert.deepEqual(ps.map((p) => p.role), ["owner", "staff", "staff"]);
    assert.deepEqual(ps.map((p) => p.userHash), [OWNER, A, B]);
    assert.ok(!ps.some((p) => p.userHash === C));
  });

  it("một lần sync: mỗi lời gọi mang principal (cả chủ); gói của chủ + A + B cùng tồn tại; sales lưu MỘT bản (user_hash '')", async () => {
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal(r.code, "ok", JSON.stringify(r));
    assert.deepEqual(r.principals, [{ role: "owner", code: "ok" }, { role: "staff", code: "ok" }, { role: "staff", code: "ok" }]);
    assert.ok(hub.calls.length > 0 && hub.calls.every((c) => c.principal !== null && c.principal !== ""), "mọi lời gọi có principal");
    assert.deepEqual([...new Set(hub.calls.filter((c) => c.path.endsWith("/packs")).map((c) => c.principal))], [OWNER, A, B]);
    assert.ok(!hub.calls.some((c) => c.principal === C), "nhân sự không mode không bị kéo");

    const rows = await store.listPacks(KEY, ACC);
    const ok = rows.filter((p) => p.kind === "owner_knowledge").map((p) => p.userHash).sort();
    assert.deepEqual(ok, [OWNER, A, B].sort());
    const sales = rows.filter((p) => p.kind === "sales");
    assert.equal(sales.length, 1);
    assert.equal(sales[0]!.userHash, store.SITE_PACK_HASH);
  });

  it("đọc: mỗi người chỉ đọc sổ của mình; A không đọc sổ chủ/B (not_own_notebook); gói toàn site theo mode", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const own = await store.readPack<{ text: string }>(KEY, ACC, "owner_knowledge", reader("staff", A, ["notebook"]));
    assert.ok(own.ok);
    assert.ok(own.items.every((i) => i.text.startsWith("[nhân sự A]")));
    const ownerRead = await store.readPack<{ text: string }>(KEY, ACC, "owner_knowledge", reader("owner", OWNER, ["notebook"]));
    assert.ok(ownerRead.ok && ownerRead.items.every((i) => i.text.startsWith("[chủ]")));

    // A thử đọc bằng hash của người khác không có cách nào (hash đến từ resolveTurnRole) - mô phỏng gói chỉ còn của người khác
    const ghost = "dd".repeat(32);
    assert.deepEqual(await store.readPack(KEY, ACC, "owner_knowledge", reader("staff", ghost, ["notebook"])), { ok: false, code: "not_own_notebook" });
    assert.deepEqual(await store.readPack(KEY, ACC, "notebook_meta", reader("staff", ghost, ["notebook"])), { ok: false, code: "not_own_notebook" });

    // sales: B (supervisor) đọc được, A (không mode sales) bị chặn, khách bị chặn
    assert.equal((await store.readPack(KEY, ACC, "sales", reader("staff", B, ["sales"]))).ok, true);
    assert.deepEqual(await store.readPack(KEY, ACC, "sales", reader("staff", A, ["notebook", "astro_self"])), { ok: false, code: "mode_not_allowed" });
    assert.deepEqual(await store.readPack(KEY, ACC, "sales", { role: "customer", modes: ["sales"], userHash: B }), { ok: false, code: "not_owner_turn" });
  });

  it("A với mode nhưng chưa có gói của mình (chỉ chủ/B có) ⇒ not_own_notebook, không lộ gói người khác", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    await store.deletePack(KEY, ACC, "owner_knowledge", A);
    const r = await store.readPack(KEY, ACC, "owner_knowledge", reader("staff", A, ["notebook"]));
    assert.deepEqual(r, { ok: false, code: "not_own_notebook" });
  });

  it("site trả 403 not_own_notebook cho nhân sự (site cũ/chưa đồng bộ) ⇒ partial, gói của chủ vẫn kéo, gói cũ của nhân sự giữ", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    sync.resetPackSyncMemory();
    hub.unknownPrincipal = true;
    const r = await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.equal(r.code, "partial");
    assert.deepEqual(r.principals.map((p) => p.code), ["ok", "hub_unreachable", "hub_unreachable"]);
    assert.ok(await store.getPackMeta(KEY, ACC, "owner_knowledge", A), "bản cũ của A còn");
    assert.ok(await store.getPackMeta(KEY, ACC, "sales", ""), "gói toàn site không bị xoá khi một danh sách không đọc được");
  });

  it("bỏ B khỏi bundle ⇒ lần sync sau xoá gói riêng của B, giữ của chủ + A; tắt cả khối ⇒ xoá hết; gỡ số ⇒ xoá theo account", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const a = await acc();
    const noB = { ...a, ownerAgent: { ...a.ownerAgent!, staff: a.ownerAgent!.staff!.filter((s) => s.userHash !== B) } };
    await sync.syncAccountPacks(KEY, noB, deps);
    const hashes = new Set((await store.listPacks(KEY, ACC)).map((p) => p.userHash));
    assert.ok(!hashes.has(B), "gói của B đã rời cell");
    assert.ok(hashes.has(OWNER) && hashes.has(A));
    // B was the only one with sales enabled ⇒ the site-wide copy goes too (every list read, none enables it)
    assert.equal(await store.getPackMeta(KEY, ACC, "sales", ""), null);

    const off = { ...a, ownerAgent: { ...a.ownerAgent!, enabled: false } };
    assert.equal((await sync.syncAccountPacks(KEY, off, deps)).code, "disabled");
    assert.deepEqual(await store.listPacks(KEY, ACC), []);

    await sync.syncAccountPacks(KEY, await acc(), deps);
    assert.ok((await store.listPacks(KEY, ACC)).length >= 5);
    await store.deleteTenantPacks(KEY);
    assert.deepEqual(await store.listPacks(KEY, ACC), [], "xoá tenant dọn mọi principal");
  });

  it("GET /wp/brain/packs: nói gói của ai (site/owner/staff), không lộ user_hash", async () => {
    await sync.syncAccountPacks(KEY, await acc(), deps);
    const res = await app.request(`/wp/brain/packs?account_id=${ACC}`, { headers: hdr(KEY) });
    const text = await res.text();
    const body = JSON.parse(text) as { items: { kind: string; principal: string }[] };
    assert.deepEqual([...new Set(body.items.map((i) => i.principal))].sort(), ["owner", "site", "staff"]);
    for (const h of [OWNER, A, B]) assert.ok(!text.includes(h), "không lộ hash");
    const ov = await json<{ accounts: { owner_agent: Json }[] }>(await app.request("/wp/brain/overview", { headers: hdr(KEY) }));
    assert.equal(ov.accounts[0]!.owner_agent.staff_total, 3);
    assert.equal(ov.accounts[0]!.owner_agent.staff_with_modes, 2);
  });
});

describe("migration 015 (W2-9)", () => {
  it("dòng cũ giữ nguyên: gói của chủ giữ user_hash, gói toàn site chuyển về ''; khoá mới cho phép 2 người cùng kind", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(SQLITE_PROJECTION_PACKS);
    const ins = db.prepare("INSERT INTO projection_packs (tenant_id, account_id, kind, user_hash, items, synced_at) VALUES (?, ?, ?, ?, '[]', 'x')");
    ins.run(7, ACC, "owner_knowledge", OWNER);
    ins.run(7, ACC, "sales", OWNER);
    assert.throws(() => ins.run(7, ACC, "owner_knowledge", A), /UNIQUE|PRIMARY/i, "khoá cũ: một kind một dòng");
    db.exec(SQLITE_PROJECTION_PACKS_PRINCIPAL);
    const rows = db.prepare("SELECT kind, user_hash FROM projection_packs ORDER BY kind").all() as { kind: string; user_hash: string }[];
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "owner_knowledge", user_hash: OWNER }, { kind: "sales", user_hash: "" }]);
    db.prepare("INSERT INTO projection_packs (tenant_id, account_id, kind, user_hash, items, synced_at) VALUES (?, ?, ?, ?, '[]', 'x')").run(7, ACC, "owner_knowledge", A);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM projection_packs WHERE kind = 'owner_knowledge'").get() as { n: number }).n, 2);
    db.close();
  });
});
