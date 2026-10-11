// @axis twin-agent-axis@1 seam SEAM-4
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.87 BC-11 (D-TAA-6, fixture `taa/uid-verify.send.json`): the number sends ONE fixed message with the site's link
 * to the UID of its owner or a staff member - never to anyone else, never twice for one idempotency key, never when the
 * number is not running, never with an expired / far-future link; the link never reaches a log line.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
const KEY = 7;
const ACC = "100001";
const sends: { msg: string; to: string }[] = [];
const BUNDLE = fx("bundle.owner_agent.staff").account;

const body = (over: Json = {}) => ({
  ...fx("uid-verify.send").request.body,
  expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
  ...over,
});
const post = (b: unknown) => app.request("/wp/uid-verify/send", { method: "POST", headers: hdr(KEY), body: JSON.stringify(b) });

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", ACC);
  const res = await app.request("/wp/config", {
    method: "PUT",
    headers: hdr(KEY),
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.2", version: 1, key_id: KEY, accounts: [BUNDLE] }),
  });
  assert.equal(res.status, 200, await res.text());
  (await import("../../brain-core/packs/sync.js")).stopPackSync();
});

after(async () => {
  await ctx.close();
});

beforeEach(() => {
  sends.length = 0;
  ctx.fake.setApi(ACC, {
    sendMessage: async (m: { msg: string }, to: string) => {
      sends.push({ msg: m.msg, to });
      return { message: { msgId: `uv-${sends.length}` } };
    },
  });
});

describe("POST /wp/uid-verify/send (BC-11)", () => {
  it("nhân sự trong bundle ⇒ một tin cố định có link tới đúng UID; cùng idempotency_key ⇒ không gửi lại", async () => {
    const b = body();
    const res = await post(b);
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), fx("uid-verify.send").response.body);
    assert.equal(sends.length, 1);
    assert.equal(sends[0]!.to, "2222222222222222222");
    assert.equal(sends[0]!.msg, fx("uid-verify.send").cell_message_text.replace("<link>", b.link));
    assert.deepEqual(await json(await post(b)), fx("uid-verify.send").response_duplicate.body);
    assert.equal(sends.length, 1);
  });

  it("chủ (policy.owner_uid + principal) ⇒ gửi được", async () => {
    const res = await post(body({ uid: BUNDLE.policy.owner_uid, role: "owner", user_hash: BUNDLE.owner_agent.principal.user_hash, idempotency_key: "uv:owner0001" }));
    assert.equal(res.status, 200);
    assert.equal(sends[0]!.to, BUNDLE.policy.owner_uid);
  });

  it("UID lạ / hash không khớp / vai sai ⇒ 403 uid_not_principal, không gửi gì", async () => {
    for (const over of [
      { uid: "9999999999999999999", idempotency_key: "uv:x1" },
      { user_hash: "ff".repeat(32), idempotency_key: "uv:x2" },
      { role: "owner", idempotency_key: "uv:x3" },
    ]) {
      const res = await post(body(over));
      assert.equal(res.status, 403, JSON.stringify(over));
      assert.equal((await json(res)).code, "uid_not_principal");
    }
    assert.equal(sends.length, 0);
  });

  it("hạn đã qua / quá 20 phút / link không https ⇒ 400; số không chạy ⇒ 409 account_not_ready", async () => {
    assert.equal((await post(body({ expires_at: new Date(Date.now() - 1000).toISOString(), idempotency_key: "uv:e1" }))).status, 400);
    assert.equal((await post(body({ expires_at: new Date(Date.now() + 60 * 60_000).toISOString(), idempotency_key: "uv:e2" }))).status, 400);
    assert.equal((await post(body({ link: "http://shop.test/?bizcity_uid_verify=ab", idempotency_key: "uv:e3" }))).status, 400);
    ctx.fake.running.delete(ACC);
    const res = await post(body({ idempotency_key: "uv:e4" }));
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, fx("uid-verify.send").response_account_not_ready.body.code);
    assert.equal(sends.length, 0);
  });

  it("link là bí mật: không xuất hiện trong log của cell", async () => {
    const logged: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => {
      logged.push(String(chunk));
      return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
    };
    try {
      await post(body({ idempotency_key: "uv:log1" }));
    } finally {
      (process.stdout as { write: unknown }).write = orig;
    }
    assert.ok(!logged.join("").includes("bizcity_uid_verify="), "link không được ghi log");
  });
});
