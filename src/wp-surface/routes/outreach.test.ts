/* eslint-disable @typescript-eslint/no-explicit-any */
// [2026-10-17 11:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B13 — route /wp cho site client: danh bạ (CRM contacts), sổ gửi thay (admin trace), chữ ký.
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
  id = await createTenantAccount(app, 121, "Số gửi thay", "acc-outreach");
  const dir = await import("../../outreach/directory-store.js");
  const threads = await import("../../conversation/thread-store.js");
  const history = await import("../../conversation/history-store.js");
  const store = await import("../../outreach/outreach-store.js");
  await dir.replaceDirectory(id, "friend", [
    { kind: "friend", uid: "800000000000000001", displayName: "Nam", memberCount: 0 },
    { kind: "friend", uid: "800000000000000002", displayName: "Lan", memberCount: 0 },
  ], new Date());
  await threads.recordThreadActivity({ accountId: id, threadId: "800000000000000001", threadType: 0, displayName: "Nam", lastSenderName: "Nam" });
  await history.appendMessage(id, "800000000000000001", { role: "user", content: "chào", senderId: "800000000000000001" });
  await store.createDraft({ accountId: id, ownerThreadId: "777", recipients: [{ threadId: "800000000000000001", threadType: 0, name: "Nam" }], body: "Họp 4h", signature: "— Trợ lý", status: "pending", ttlMinutes: 30, now: new Date() });
});

after(async () => {
  await ctx.close();
});

describe("/wp outreach", () => {
  it("danh bạ: UID đủ (máy-với-máy), cờ đã từng nhắn, KHÔNG có số điện thoại / ảnh", async () => {
    const res = await app.request(`/wp/accounts/${id}/directory`, { headers: hdr(121) });
    assert.equal(res.status, 200);
    const b: any = await json(res);
    const nam = b.entries.find((e: { display_name: string }) => e.display_name === "Nam");
    const lan = b.entries.find((e: { display_name: string }) => e.display_name === "Lan");
    assert.equal(nam.uid, "800000000000000001");
    assert.equal(nam.has_messaged, true);
    assert.equal(lan.has_messaged, false);
    for (const e of b.entries) for (const k of ["phone", "phone_e164", "avatar", "dob"]) assert.equal(k in e, false, k);
  });

  it("số điện thoại bạn bè lưu ẨN không lọt ra route /wp (kể cả máy-với-máy) - vòng 4", async () => {
    const dir = await import("../../outreach/directory-store.js");
    await dir.replaceDirectory(id, "friend", [
      { kind: "friend", uid: "800000000000000001", displayName: "Nam", memberCount: 0, phone: "0973878338" },
      { kind: "friend", uid: "800000000000000002", displayName: "Lan", memberCount: 0 },
    ], new Date());
    assert.equal((await dir.findDirectoryByPhone(id, "0973878338")).length, 1);
    for (const p of [`/wp/accounts/${id}/directory`, `/wp/brain/directory?accountId=${id}`, `/wp/accounts/${id}/outreach/log`]) {
      const txt = JSON.stringify(await json(await app.request(p, { headers: hdr(121) })));
      assert.doesNotMatch(txt, /973878338|84973|"phone"/, p);
    }
  });

  it("tenant khác ⇒ 404, không lộ số tồn tại", async () => {
    const res = await app.request(`/wp/accounts/${id}/directory`, { headers: hdr(999) });
    assert.equal(res.status, 404);
  });

  it("sổ gửi thay: ai nhờ, gửi ai, nội dung, chữ ký, trạng thái", async () => {
    const b: any = await json(await app.request(`/wp/accounts/${id}/outreach/log`, { headers: hdr(121) }));
    assert.equal(b.items.length, 1);
    assert.equal(b.items[0].requested_by, "777");
    assert.equal(b.items[0].recipients[0].display_name, "Nam");
    assert.equal(b.items[0].body, "Họp 4h");
    assert.equal(b.items[0].status, "pending");
  });

  it("chữ ký: đặt tên + tắt/bật; giá trị sai ⇒ 400", async () => {
    let r = await app.request(`/wp/accounts/${id}/outreach/settings`, { method: "PUT", headers: { ...hdr(121), "content-type": "application/json" }, body: JSON.stringify({ signature_name: "anh Hoàng Anh", signature_enabled: false }) });
    assert.equal(r.status, 200);
    const g = await json(await app.request(`/wp/accounts/${id}/outreach/settings`, { headers: hdr(121) }));
    assert.deepEqual([g.signature_name, g.signature_enabled], ["anh Hoàng Anh", false]);
    r = await app.request(`/wp/accounts/${id}/outreach/settings`, { method: "PUT", headers: { ...hdr(121), "content-type": "application/json" }, body: JSON.stringify({ signature_enabled: "yes" }) });
    assert.equal(r.status, 400);
  });

  it("dạng relay brain/* của Hub (?accountId=) trả cùng dữ liệu; số của tenant khác ⇒ 404", async () => {
    const d: any = await json(await app.request(`/wp/brain/directory?accountId=${id}`, { headers: hdr(121) }));
    assert.equal(d.ok, true);
    assert.equal(d.entries.length, 2);
    const l: any = await json(await app.request(`/wp/brain/outreach/log?accountId=${id}`, { headers: hdr(121) }));
    assert.equal(l.items.length, 1);
    const s: any = await json(await app.request(`/wp/brain/outreach/settings?accountId=${id}`, { headers: hdr(121) }));
    assert.equal(s.ok, true);
    assert.equal((await app.request(`/wp/brain/directory?accountId=${id}`, { headers: hdr(999) })).status, 404);
  });

  it("đồng bộ khi không có phiên Zalo ⇒ 409 session_unavailable", async () => {
    ctx.fake.setApi(id, undefined as never);
    const r = await app.request(`/wp/accounts/${id}/directory/sync`, { method: "POST", headers: hdr(121) });
    assert.equal(r.status, 409);
  });
});
