import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let al: typeof import("./audit-log.js");

before(async () => {
  dataDir = setupTestEnv();
  al = await import("./audit-log.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("audit-log", () => {
  it("ghi + liệt kê mới nhất trước, theo tenant, mặc định actor=hub", async () => {
    await al.audit({ tenantId: 1, action: "a.first" });
    await al.audit({ tenantId: 1, accountId: "acc", action: "a.second", detail: { x: 1 }, requestId: "r-2", actor: "ops" });
    await al.audit({ tenantId: 2, action: "khac" });
    const rows = await al.listAudit(1);
    assert.deepEqual(rows.map((r) => r.action), ["a.second", "a.first"]);
    assert.equal(rows[0]!.accountId, "acc");
    assert.equal(rows[0]!.actor, "ops");
    assert.equal(rows[0]!.detail, '{"x":1}');
    assert.equal(rows[0]!.requestId, "r-2");
    assert.ok(rows[0]!.id > rows[1]!.id);
    assert.match(rows[0]!.createdAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(rows[1]!.accountId, "");
    assert.equal(rows[1]!.actor, "hub");
    assert.equal(rows[1]!.detail, "{}");
    assert.equal(rows[1]!.requestId, "");
    assert.deepEqual((await al.listAudit(2)).map((r) => r.action), ["khac"]);
    assert.deepEqual(await al.listAudit(3), []);
  });

  it("detail dạng chuỗi giữ nguyên, cắt 4000 ký tự; limit", async () => {
    await al.audit({ tenantId: 4, action: "s", detail: "chuỗi" });
    await al.audit({ tenantId: 4, action: "dai", detail: { v: "x".repeat(5000) } });
    const rows = await al.listAudit(4);
    assert.equal(rows[1]!.detail, "chuỗi");
    assert.equal(rows[0]!.detail.length, 4000);
    assert.equal((await al.listAudit(4, 1)).length, 1);
  });
});
