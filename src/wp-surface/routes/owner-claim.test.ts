/**
 * Bizcity Central Brain - test `POST /wp/owner-claim` (owner-uid-claim@1, fixture `taa/owner-uid-claim.json`).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — open / idempotent / claim_open / status / cancel / invalid / expiry / tenant
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { ThreadType, type API } from "zca-js";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

type Json = Record<string, any>;
const FX = JSON.parse(fs.readFileSync(path.join(taaDir(), "owner-uid-claim.json"), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
const KEY = 7;
const OTHER_KEY = 8;
const ACC = "100001";
const CODE = "BIZ482915";
const HASH = createHash("sha256").update(CODE).digest("hex");
let seq = 0;

const cid = () => `oc_${(++seq).toString(16).padStart(16, "0")}`;
const openBody = (over: Json = {}) => ({
  ...FX.request_open.body,
  code_sha256: HASH,
  expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
  ...over,
});
const post = (b: unknown, key = KEY) => app.request("/wp/owner-claim", { method: "POST", headers: hdr(key), body: JSON.stringify(b) });
const op = (o: "status" | "cancel", claim_id: string, key = KEY) => post({ contract: FX.contract, op: o, account_id: ACC, claim_id }, key);

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", ACC);
  await createTenantAccount(app, OTHER_KEY, "Shop Khác");
});

after(async () => {
  await ctx.close();
});

beforeEach(async () => {
  ctx.fake.setApi(ACC, { sendMessage: async () => ({ message: { msgId: "x" } }) });
  const { getDb } = await import("../../db/index.js");
  await getDb().run("DELETE FROM owner_claims");
});

describe("POST /wp/owner-claim (S92-SC-23)", () => {
  it("open ⇒ pending đúng hình fixture; cùng claim_id ⇒ 200 idempotent; claim khác ⇒ 409 claim_open", async () => {
    const res = await post(openBody());
    assert.equal(res.status, 200);
    const b = await json(res);
    assert.deepEqual(Object.keys(b).sort(), Object.keys(FX.response_open.body).sort());
    assert.equal(b.status, "pending");
    assert.match(String(b.expires_at), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

    const again = await post(openBody({ expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }));
    assert.equal(again.status, 200);
    assert.equal((await json(again)).status, "pending");

    const other = await post(openBody({ claim_id: cid() }));
    assert.equal(other.status, FX.response_claim_open.status);
    assert.equal((await json(other)).code, FX.response_claim_open.body.code);
  });

  it("status pending không có uid; cancel ⇒ cancelled, rồi mở được claim mới", async () => {
    const id = FX.request_open.body.claim_id as string;
    await post(openBody());
    const st = await json(await op("status", id));
    assert.deepEqual(st, FX.response_status_pending.body);
    assert.deepEqual(await json(await op("cancel", id)), FX.response_cancel.body);
    assert.equal((await json(await op("status", id))).status, "cancelled");
    assert.equal((await post(openBody({ claim_id: cid() }))).status, 200);
  });

  it("claimed qua intake ⇒ status mang uid + claimed_at (chỉ khi claimed)", async () => {
    const id = FX.request_open.body.claim_id as string;
    await post(openBody());
    const sent: string[] = [];
    const api = { sendMessage: async (m: { msg: string }) => (sent.push(m.msg), { message: { msgId: "r1" } }) } as unknown as API;
    const { bizcityOwnerClaimIntake } = await import("../../agent/owner-claim-intake.js");
    const uid = FX.response_status_claimed.body.uid as string;
    const handled = await bizcityOwnerClaimIntake({ id: ACC }, api, {
      accountId: ACC, threadId: uid, threadType: ThreadType.User, isGroup: false, senderId: uid, senderName: "Chủ",
      text: "biz 482-915", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {},
    });
    assert.equal(handled, true);
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — 1.1.0: fixture `open` mang greeting ⇒ cell nói đúng câu site soạn
    assert.equal(sent[0], FX.request_open.body.greeting);
    const st = await json(await op("status", id));
    assert.deepEqual(Object.keys(st).sort(), Object.keys(FX.response_status_claimed.body).sort());
    assert.equal(st.status, "claimed");
    assert.equal(st.uid, uid);
    assert.match(String(st.claimed_at), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // cancel sau khi đã nhận không xoá kết quả
    assert.equal((await json(await op("cancel", id))).status, "claimed");
  });

  it("hết hạn tính lười: status ⇒ expired, và số mở lại được claim mới", async () => {
    const id = FX.request_open.body.claim_id as string;
    await post(openBody());
    const { getDb } = await import("../../db/index.js");
    await getDb().run("UPDATE owner_claims SET expires_at = ? WHERE claim_id = ?", ["2020-01-01T00:00:00Z", id]);
    assert.deepEqual(await json(await op("status", id)), { ok: true, claim_id: id, status: "expired" });
    assert.equal((await post(openBody({ claim_id: cid() }))).status, 200);
  });

  it("claim lạ ⇒ status/cancel 200 unknown", async () => {
    assert.deepEqual(await json(await op("status", "oc_ffffffffffffffff")), { ok: true, claim_id: "oc_ffffffffffffffff", status: "unknown" });
    assert.deepEqual(await json(await op("cancel", "oc_ffffffffffffffff")), { ok: true, claim_id: "oc_ffffffffffffffff", status: "unknown" });
  });

  it("thân sai ⇒ 400 invalid_payload", async () => {
    const bad: Json[] = [
      openBody({ contract: "owner-uid-claim@2.0.0" }),
      openBody({ op: "delete" }),
      openBody({ claim_id: "oc_XYZ" }),
      openBody({ role: "admin" }),
      openBody({ code_sha256: "abc" }),
      openBody({ site_name: "   " }),
      openBody({ site_name: "x".repeat(81) }),
      openBody({ expires_at: new Date(Date.now() - 1000).toISOString() }),
      openBody({ expires_at: new Date(Date.now() + 30 * 60_000).toISOString() }),
      openBody({ expires_at: "mai" }),
      { contract: FX.contract, op: "status", account_id: ACC },
    ];
    for (const b of bad) {
      const res = await post(b);
      assert.equal(res.status, FX.response_invalid.status, JSON.stringify(b).slice(0, 120));
      assert.equal((await json(res)).code, FX.response_invalid.body.code);
    }
  });

  it("số của tenant khác ⇒ 404; số không chạy ⇒ 409 account_not_ready", async () => {
    assert.equal((await post(openBody(), OTHER_KEY)).status, 404);
    assert.equal((await op("status", FX.request_open.body.claim_id, OTHER_KEY)).status, 404);
    ctx.fake.running.delete(ACC);
    const res = await post(openBody());
    assert.equal(res.status, FX.response_account_not_ready.status);
    assert.equal((await json(res)).code, FX.response_account_not_ready.body.code);
  });

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — 1.1.0 greeting: lưu đã làm sạch; > 400 ⇒ 400; thiếu ⇒ ""
  it("greeting (1.1.0) lưu đã làm sạch, > 400 ký tự ⇒ invalid_payload, thiếu ⇒ rỗng", async () => {
    const { getDb } = await import("../../db/index.js");
    const res = await post(openBody({ greeting: "  Chào\nLan!  Quyền: Soạn bài viết  " }));
    assert.equal(res.status, 200);
    const r = await getDb().get<{ greeting: string }>("SELECT greeting FROM owner_claims WHERE claim_id = ?", [FX.request_open.body.claim_id]);
    assert.equal(r?.greeting, "Chào Lan! Quyền: Soạn bài viết");
    await op("cancel", FX.request_open.body.claim_id);
    assert.equal((await post(openBody({ claim_id: "oc_0f1e2d3c4b5a6902", greeting: "x".repeat(401) }))).status, 400);
    const { greeting: _g, ...noGreeting } = openBody({ claim_id: "oc_0f1e2d3c4b5a6903" }) as Record<string, unknown>;
    assert.equal((await post(noGreeting)).status, 200);
    const r2 = await getDb().get<{ greeting: string }>("SELECT greeting FROM owner_claims WHERE claim_id = ?", ["oc_0f1e2d3c4b5a6903"]);
    assert.equal(r2?.greeting, "");
    await op("cancel", "oc_0f1e2d3c4b5a6903");
  });

  it("cột site_name cắt khoảng trắng, không giữ ký tự điều khiển", async () => {
    await post(openBody({ site_name: "  Shop\nHoa  " }));
    const { getDb } = await import("../../db/index.js");
    const r = await getDb().get<{ site_name: string }>("SELECT site_name FROM owner_claims WHERE claim_id = ?", [FX.request_open.body.claim_id]);
    assert.equal(r?.site_name, "Shop Hoa");
  });
});
