// @axis twin-agent-axis@1 seam SEAM-8
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.99 S99-P46 (doc 90 §3) — `POST /wp/notebook-learned` delivers the site's "đã học xong" digest to the
 * 1-1 chat of the owner UID only, once per `idempotency_key`, never to anyone else.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;

const KEY = 46;
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P46 — account_id khớp CỨNG `taa/bundle.owner_agent.json`
// (account_id "100001" + owner_uid cố định trong fixture, giống deep-analysis.test.ts); mỗi file test có DB riêng
// (bootWpTest tự tạo thư mục tạm) nên trùng id giữa hai FILE test khác nhau không va chạm.
const ACC = "100001";
const OWNER_UID = "1234567890123456789";
const sends: { msg: unknown; threadId: string }[] = [];

const bodyOf = (over: Record<string, unknown> = {}) => ({
  account_id: ACC,
  notebook_id: 7,
  idempotency_key: "kg_123",
  title: "Ghi chú ngày 13/10/2026",
  digest: 'Sổ "Ghi chú ngày 13/10/2026" — 4 nguồn. Chủ đề: giá ca máy. Lần sau có thể hỏi: "tra sổ Ghi chú ngày 13/10/2026".',
  item_count: 1,
  ...over,
});
const post = (body: unknown) => app.request("/wp/notebook-learned", { method: "POST", headers: hdr(KEY), body: JSON.stringify(body) });

before(async () => {
  ctx = await bootWpTest({ HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", SCHEDULER_SEND_GAP_MS: "0" });
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", ACC);
  const res = await app.request("/wp/config", {
    method: "PUT",
    headers: hdr(KEY),
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: 1, key_id: KEY, accounts: [fx("bundle.owner_agent").account] }),
  });
  assert.equal(res.status, 200);
  (await import("../../brain-core/packs/sync.js")).stopPackSync();
  ctx.fake.setApi(ACC, {
    sendMessage: async (msg: unknown, threadId: string) => {
      sends.push({ msg, threadId });
      return { message: { msgId: `sent-${sends.length}` } };
    },
  });
});

after(async () => {
  await ctx.close();
});

beforeEach(() => {
  sends.length = 0;
});

describe("POST /wp/notebook-learned (S99-P46)", () => {
  it("gửi đúng một tin vào chat 1-1 của UID chủ, có tiêu đề + digest; Hub gửi lại cùng idempotency_key ⇒ phát lại, không gửi Zalo lần 2", async () => {
    const res = await post(bodyOf());
    assert.equal(res.status, 200);
    const out = await json(res);
    assert.equal(out.ok, true);
    assert.equal(out.delivered, true);
    assert.equal(sends.length, 1);
    assert.equal(sends[0]!.threadId, OWNER_UID);
    assert.match(JSON.stringify(sends[0]!.msg), /Đã học xong 1 mục/);
    assert.match(JSON.stringify(sends[0]!.msg), /tra sổ Ghi chú ngày 13\/10\/2026/);

    const again = await json(await post(bodyOf()));
    assert.equal(again.duplicate, true);
    assert.equal(sends.length, 1, "không gửi lại");
  });

  it("item_count nhiều ⇒ nói đúng số mục; digest rỗng vẫn gửi được dòng đầu", async () => {
    const res = await post(bodyOf({ idempotency_key: "batch_9", item_count: 3, digest: "" }));
    assert.equal(res.status, 200);
    assert.equal(sends.length, 1);
    assert.match(JSON.stringify(sends[0]!.msg), /Đã học xong 3 mục/);
  });

  it("idempotency_key khác nhau ⇒ hai tin riêng; cùng key khác nội dung ⇒ idempotency_conflict", async () => {
    await post(bodyOf({ idempotency_key: "a1" }));
    await post(bodyOf({ idempotency_key: "a2" }));
    assert.equal(sends.length, 2);
    const conflict = await json(await post(bodyOf({ idempotency_key: "a1", item_count: 9 })));
    assert.equal(conflict.code, "idempotency_conflict");
    assert.equal(sends.length, 2, "không gửi thêm khi xung đột");
  });

  it("số chưa có UID chủ ⇒ 409 no_owner_uid, không gửi; thân thiếu trường ⇒ 400", async () => {
    const noOwner = await createTenantAccount(app, KEY, "Số chưa gắn chủ", "460002");
    void noOwner;
    const res = await post({ ...bodyOf(), account_id: "460002", idempotency_key: "no-owner-1" });
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "no_owner_uid");
    assert.equal((await post({ account_id: ACC, idempotency_key: "x" })).status, 400);
    assert.equal(sends.length, 0);
  });

  it("account_id không thuộc key ⇒ 404", async () => {
    const res = await post({ ...bodyOf(), account_id: "999999" });
    assert.equal(res.status, 404);
  });
});
