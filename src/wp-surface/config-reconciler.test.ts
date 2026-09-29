import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

/**
 * D-ZA-2 (doc 22 §4): cell KÉO cấu hình qua Hub `POST /zalo-hub/config-pull`. Hub giả tiêm qua `deps.fetch`.
 *
 * MUTATION CHECK (chỉ trên bản sao riêng): bỏ `Bearer ${env.CELL_SECRET}` ⇒ test header đỏ; áp bundle khi Hub trả
 * `unchanged` ⇒ test "unchanged" đỏ; xoá nhánh giữ cấu hình khi Hub lỗi ⇒ test lỗi đỏ.
 */
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let rec: typeof import("./config-reconciler.js");
let tenants: typeof import("../tenant/tenant-store.js");
let db: typeof import("../db/index.js");
let acc: string;

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let calls: Call[] = [];
let reply: () => Response = () => new Response("{}", { status: 500 });
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  calls.push({ url: String(input), headers, body: JSON.parse(String(init?.body ?? "{}")) });
  return reply();
}) as typeof fetch;

const bundle = (version: number, prompt = "Bạn là tư vấn viên.") => ({
  contract: "zalo-hub-bridge/1.0",
  version,
  key_id: 444,
  accounts: [{ account_id: acc, label: "Số A", agent_ref: "guru:1", mode: "auto" }],
  agents: [{ ref: "guru:1", name: "Tư vấn", system_prompt: prompt }],
});
const hubSays = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  acc = await createTenantAccount(app, 444, "Số A", "acc-reconcile-1");
  rec = await import("./config-reconciler.js");
  tenants = await import("../tenant/tenant-store.js");
  db = await import("../db/index.js");
});
after(async () => {
  await ctx.close();
});
beforeEach(() => {
  calls = [];
  rec.resetReconcilerMemory();
});

describe("D-ZA-2 reconcileTenant", () => {
  it("gọi Hub đúng route + Bearer cell secret + cell id; không có cấu hình ⇒ áp bundle kéo về, ghi mốc nguồn và mốc đối soát", async () => {
    reply = hubSays({ ok: true, code: "ok", version: 3, source_updated_at: 1790000000, config_bundle: bundle(3) });
    const r = await rec.reconcileTenant(444, { fetch: fakeFetch });
    assert.deepEqual(r, { code: "applied", version: 3 });
    assert.equal(calls[0]!.url, "http://127.0.0.1:1/wp-json/bizcity/v1/zalo-hub/config-pull");
    assert.equal(calls[0]!.headers.authorization, "Bearer test-cell-secret");
    assert.equal(calls[0]!.headers["x-bizcity-cell-id"], "zh-test-1");
    assert.deepEqual(calls[0]!.body, { key_id: 444, have_version: 0 });
    const t = await tenants.getTenant(444);
    assert.equal(t!.configVersion, 3);
    const row = await db.getDb().get<{ s: string; c: string }>("SELECT config_source_updated_at AS s, config_checked_at AS c FROM tenants WHERE key_id = ?", [444]);
    assert.equal(row!.s, new Date(1790000000 * 1000).toISOString());
    assert.ok(row!.c);
    const audit = await db.getDb().get<{ action: string; actor: string }>("SELECT action, actor FROM audit_log WHERE tenant_id = ? AND action = 'config.pull'", [444]);
    assert.equal(audit!.actor, "cell");
  });

  it("Hub báo unchanged ⇒ không áp gì, chỉ cập nhật mốc đối soát; gửi đúng have_version", async () => {
    reply = hubSays({ ok: true, code: "unchanged", version: 3, source_updated_at: 1790000000 });
    const r = await rec.reconcileTenant(444, { fetch: fakeFetch });
    assert.equal(r.code, "unchanged");
    assert.equal(calls[0]!.body.have_version, 3);
    assert.equal((await tenants.getTenant(444))!.configVersion, 3);
  });

  it("Bot Studio đổi ⇒ version mới được áp; version cũ hơn (Hub cache lệch) không lùi cấu hình", async () => {
    reply = hubSays({ ok: true, code: "ok", version: 4, config_bundle: bundle(4, "Persona mới.") });
    assert.equal((await rec.reconcileTenant(444, { fetch: fakeFetch })).code, "applied");
    reply = hubSays({ ok: true, code: "ok", version: 2, config_bundle: bundle(2, "Persona cũ.") });
    assert.equal((await rec.reconcileTenant(444, { fetch: fakeFetch })).code, "unchanged");
    assert.equal((await tenants.getTenant(444))!.configVersion, 4);
  });

  it("Hub lỗi / không tới được / bundle hỏng ⇒ giữ nguyên cấu hình, trả mã lỗi, không ném", async () => {
    reply = hubSays({ ok: false, code: "site_pull_unsupported" }, 502);
    assert.equal((await rec.reconcileTenant(444, { fetch: fakeFetch })).code, "site_pull_unsupported");
    reply = () => {
      throw new TypeError("fetch failed");
    };
    assert.equal((await rec.reconcileTenant(444, { fetch: fakeFetch })).code, "hub_unreachable");
    reply = hubSays({ ok: true, code: "ok", version: 9, config_bundle: { contract: "x", version: "khong-phai-so" } });
    assert.equal((await rec.reconcileTenant(444, { fetch: fakeFetch })).code, "invalid_bundle");
    assert.equal((await tenants.getTenant(444))!.configVersion, 4);
  });

  it("tenant không tồn tại / đã xoá ⇒ không gọi Hub", async () => {
    assert.equal((await rec.reconcileTenant(999, { fetch: fakeFetch })).code, "tenant_inactive");
    assert.equal(calls.length, 0);
  });
});

describe("D-ZA-2 kích hoạt", () => {
  it("tin đến: tenant đã có cấu hình ⇒ không gọi Hub; tenant chưa có ⇒ kéo một lần mỗi phút", async () => {
    assert.equal(await rec.reconcileIfUnconfigured(acc, { fetch: fakeFetch }), null, "444 đã có v4");
    assert.equal(calls.length, 0);

    const fresh = await createTenantAccount(app, 555, "Số mới", "acc-reconcile-2");
    let now = 1_000_000;
    reply = hubSays({ ok: false, code: "busy" }, 502);
    assert.equal(await rec.reconcileIfUnconfigured(fresh, { fetch: fakeFetch, now: () => now }), "busy");
    now += 30_000;
    assert.equal(await rec.reconcileIfUnconfigured(fresh, { fetch: fakeFetch, now: () => now }), null, "trong 60 s không hỏi lại");
    assert.equal(calls.length, 1);
    now += 31_000;
    reply = hubSays({ ok: true, code: "ok", version: 1, config_bundle: { ...bundle(1), key_id: 555, accounts: [{ account_id: fresh, label: "Số mới", mode: "manual" }] } });
    assert.equal(await rec.reconcileIfUnconfigured(fresh, { fetch: fakeFetch, now: () => now }), "applied");
    now += 120_000;
    assert.equal(await rec.reconcileIfUnconfigured(fresh, { fetch: fakeFetch, now: () => now }), null, "đã có cấu hình ⇒ nhớ trong bộ nhớ");
    assert.equal(calls.length, 2);
    assert.equal(await rec.reconcileIfUnconfigured("acc-khong-co-tenant", { fetch: fakeFetch }), null, "tenant 0 (đơn chủ) không kéo");
  });

  it("đối soát định kỳ đi qua mọi tenant đang có số trên cell", async () => {
    reply = hubSays({ ok: true, code: "unchanged", version: 4 });
    const r = await rec.reconcileAllTenants({ fetch: fakeFetch });
    assert.deepEqual(Object.keys(r).map(Number).sort(), [444, 555]);
    assert.deepEqual(calls.map((c) => c.body.key_id).sort(), [444, 555]);
  });
});
