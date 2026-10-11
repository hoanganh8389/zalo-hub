// @axis twin-agent-axis@1 pack projection-pack@1
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.87 BC-15 (D-TAA-7, fixture `taa/packs.customers.person.json`): a CRM lead/agent gets `customers` scoped to their
 * assigned contacts. The cell keeps that slice under their user_hash, the shop copy under '' for admin/supervisor/owner,
 * and a lead/agent NEVER falls back to the shop copy - not even when their first pull fails.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let sync: typeof import("./sync.js");
let store: typeof import("./store.js");

const KEY = 9;
const ACC = "100001";
const OWNER = "ab".repeat(32);
const LEAD = fx("packs.customers.person").response_list.body.owner_user_id_hash as string;

const shopPage = fx("packs.business.pages").pages.customers as Json;
const personList = fx("packs.customers.person").response_list.body as Json;
const personPage = fx("packs.customers.person").response_page.body as Json;
const shopListFor = (hash: string): Json => ({
  ...fx("packs.customers.person").response_list_shop_scope.body,
  owner_user_id_hash: hash,
  etag: `"p-shop-${hash.slice(0, 4)}"`,
  packs: [{ ...fx("packs.customers.person").response_list_shop_scope.body.packs[0], version: shopPage.version }],
});

const hub = { leadScope: "person" as "person" | "shop", failLeadPage: false };
const fakeFetch = (async (input: Parameters<typeof fetch>[0]) => {
  const url = new URL(String(input));
  const principal = url.searchParams.get("principal") ?? "";
  const kind = url.pathname.match(/\/zalo-hub\/packs(?:\/([a-z_]+))?$/)?.[1];
  if (!kind) {
    if (principal === LEAD) return Response.json(hub.leadScope === "person" ? personList : shopListFor(LEAD));
    return Response.json(shopListFor(principal));
  }
  if (principal === LEAD && hub.leadScope === "person") {
    return hub.failLeadPage ? Response.json({ ok: false, code: "source_unavailable" }, { status: 503 }) : Response.json(personPage);
  }
  return Response.json(shopPage);
}) as typeof fetch;
const deps = { fetch: fakeFetch };

const account = {
  id: ACC,
  ownerAgent: {
    enabled: true,
    principal: { userHash: OWNER, modes: ["customers"], uidVerifiedAt: null },
    staff: [{ userHash: LEAD, uid: "2222222222222222222", modes: ["customers"], uidVerifiedAt: null }],
    capture: { files: true, remember: true },
    ownerKnowledgeRef: "",
  },
} as never;

const read = (userHash: string, role: "owner" | "staff") =>
  store.readPack<{ contact_ref: string; name: string }>(KEY, ACC, "customers", { role, modes: ["customers"], userHash });

before(async () => {
  ctx = await bootWpTest({ HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
  await createTenantAccount(ctx.app, KEY, "Shop Hoa", ACC);
  sync = await import("./sync.js");
  store = await import("./store.js");
  sync.stopPackSync();
});

after(async () => {
  sync.stopPackSync();
  await ctx.close();
});

beforeEach(async () => {
  sync.resetPackSyncMemory();
  hub.leadScope = "person";
  hub.failLeadPage = false;
  await store.deletePack(KEY, ACC, "customers");
});

describe("customers theo người (BC-15, D-TAA-7)", () => {
  it("chủ đọc bản chung của shop; lead chỉ đọc khách được giao cho mình", async () => {
    await sync.syncAccountPacks(KEY, account, deps);
    const owner = await read(OWNER, "owner");
    assert.ok(owner.ok);
    assert.deepEqual(owner.items.map((c) => c.contact_ref), shopPage.items.map((c: Json) => c.contact_ref));
    const lead = await read(LEAD, "staff");
    assert.ok(lead.ok);
    assert.deepEqual(lead.items.map((c) => c.contact_ref), ["crm:731"]);
    assert.ok(!lead.items.some((c) => c.name === "Nguyễn Thị Lan"), "không thấy khách của shop");
  });

  it("lần kéo đầu của lead hỏng ⇒ 'chưa có dữ liệu', KHÔNG rơi về bản chung của shop", async () => {
    hub.failLeadPage = true;
    await sync.syncAccountPacks(KEY, account, deps);
    assert.ok((await read(OWNER, "owner")).ok, "bản chung vẫn có cho chủ");
    const lead = await read(LEAD, "staff");
    assert.equal(lead.ok, false);
    assert.equal(!lead.ok && lead.code, "pack_missing");
    hub.failLeadPage = false;
    sync.resetPackSyncMemory();
    await sync.syncAccountPacks(KEY, account, deps);
    const after2 = await read(LEAD, "staff");
    assert.ok(after2.ok && after2.items.length === 1, "lần sau kéo được thì có dữ liệu riêng");
  });

  it("site đổi lead về scope shop (vd thăng supervisor) ⇒ bản riêng bị xoá, lead đọc bản chung", async () => {
    await sync.syncAccountPacks(KEY, account, deps);
    assert.ok(await store.getPackMeta(KEY, ACC, "customers", LEAD, true));
    hub.leadScope = "shop";
    sync.resetPackSyncMemory();
    await sync.syncAccountPacks(KEY, account, deps);
    assert.equal(await store.getPackMeta(KEY, ACC, "customers", LEAD, true), null);
    const lead = await read(LEAD, "staff");
    assert.ok(lead.ok && lead.items.length === shopPage.items.length);
  });

  it("fixture: list mang scope person, trang đi qua cleaner nguyên vẹn", async () => {
    const { parsePackList } = await import("./hub-pack-client.js");
    const { cleanPackItems } = await import("./pack-items.js");
    assert.equal(parsePackList(personList)?.packs[0]?.scope, "person");
    assert.equal(parsePackList(fx("packs.customers.person").response_list_shop_scope.body)?.packs[0]?.scope, "shop");
    assert.deepEqual(cleanPackItems("customers", personPage.items), personPage.items);
  });
});
