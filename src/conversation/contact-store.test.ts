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
