import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, 111, "QR", "acc-qr");
});

after(async () => {
  await ctx.close();
});

const qr = (path: string) => app.request(path, { method: "POST", headers: hdr(111) });

describe("POST /wp/accounts/:id/qr", () => {
  it("runtime sinh mã ⇒ trả qr_base64 (bỏ tiền tố data URI), status pending_qr, audit qr.start", async () => {
    ctx.fake.setQr(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,QUJDREVG" });
    const res = await qr(`/wp/accounts/${id}/qr`);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, qr_base64: "QUJDREVG" });
    assert.ok(ctx.fake.callsOf("startQrLogin").some((c) => c.args[0] === id));
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount(id))?.status, "pending_qr");
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "qr.start" && e.accountId === id));
  });

  it("phiên đã success (login xong) ⇒ qr_base64 rỗng + status connected", async () => {
    ctx.fake.setQr(id, { status: "success" });
    const res = await qr(`/wp/accounts/${id}/qr`);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, qr_base64: "", status: "connected" });
  });

  it("phiên error/declined/timeout ⇒ 502 qr_unavailable kèm lý do", async () => {
    for (const s of [{ status: "error" as const, error: "mạng hỏng" }, { status: "declined" as const }, { status: "timeout" as const }]) {
      ctx.fake.setQr(id, s);
      const res = await qr(`/wp/accounts/${id}/qr`);
      assert.equal(res.status, 502, s.status);
      const body = await json(res);
      assert.equal(body.code, "qr_unavailable");
      assert.equal(body.help_code, "gateway_degraded");
      assert.match(String(body.message), new RegExp(s.status));
      if (s.status === "error") assert.match(String(body.message), /mạng hỏng/);
    }
  });

  it("account đang drain ⇒ 409 account_draining; account tắt ⇒ bật lại", async () => {
    const { updateAccount, getAccount } = await import("../../config/account-store.js");
    await updateAccount(id, { draining: true });
    const res = await qr(`/wp/accounts/${id}/qr`);
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "account_draining");
    await updateAccount(id, { draining: false, enabled: false });
    ctx.fake.setQr(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,QQ==" });
    assert.equal((await qr(`/wp/accounts/${id}/qr`)).status, 200);
    assert.equal((await getAccount(id))?.enabled, true);
  });

  it("chờ mã: trạng thái starting rồi mới waiting_scan vẫn trả được mã", async () => {
    ctx.fake.setQr(id, { status: "starting" });
    setTimeout(() => ctx.fake.setQr(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,TU9J" }), 250);
    const res = await qr(`/wp/accounts/${id}/qr`);
    assert.equal(res.status, 200);
    assert.equal((await json(res)).qr_base64, "TU9J");
  });
});

describe("POST /wp/accounts/:id/qr/reset", () => {
  it("dừng phiên, xoá credentials, logged_out + zalo_uid rỗng, cấp mã mới, audit qr.reset", async () => {
    const { setAccountStatus, getAccount } = await import("../../config/account-store.js");
    await setAccountStatus(id, "connected", "uid-cu");
    ctx.fake.setApi(id, {});
    ctx.fake.setQr(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,TU9J" });
    const before = ctx.fake.callsOf("deleteCredentials").length;
    const res = await qr(`/wp/accounts/${id}/qr/reset`);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, qr_base64: "TU9J", reset: true });
    assert.ok(ctx.fake.callsOf("stopAccount").some((c) => c.args[0] === id));
    assert.equal(ctx.fake.callsOf("deleteCredentials").length, before + 1);
    assert.equal(ctx.fake.running.has(id), false);
    const acc = await getAccount(id);
    assert.equal(acc?.status, "logged_out");
    assert.equal(acc?.zaloUid, "");
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "qr.reset" && e.accountId === id));
  });

  it("reset mà không sinh được mã ⇒ 502", async () => {
    ctx.fake.setQr(id, { status: "error", error: "x" });
    const res = await qr(`/wp/accounts/${id}/qr/reset`);
    assert.equal(res.status, 502);
    assert.equal((await json(res)).code, "qr_unavailable");
  });
});

describe("GET /wp/accounts/:id/qr-status", () => {
  const get = () => app.request(`/wp/accounts/${id}/qr-status`, { headers: hdr(111) });

  it("đang chạy ⇒ connected + zalo_uid từ runtime + bridge_version", async () => {
    ctx.fake.setApi(id, {});
    const body = await json(await get());
    assert.equal(body.ok, true);
    assert.equal(body.status, "connected");
    assert.equal(body.session_live, true);
    assert.equal(body.runtime_status, "connected");
    assert.equal(body.zalo_uid, `self-${id}`);
    assert.match(String(body.bridge_version), /^zalo-hub\//);
  });

  it("không chạy: idle + không credentials ⇒ logged_out; có credentials ⇒ expired; zalo_uid từ DB", async () => {
    ctx.fake.running.delete(id);
    ctx.fake.setQr(id, { status: "idle" });
    const { setAccountStatus } = await import("../../config/account-store.js");
    await setAccountStatus(id, "expired", "uid-db");
    const b1 = await json(await get());
    assert.equal(b1.status, "logged_out");
    assert.equal(b1.session_live, false);
    assert.equal(b1.zalo_uid, "uid-db");

    const cred = await import("../../zalo/zalo-credential-store.js");
    cred.saveCredentials(id, { cookie: {}, imei: "i", userAgent: "ua" });
    const b2 = await json(await get());
    assert.equal(b2.status, "expired");
    cred.deleteCredentials(id);
  });

  it("đang chờ quét ⇒ pending_qr + qr_base64", async () => {
    ctx.fake.setQr(id, { status: "waiting_scan", qrDataUri: "data:image/png;base64,WFla" });
    const body = await json(await get());
    assert.equal(body.status, "pending_qr");
    assert.equal(body.qr_base64, "WFla");
    assert.equal(body.runtime_status, "session_unavailable");
  });
});
