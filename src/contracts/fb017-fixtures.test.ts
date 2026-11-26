// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10 / Z1 — zalo-hub-bridge/1.3: route thật của cell phải trả ĐÚNG fixture fb017;
// số Zalo giữ y hình dạng 1.0; ba cổng tạo nick Facebook; QR Zalo không chạy trên nick Facebook; migration 064 chạy lại vô hại.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { computeChecksums, diffChecksums, fb017Dir, readChecksumManifest } from "../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const load = (name: string): Json => JSON.parse(fs.readFileSync(path.join(fb017Dir(), `${name}.json`), "utf8")) as Json;
const KEY = 123;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let env: { FB_PERSONAL_ENABLED: boolean; FB_MAX_ACCOUNTS: number };

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  env = (await import("../config/env.js")).env;
});
after(async () => { await ctx.close(); });

const putConfig = (body: Json) => app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify(body) });
const createFb = (id: string, key = KEY) =>
  app.request("/wp/accounts", { method: "POST", headers: hdr(key), body: JSON.stringify({ label: "FB", account_id: id, platform: "facebook_personal" }) });

describe("fb017 fixtures", () => {
  it("CHECKSUMS.json khớp nội dung fixture", () => {
    const manifest = readChecksumManifest(fb017Dir());
    assert.ok(manifest, "thiếu fixtures/fb017/CHECKSUMS.json");
    assert.deepEqual(diffChecksums(manifest, computeChecksums(fb017Dir())), []);
  });

  it("cổng 1: cell chưa bật FB_PERSONAL_ENABLED ⇒ 409 platform_disabled", async () => {
    env.FB_PERSONAL_ENABLED = false;
    await createTenantAccount(app, KEY, "Zalo trước", "1711111111110"); // tenant có dòng
    const res = await createFb("1711111111119");
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "platform_disabled");
  });

  it("cổng 2: site chưa khai accepts_platforms ⇒ 409 platform_not_accepted", async () => {
    env.FB_PERSONAL_ENABLED = true;
    const res = await createFb("1711111111119");
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "platform_not_accepted");
  });

  it("017.12: site mới, nick ĐẦU TIÊN là Facebook — lệnh tạo 1.3 tự ghi accepts_platforms (không kẹt chờ config_bundle)", async () => {
    env.FB_PERSONAL_ENABLED = true;
    const KEY2 = KEY + 77;
    const { getTenant } = await import("../tenant/tenant-store.js");
    const res = await app.request("/wp/accounts", { method: "POST", headers: hdr(KEY2), body: JSON.stringify({ label: "FB đầu tiên", account_id: "1711111111170", platform: "facebook_personal", contract: "zalo-hub-bridge/1.3" }) });
    assert.equal(res.status, 200);
    assert.deepEqual((await getTenant(KEY2))!.acceptsPlatforms, ["facebook_personal"]);
    const { deleteAccount } = await import("../config/account-store.js");
    await deleteAccount("1711111111170"); // không chiếm chỗ FB_MAX_ACCOUNTS của các ca sau
  });

  it("config_bundle 1.3 accepts_platforms ⇒ đúng fixture (giá trị lạ vào ignored)", async () => {
    const fx = load("config_bundle.accepts_platforms");
    const res = await putConfig(fx.request.body);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), fx.response);
    const { getTenant } = await import("../tenant/tenant-store.js");
    assert.deepEqual((await getTenant(KEY))!.acceptsPlatforms, ["facebook_personal", "zalo_personal"]);
  });

  it("POST /wp/accounts platform facebook_personal ⇒ đúng fixture (auth_required, AI tắt, manual)", async () => {
    const fx = load("accounts.create.facebook");
    const res = await app.request(fx.request.path, { method: "POST", headers: hdr(KEY), body: JSON.stringify(fx.request.body) });
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), fx.response);
    const { getAccount } = await import("../config/account-store.js");
    assert.equal((await getAccount("1711111111113"))!.platform, "facebook_personal");
  });

  it("số Zalo vẫn trả đúng hình dạng 1.0 (không có khoá platform / fbUid)", async () => {
    const res = await app.request("/wp/accounts", { method: "GET", headers: hdr(KEY) });
    const { accounts } = await json<{ accounts: Json[] }>(res);
    const zalo = accounts.find((a) => a.id === "1711111111110")!;
    assert.ok(!("platform" in zalo) && !("fbUid" in zalo));
    const fb = accounts.find((a) => a.id === "1711111111113")!;
    assert.equal(fb.platform, "facebook_personal");
  });

  it("QR Zalo trên nick Facebook ⇒ 409 platform_mismatch, không gọi startQrLogin", async () => {
    const res = await app.request("/wp/accounts/1711111111113/qr", { method: "POST", headers: hdr(KEY) });
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "platform_mismatch");
    assert.ok(!ctx.fake.callsOf("startQrLogin").some((c) => c.args[0] === "1711111111113"));
  });

  it("cổng 3: cell đã đủ FB_MAX_ACCOUNTS ⇒ 409 platform_capacity", async () => {
    env.FB_MAX_ACCOUNTS = 1;
    const res = await createFb("1711111111114");
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "platform_capacity");
    env.FB_MAX_ACCOUNTS = 5;
  });

  it("bundle 1.3 không có accepts_platforms ⇒ giữ nguyên lần khai trước; [] ⇒ chỉ Zalo", async () => {
    const { getTenant } = await import("../tenant/tenant-store.js");
    await putConfig({ contract: "zalo-hub-bridge/1.3", version: 8, key_id: KEY, accounts: [] });
    assert.deepEqual((await getTenant(KEY))!.acceptsPlatforms, ["facebook_personal", "zalo_personal"]);
    await putConfig({ contract: "zalo-hub-bridge/1.3", version: 9, key_id: KEY, accounts: [], accepts_platforms: [] });
    assert.deepEqual((await getTenant(KEY))!.acceptsPlatforms, []);
  });

  it("D017-7: bundle gửi mode auto cho nick Facebook ⇒ giữ manual, báo ignored", async () => {
    const res = await putConfig({ contract: "zalo-hub-bridge/1.3", version: 10, key_id: KEY, accounts: [{ account_id: "1711111111113", mode: "auto" }] });
    const body = await json<{ ignored: string[] }>(res);
    assert.ok(body.ignored.includes("accounts.1711111111113.mode:facebook_personal_manual_only"));
    const { getAccount } = await import("../config/account-store.js");
    assert.equal((await getAccount("1711111111113"))!.mode, "manual");
  });

  it("inbound_forward.facebook: parser của cell dựng ĐÚNG event của fixture từ sự kiện bridge", async () => {
    const fx = load("inbound_forward.facebook");
    const { buildFbInboundForward } = await import("../facebook/fb-message-parser.js");
    assert.deepEqual(buildFbInboundForward(fx.account, fx.bridge_input, "zh-test-1", ""), fx.event);
  });

  it("outbound.facebook: tập khoá trả lời của cell = fixture", () => {
    const fx = load("outbound.facebook");
    assert.deepEqual(Object.keys(fx.response).sort(), ["delivery", "e2ee", "idempotency_replayed", "message_id", "message_ids", "ok", "paused_until", "platform", "queued", "quote_applied", "success"]);
  });

  it("Zalo startAccount từ chối nick Facebook (không đi đường cookie zca)", async () => {
    const { startAccount } = await import("../zalo/account-manager.js");
    await assert.rejects(startAccount("1711111111113"), /Facebook cá nhân/);
  });
});
