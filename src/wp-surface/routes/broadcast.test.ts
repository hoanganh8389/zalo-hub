/* eslint-disable @typescript-eslint/no-explicit-any */
// [2026-10-28 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8 — route /wp/brain/broadcast/* (relay brain/* của Hub): lịch, lần chạy, chi tiết che uid, điều khiển, tenant.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import type { API } from "zca-js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

const KEY = 146;
const OWNER = "a".repeat(64);
const UID0 = "880000000000000001";
const UID1 = "880000000000000002";

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
let runRef: string;

before(async () => {
  ctx = await bootWpTest({ GROUP_BROADCAST: "true" });
  app = ctx.app;
  id = await createTenantAccount(app, KEY, "Số thông báo", "acc-broadcast");
  const runner = await import("../../broadcast/broadcast-runner.js");
  const pack = {
    contract: "group-broadcast@1" as const,
    broadcastRef: "BC-abcdef",
    rev: 2,
    accountId: id,
    title: "Bảng giá tuần",
    variants: ["Chào {ten_nhom}"],
    attachments: [],
    recipients: [
      { threadId: UID0, kind: "group" as const, display: "Nhóm A", convRef: "501" },
      { threadId: UID1, kind: "group" as const, display: "Nhóm B", convRef: "502" },
    ],
  };
  let n = 0;
  const r = await runner.runBroadcastNow(
    { tenantId: KEY, ownerUserRef: OWNER, pack, runRef: "BR-0a0a0a0a0a" },
    {
      getApi: () => ({}) as unknown as API,
      delay: async () => undefined,
      membership: async () => async () => null,
      notify: async () => undefined,
      deliver: async () => (++n === 1 ? { ok: true, deliveredText: "ok", sentParts: 1 } : { ok: false, block: "unknown_thread", reason: "" }),
    },
  );
  runRef = r.runRef;
});

after(async () => {
  await ctx.close();
});

describe("/wp/brain/broadcast", () => {
  it("danh sách lần chạy theo chiến dịch: đếm cộng đủ, không nội dung", async () => {
    const res = await app.request(`/wp/brain/broadcast/runs?accountId=${id}&broadcast_ref=BC-abcdef`, { headers: hdr(KEY) });
    assert.equal(res.status, 200);
    const b: any = await json(res);
    assert.equal(b.items.length, 1);
    assert.equal(b.items[0].run_ref, runRef);
    assert.deepEqual(b.items[0].counts, { total: 2, ok: 1, failed: 0, skipped: 1, pending: 0 });
    assert.equal(b.items[0].state, "completed_partial");
    assert.doesNotMatch(JSON.stringify(b), /Chào/);
  });

  it("chi tiết lần chạy: tên + conv_ref + trạng thái + mã lỗi, KHÔNG uid thật (cả dạng account_id)", async () => {
    for (const q of [`accountId=${id}`, `account_id=${id}`]) {
      const res = await app.request(`/wp/brain/broadcast/runs/${runRef}?${q}`, { headers: hdr(KEY) });
      assert.equal(res.status, 200);
      const b: any = await json(res);
      assert.deepEqual(b.items.map((x: any) => [x.display, x.conv_ref, x.status, x.error_code]), [["Nhóm A", "501", "ok", ""], ["Nhóm B", "502", "skipped", "broadcast_thread_gone"]]);
      assert.ok(b.items[0].sent_at);
      assert.equal(b.next_cursor, null);
      const txt = JSON.stringify(b);
      assert.doesNotMatch(txt, new RegExp(`${UID0}|${UID1}|thread_id`));
    }
  });

  it("tenant khác ⇒ 404 số; run_ref lạ ⇒ 404 lần chạy", async () => {
    assert.equal((await app.request(`/wp/brain/broadcast/runs/${runRef}?accountId=${id}`, { headers: hdr(999) })).status, 404);
    assert.equal((await app.request(`/wp/brain/broadcast/runs/BR-ffffffffff?accountId=${id}`, { headers: hdr(KEY) })).status, 404);
  });

  it("điều khiển: lần chạy đã xong ⇒ pause 409; op sai ⇒ 400; retry_failed ⇒ 409 vì không còn lỗi tạm (thread_gone không gửi lại)", async () => {
    const post = (op: unknown) => app.request(`/wp/brain/broadcast/runs/${runRef}/control?accountId=${id}`, { method: "POST", headers: hdr(KEY), body: JSON.stringify({ op }) });
    const a = await post("pause");
    assert.equal(a.status, 409);
    assert.equal(((await json(a)) as any).code, "broadcast_invalid_state");
    assert.equal((await post("nuke")).status, 400);
    assert.equal((await post("retry_failed")).status, 409);
  });

  it("lịch của số: rỗng khi chiến dịch chỉ 'Gửi ngay'; ref sai dạng ⇒ rỗng", async () => {
    const b: any = await json(await app.request(`/wp/brain/broadcast/schedules?accountId=${id}`, { headers: hdr(KEY) }));
    assert.deepEqual(b, { ok: true, items: [] });
    const c: any = await json(await app.request(`/wp/brain/broadcast/schedules?accountId=${id}&broadcast_ref=x`, { headers: hdr(KEY) }));
    assert.deepEqual(c.items, []);
  });
});
