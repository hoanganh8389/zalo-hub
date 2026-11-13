import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let contacts: typeof import("./contact-store.js");
let database: typeof import("./database.js");

before(async () => {
  dataDir = setupTestEnv();
  contacts = await import("./contact-store.js");
  database = await import("./database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("contact-store", () => {
  it("upsert tạo contact mới, các lần sau tăng count + cập nhật last_seen", async () => {
    await contacts.recordContactActivity("acc-1", "u-dem", "Hải");
    await contacts.recordContactActivity("acc-1", "u-dem", "Hải");

    const rows = await contacts.listContacts({ accountId: "acc-1", query: "u-dem" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.messageCount, 2);
    assert.ok(rows[0]!.lastSeen >= rows[0]!.firstSeen);
  });

  it("tên mới không rỗng thì cập nhật, rỗng thì giữ tên cũ", async () => {
    await contacts.recordContactActivity("acc-1", "u-ten", "Tên Cũ");
    await contacts.recordContactActivity("acc-1", "u-ten", "");
    let rows = await contacts.listContacts({ accountId: "acc-1", query: "u-ten" });
    assert.equal(rows[0]!.displayName, "Tên Cũ");

    await contacts.recordContactActivity("acc-1", "u-ten", "Tên Mới");
    rows = await contacts.listContacts({ accountId: "acc-1", query: "u-ten" });
    assert.equal(rows[0]!.displayName, "Tên Mới");
  });

  it("userId rỗng bị bỏ qua (payload thiếu uidFrom)", async () => {
    await contacts.recordContactActivity("acc-1", "", "Ai Đó");
    const rows = await contacts.listContacts({ accountId: "acc-1", query: "Ai Đó" });
    assert.equal(rows.length, 0);
  });

  it("cùng user_id ở account khác được tính riêng", async () => {
    await contacts.recordContactActivity("acc-1", "u-chung", "A");
    await contacts.recordContactActivity("acc-2", "u-chung", "A");
    await contacts.recordContactActivity("acc-2", "u-chung", "A");

    assert.equal((await contacts.listContacts({ accountId: "acc-1", query: "u-chung" }))[0]!.messageCount, 1);
    assert.equal((await contacts.listContacts({ accountId: "acc-2", query: "u-chung" }))[0]!.messageCount, 2);
  });

  it("search theo tên hiển thị hoạt động", async () => {
    await contacts.recordContactActivity("acc-1", "u-search", "Nguyễn Văn Tìm");
    const rows = await contacts.listContacts({ accountId: "acc-1", query: "Văn Tìm" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.userId, "u-search");
  });
});

describe("contact-store · R-CONTACT-ID (PHASE-0.90 S90-Z1)", () => {
  const P1 = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

  it("tin Zalo ghi đủ khoá (platform, channel_ref, platform_uid); tra theo khoá có phạm vi tenant", async () => {
    await contacts.recordContactActivity("acc-k", "u-key", "Khoá");
    const key = contacts.zaloContactKey("acc-k", "u-key");
    const row = await contacts.getContactByKey(0, key);
    assert.ok(row);
    assert.deepEqual({ p: row.platform, c: row.channelRef, u: row.platformUid, person: row.personId }, { p: "zalo", c: "acc-k", u: "u-key", person: null });
    assert.equal(await contacts.getContactByKey(5, key), null, "tenant khác không thấy");
  });

  it("cùng UID ở hai số = hai dòng (channel_ref là kênh đã nhận tin); không tự gộp", async () => {
    await contacts.recordContactActivity("acc-a", "u-same", "A");
    await contacts.recordContactActivity("acc-b", "u-same", "A");
    const a = await contacts.getContactByKey(0, contacts.zaloContactKey("acc-a", "u-same"));
    const b = await contacts.getContactByKey(0, contacts.zaloContactKey("acc-b", "u-same"));
    assert.ok(a && b && a.personId === null && b.personId === null, "chưa có bằng chứng ⇒ không person_id");
  });

  it("linkContactToPerson: writer duy nhất; nối dòng zalo + dòng wp của cùng chủ; id sai dạng bị từ chối", async () => {
    await contacts.recordContactActivity("acc-o", "uid-owner", "Chủ");
    assert.equal(await contacts.linkContactToPerson("acc-o", contacts.zaloContactKey("acc-o", "uid-owner"), P1), true);
    assert.equal(await contacts.linkContactToPerson("acc-o", { platform: "wp", channelRef: "inst_site_a", platformUid: "1" }, P1), true);
    assert.equal(await contacts.linkContactToPerson("acc-o", contacts.zaloContactKey("acc-o", "uid-owner"), "khong-phai-uuid"), false);
    const rows = await contacts.listContactsOfPerson(0, P1);
    assert.deepEqual(rows.map((r) => r.platform).sort(), ["wp", "zalo"]);
    const z = await contacts.getContactByKey(0, contacts.zaloContactKey("acc-o", "uid-owner"));
    assert.equal(z!.messageCount, 1, "gắn person không đụng số tin");
    assert.deepEqual(await contacts.listContactsOfPerson(7, P1), [], "tenant khác không thấy");
  });

  it("wp user #1 của hai site khác nhau = hai dòng khác khoá (hai tài khoản); trùng id cũ trong MỘT tài khoản không bị ghi đè", async () => {
    const P2 = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c";
    assert.equal(await contacts.linkContactToPerson("acc-o2", { platform: "wp", channelRef: "inst_site_b", platformUid: "1" }, P2), true);
    const a = await contacts.getContactByKey(0, { platform: "wp", channelRef: "inst_site_a", platformUid: "1" });
    const b = await contacts.getContactByKey(0, { platform: "wp", channelRef: "inst_site_b", platformUid: "1" });
    assert.ok(a && b);
    assert.notEqual(a.personId, b.personId);
    // the id (acc-o, 'wp:1') belongs to site A: a link for site B under the SAME account must neither re-point A nor duplicate B's key
    await contacts.linkContactToPerson("acc-o", { platform: "wp", channelRef: "inst_site_b", platformUid: "1" }, "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a7d");
    assert.equal((await contacts.getContactByKey(0, { platform: "wp", channelRef: "inst_site_a", platformUid: "1" }))!.personId, a.personId, "site A giữ person của nó");
    assert.equal((await contacts.getContactByKey(0, { platform: "wp", channelRef: "inst_site_b", platformUid: "1" }))!.personId, P2, "site B giữ person của nó");
  });
});

