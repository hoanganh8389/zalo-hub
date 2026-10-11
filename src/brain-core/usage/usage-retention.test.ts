import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let db: typeof import("../../db/index.js");
let database: typeof import("../../conversation/database.js");
let retention: typeof import("./usage-retention.js");

before(async () => {
  dataDir = setupTestEnv({ USAGE_RETENTION_DAYS: "30" });
  db = await import("../../db/index.js");
  database = await import("../../conversation/database.js");
  retention = await import("./usage-retention.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  await db.getDb().exec("DELETE FROM tool_usage; DELETE FROM account_presence; DELETE FROM tenant_alerts; DELETE FROM tenant_usage_counters;");
});

const OLD = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
const NEW = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();

describe("pruneUsageData (Z7, D85-8)", () => {
  it("xoá tool_usage cũ hơn hạn, giữ dòng mới", async () => {
    await db.getDb().run(
      "INSERT INTO tool_usage (request_id, tenant_id, account_id, tool, provider, unit, units, ok, day, created_at) VALUES (?, 1, 'a', 't', 'p', 'u', 1, 1, '2020-01-01', ?)",
      ["req-old", OLD],
    );
    await db.getDb().run(
      "INSERT INTO tool_usage (request_id, tenant_id, account_id, tool, provider, unit, units, ok, day, created_at) VALUES (?, 1, 'a', 't', 'p', 'u', 1, 1, '2020-01-01', ?)",
      ["req-new", NEW],
    );
    const r = await retention.pruneUsageData();
    assert.equal(r.toolUsage, 1);
    const left = await db.getDb().all<{ request_id: string }>("SELECT request_id FROM tool_usage");
    assert.deepEqual(left.map((x) => x.request_id), ["req-new"]);
  });

  it("KHÔNG xoá account_presence ĐANG MỞ (until NULL) dù since cũ", async () => {
    await db.getDb().run("INSERT INTO account_presence (account_id, tenant_id, state, since, until) VALUES ('a', 1, 'up', ?, NULL)", [OLD]);
    await db.getDb().run("INSERT INTO account_presence (account_id, tenant_id, state, since, until) VALUES ('a', 1, 'down', ?, ?)", [OLD, OLD]);
    const r = await retention.pruneUsageData();
    assert.equal(r.presence, 1, "chỉ xoá dòng ĐÃ ĐÓNG cũ hơn hạn");
    const left = await db.getDb().all<{ until: string | null }>("SELECT until FROM account_presence");
    assert.equal(left.length, 1);
    assert.equal(left[0]!.until, null);
  });

  it("KHÔNG xoá tenant_alerts ĐANG MỞ (resolved_at NULL) dù since cũ", async () => {
    await db.getDb().run(
      "INSERT INTO tenant_alerts (id, tenant_id, code, severity, scope_json, since, resolved_at) VALUES (?, 1, 'c', 'warning', '{}', ?, NULL)",
      ["a-open", OLD],
    );
    await db.getDb().run(
      "INSERT INTO tenant_alerts (id, tenant_id, code, severity, scope_json, since, resolved_at) VALUES (?, 1, 'c', 'warning', '{}', ?, ?)",
      ["a-closed", OLD, OLD],
    );
    const r = await retention.pruneUsageData();
    assert.equal(r.alerts, 1);
    const left = await db.getDb().all<{ id: string }>("SELECT id FROM tenant_alerts");
    assert.deepEqual(left.map((x) => x.id), ["a-open"]);
  });

  it("tenant_usage_counters dọn theo 400 ngày cố định, KHÔNG theo USAGE_RETENTION_DAYS", async () => {
    const oldDay = new Date(Date.now() - 401 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const withinYear = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); // > 30 ngày nhưng < 400
    await db.getDb().run("INSERT INTO tenant_usage_counters (tenant_id, day, tool, units, requests, errors) VALUES (1, ?, 't', 1, 1, 0)", [oldDay]);
    await db.getDb().run("INSERT INTO tenant_usage_counters (tenant_id, day, tool, units, requests, errors) VALUES (1, ?, 't', 1, 1, 0)", [withinYear]);
    const r = await retention.pruneUsageData();
    assert.equal(r.counters, 1, "chỉ xoá dòng quá 400 ngày - dòng 60 ngày (quá 30 ngày USAGE_RETENTION_DAYS) vẫn giữ");
  });
});
