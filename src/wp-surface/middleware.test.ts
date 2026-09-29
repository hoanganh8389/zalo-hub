import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

// G-1a: hai lớp cổng `/wp/*` - Bearer cell secret rồi header tenant.
let ctx: WpTestContext;
let app: Hono<WpEnv>;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
});

after(async () => {
  await ctx.close();
});

describe("requireService (Bearer cell secret)", () => {
  it("không Bearer ⇒ 401 unauthorized, kể cả /wp/health", async () => {
    const res = await app.request("/wp/health");
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { ok: false, error: "unauthorized", code: "unauthorized" });
    assert.equal((await app.request("/wp/accounts", { headers: { "x-bizcity-key-id": "1" } })).status, 401);
  });

  it("Bearer sai ⇒ 401", async () => {
    for (const auth of ["Bearer sai", "Bearer test-cell-secre", "Bearer test-cell-secretX", "Basic dGVzdA==", "test-cell-secret"]) {
      const res = await app.request("/wp/health", { headers: { authorization: auth } });
      assert.equal(res.status, 401, auth);
    }
  });

  it("CELL_SECRET rỗng ⇒ bề mặt tắt: 401 mọi request dù Bearer đúng", async () => {
    const { buildWpApp } = await import("./app.js");
    const off = buildWpApp({ cellSecret: () => "" });
    assert.equal((await off.request("/wp/health", { headers: { authorization: "Bearer " } })).status, 401);
    assert.equal((await off.request("/wp/health", { headers: { authorization: "Bearer test-cell-secret" } })).status, 401);
    assert.equal((await off.request("/wp/accounts", { headers: hdr(111) })).status, 401);
    // Secret chỉ toàn khoảng trắng cũng là rỗng
    const blank = buildWpApp({ cellSecret: () => "   " });
    assert.equal((await blank.request("/wp/health", { headers: { authorization: "Bearer    " } })).status, 401);
  });

  it("Bearer đúng ⇒ /wp/health và /wp/metrics chạy KHÔNG cần header tenant", async () => {
    const h = await app.request("/wp/health", { headers: { authorization: "Bearer test-cell-secret" } });
    assert.equal(h.status, 200);
    assert.equal((await json(h)).ok, true);
    const m = await app.request("/wp/metrics", { headers: { authorization: "Bearer test-cell-secret" } });
    assert.equal(m.status, 200);
    assert.match(m.headers.get("content-type") ?? "", /text\/plain/);
  });

  it("đường ngoài /wp ⇒ 404", async () => {
    assert.equal((await app.request("/api/threads")).status, 404);
    assert.equal((await app.request("/")).status, 404);
  });
});

describe("requireTenant (X-BizCity-Key-Id)", () => {
  const auth = { authorization: "Bearer test-cell-secret" };

  it("thiếu key id ⇒ 401 tenant_missing", async () => {
    const res = await app.request("/wp/accounts", { headers: auth });
    assert.equal(res.status, 401);
    const body = await json(res);
    assert.equal(body.code, "tenant_missing");
    assert.equal(body.error, "tenant_missing");
    assert.equal(body.help_code, "zalo_hub_tenant_missing");
  });

  it("key id không phải số nguyên dương ⇒ 401 tenant_missing", async () => {
    for (const bad of ["0", "abc", "-5", "1.5", "01", " ", "1e3", "1234567890123456789", "1;DROP", "null"]) {
      const res = await app.request("/wp/accounts", { headers: { ...auth, "x-bizcity-key-id": bad } });
      assert.equal(res.status, 401, `key id "${bad}"`);
      assert.equal((await json(res)).code, "tenant_missing");
    }
  });

  it("/wp/diagnostics và /wp/tenants/me cũng cần tenant", async () => {
    assert.equal((await app.request("/wp/diagnostics?accountId=x", { headers: auth })).status, 401);
    assert.equal((await app.request("/wp/tenants/me", { headers: auth })).status, 401);
  });

  it("route lạ dưới /wp có tenant ⇒ 404 not_found", async () => {
    const res = await app.request("/wp/khong-co", { headers: hdr(111) });
    assert.equal(res.status, 404);
    assert.equal((await json(res)).code, "not_found");
  });

  it("key id hợp lệ ⇒ tenant được ghi + echo X-BizCity-Request-Id", async () => {
    const res = await app.request("/wp/tenants/me", { headers: hdr(111, { "x-bizcity-request-id": "abc-123" }) });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-bizcity-request-id"), "abc-123");
    const body = await json(res);
    assert.equal(body.key_id, 111);
    assert.equal(body.client_instance_id, "b2i_111");
    assert.equal(body.status, "active");
    assert.equal(body.config_version, 0);
  });

  it("thiếu request id ⇒ cell tự sinh hex", async () => {
    const h = hdr(111);
    delete h["x-bizcity-request-id"];
    const res = await app.request("/wp/tenants/me", { headers: h });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("x-bizcity-request-id") ?? "", /^[0-9a-f]{16}$/);
  });

  it("client instance rỗng không ghi đè giá trị đã có", async () => {
    const res = await app.request("/wp/tenants/me", { headers: hdr(111, { "x-bizcity-client-instance": "" }) });
    assert.equal((await json(res)).client_instance_id, "b2i_111");
    const res2 = await app.request("/wp/tenants/me", { headers: hdr(111, { "x-bizcity-client-instance": "b2i_moi" }) });
    assert.equal((await json(res2)).client_instance_id, "b2i_moi");
  });

  it("tenant đã xoá ⇒ 404 tenant_not_found, không hồi sinh", async () => {
    await app.request("/wp/tenants/me", { headers: hdr(999) });
    const { setTenantStatus, getTenant } = await import("../tenant/tenant-store.js");
    await setTenantStatus(999, "deleted");
    const res = await app.request("/wp/tenants/me", { headers: hdr(999) });
    assert.equal(res.status, 404);
    assert.equal((await json(res)).code, "tenant_not_found");
    assert.equal((await getTenant(999))?.status, "deleted");
  });
});

describe("accountOfTenant", () => {
  it("account của tenant khác ⇒ 404 account_not_found, cùng tenant ⇒ 200", async () => {
    const id = await createTenantAccount(app, 111, "Số 111");
    const khac = await app.request(`/wp/accounts/${id}/qr-status`, { headers: hdr(222) });
    assert.equal(khac.status, 404);
    assert.equal((await json(khac)).code, "account_not_found");
    const cung = await app.request(`/wp/accounts/${id}/qr-status`, { headers: hdr(111) });
    assert.equal(cung.status, 200);
  });

  it("registry lệch DB (fail-closed): registry nói thuộc tenant nhưng DB nói khác ⇒ null", async () => {
    const id = await createTenantAccount(app, 111, "Số lệch");
    const reg = await import("../tenant/tenant-registry.js");
    reg.setTenantOf(id, 222); // giả lập registry hỏng
    const res = await app.request(`/wp/accounts/${id}/qr-status`, { headers: hdr(222) });
    assert.equal(res.status, 404);
    reg.setTenantOf(id, 111);
  });

  it("newAccountId sinh chuỗi số như zca", async () => {
    const { newAccountId } = await import("./middleware.js");
    const a = newAccountId();
    const b = newAccountId();
    assert.match(a, /^\d{13,}$/);
    assert.notEqual(a, b);
  });
});
