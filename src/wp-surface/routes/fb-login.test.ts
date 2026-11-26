// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7 — route đăng nhập nick Facebook: luồng THẬT (FbLoginFlow) chạy với bridge giả
// (fixture .mjs), DB test thật. Kiểm: 2FA, checkpoint, uid trùng, số Zalo bị từ chối, không lộ mật khẩu / cookie.
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

const FAKE = fileURLToPath(new URL("../../facebook/fb-fake-bridge.fixture.mjs", import.meta.url));
const KEY = 321;
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let mode = "login-2fa";
const started: string[] = [];

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  const { env } = await import("../../config/env.js");
  env.FB_PERSONAL_ENABLED = true;
  const { FbLoginFlow } = await import("../../facebook/fb-login-flow.js");
  const { macDinhFbLoginDeps, useFbLoginDeps } = await import("./fb-login.js");
  const fbMgr = await import("../../facebook/fb-account-manager.js");
  fbMgr.setFbManagerDeps({ enabled: () => true, spawnBridge: () => { started.push("spawn"); throw new Error("không spawn trong test"); } });
  useFbLoginDeps({ ...macDinhFbLoginDeps, newFlow: () => new FbLoginFlow(process.execPath, { args: [FAKE, mode] }) });
  await createTenantAccount(app, KEY, "Zalo", "1711111111200");
  await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 1, key_id: KEY, accounts: [], accepts_platforms: ["facebook_personal"] }) });
  for (const id of ["1711111111201", "1711111111202", "1711111111203", "1711111111204", "1711111111205"]) {
    const r = await app.request("/wp/accounts", { method: "POST", headers: hdr(KEY), body: JSON.stringify({ label: "FB", account_id: id, platform: "facebook_personal" }) });
    assert.equal(r.status, 200);
  }
});
after(async () => { await ctx.close(); });

const post = (id: string, body: unknown) => app.request(`/wp/accounts/${id}/fb-login`, { method: "POST", headers: hdr(KEY), body: JSON.stringify(body) });

describe("POST /wp/accounts/:id/fb-login", () => {
  it("start ⇒ need_code (Cell tự điền email + mật khẩu) ⇒ submit mã ⇒ success; phiên mã hoá trên đĩa, fb_uid ghi DB", async () => {
    const r1 = await post("1711111111201", { action: "start", identifier: "nick@phu.vn", password: "MatKhau-Bi-Mat" });
    const b1 = await json<{ login: { status: string; fields: { id: string }[] } }>(r1);
    assert.equal(b1.login.status, "need_code");
    assert.deepEqual(b1.login.fields.map((f) => f.id), ["code"]);
    const st = await json<{ login: { status: string } }>(await app.request("/wp/accounts/1711111111201/fb-login-status", { headers: hdr(KEY) }));
    assert.equal(st.login.status, "need_code");
    const r2 = await post("1711111111201", { action: "submit", input: { code: "123456" } });
    const raw = await r2.text();
    assert.deepEqual(JSON.parse(raw), { ok: true, login: { status: "success", uid: "100001" } });
    assert.ok(!raw.includes("SECRETXS"), "không trả cookie");
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount("1711111111201"))!.fbUid, "100001");
    const { fbSessionPath, loadFbSession } = await import("../../facebook/fb-session-store.js");
    const onDisk = fs.readFileSync(fbSessionPath("1711111111201"), "utf8");
    assert.ok(!onDisk.includes("SECRETXS") && !onDisk.includes("100001"), "file phiên đã mã hoá");
    assert.equal(loadFbSession("1711111111201")!.cookies.xs, "SECRETXS");
  });

  it("audit không chứa email / mật khẩu / mã", async () => {
    const { listAudit } = await import("../../tenant/audit-log.js");
    const rows = JSON.stringify(await listAudit(KEY));
    assert.ok(rows.includes("fb_login.start.need_code") && rows.includes("fb_login.submit.success"));
    for (const s of ["nick@phu.vn", "MatKhau-Bi-Mat", "123456"]) assert.ok(!rows.includes(s), s);
  });

  it("uid đã thuộc nick khác ⇒ error, không lưu phiên", async () => {
    mode = "login-approve";
    const r1 = await json<{ login: { status: string } }>(await post("1711111111202", { action: "start", identifier: "a@b.c", password: "x" }));
    assert.equal(r1.login.status, "waiting_approval");
    const r2 = await json<{ login: { status: string; message: string } }>(await post("1711111111202", { action: "wait" }));
    assert.equal(r2.login.status, "error");
    assert.match(r2.login.message, /đã được nối ở nơi khác/);
    const { hasFbSession } = await import("../../facebook/fb-session-store.js");
    assert.equal(hasFbSession("1711111111202"), false);
  });

  it("checkpoint ⇒ trạng thái nick checkpoint", async () => {
    mode = "login-checkpoint";
    const r = await json<{ login: { status: string } }>(await post("1711111111203", { action: "start", identifier: "a@b.c", password: "x" }));
    assert.equal(r.login.status, "checkpoint");
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount("1711111111203"))!.status, "checkpoint");
  });

  it("hãm thử lại: 2 lượt hỏng trong 30 phút ⇒ lượt thứ 3 bị chặn, không gọi Facebook", async () => {
    mode = "login-checkpoint";
    const { fbLoginCooldownMs } = await import("../../facebook/fb-login-registry.js");
    // nick ...203 đã hỏng 1 lần ở test checkpoint phía trên
    const r2 = await json<{ login: { status: string } }>(await post("1711111111203", { action: "start", identifier: "a@b.c", password: "x" }));
    assert.equal(r2.login.status, "checkpoint");
    assert.ok(fbLoginCooldownMs("1711111111203") > 0);
    const r3 = await json<{ login: { status: string; message: string } }>(await post("1711111111203", { action: "start", identifier: "a@b.c", password: "x" }));
    assert.equal(r3.login.status, "error");
    assert.match(r3.login.message, /Đợi khoảng \d+ phút/);
  });

  it("cookie phiên (đường dự phòng) ⇒ success, phiên mã hoá trên đĩa, fb_uid ghi DB, không trả / không ghi cookie", async () => {
    const raw = await (await post("1711111111204", { action: "cookies", cookies: { c_user: "100077700000004", xs: "SECRETXS4", datr: "DATR4" } })).text();
    assert.deepEqual(JSON.parse(raw), { ok: true, login: { status: "success", uid: "100077700000004" } });
    assert.ok(!raw.includes("SECRETXS4"));
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount("1711111111204"))!.fbUid, "100077700000004");
    const { fbSessionPath, loadFbSession } = await import("../../facebook/fb-session-store.js");
    const onDisk = fs.readFileSync(fbSessionPath("1711111111204"), "utf8");
    assert.ok(!onDisk.includes("SECRETXS4"), "file phiên đã mã hoá");
    assert.equal(loadFbSession("1711111111204")!.cookies.xs, "SECRETXS4");
    const { listAudit } = await import("../../tenant/audit-log.js");
    const rows = JSON.stringify(await listAudit(KEY));
    assert.ok(rows.includes("fb_login.cookies.success"));
    assert.ok(!rows.includes("SECRETXS4") && !rows.includes("DATR4"), "audit không chứa cookie");
  });

  it("cookie sai (c_user không phải số) ⇒ error có hướng dẫn, không lưu phiên", async () => {
    const r = await json<{ login: { status: string; message: string } }>(await post("1711111111205", { action: "cookies", cookies: { c_user: "c_user", xs: "abc" } }));
    assert.equal(r.login.status, "error");
    assert.match(r.login.message, /dãy chữ số/);
    const { hasFbSession } = await import("../../facebook/fb-session-store.js");
    assert.equal(hasFbSession("1711111111205"), false);
  });

  it("cookie của uid đã gắn với nick khác ⇒ error, không lưu phiên", async () => {
    const r = await json<{ login: { status: string; message: string } }>(await post("1711111111205", { action: "cookies", cookies: { c_user: "100077700000004", xs: "abc" } }));
    assert.equal(r.login.status, "error");
    assert.match(r.login.message, /đã được nối ở nơi khác/);
    const { hasFbSession } = await import("../../facebook/fb-session-store.js");
    assert.equal(hasFbSession("1711111111205"), false);
  });

  it("số Zalo ⇒ 409 platform_mismatch; body sai ⇒ 400 không dội lại mật khẩu", async () => {
    const z = await post("1711111111200", { action: "start", identifier: "a@b.c", password: "x" });
    assert.equal(z.status, 409);
    const bad = await post("1711111111203", { action: "start", identifier: "a", password: "LoMatKhau" });
    assert.equal(bad.status, 400);
    assert.ok(!(await bad.text()).includes("LoMatKhau"));
  });
});
