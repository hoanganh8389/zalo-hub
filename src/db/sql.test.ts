import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intParam, likeParam, upsertSql } from "./sql.js";

/**
 * `sql.ts` là module thuần (không chạm env/DB) - test tĩnh trên chuỗi SQL sinh
 * ra. Mỗi chỗ hai dialect KHÁC NHAU (ON CONFLICT vs ON DUPLICATE KEY, EXCLUDED
 * vs VALUES(), WHERE vs CASE) đều có một ca riêng để lệch là thấy ngay.
 */
describe("upsertSql", () => {
  const spec = {
    table: "contacts",
    insert: ["tenant_id", "account_id", "user_id", "display_name", "last_seen"],
    conflict: ["account_id", "user_id"],
    update: {
      message_count: "message_count + 1",
      last_seen: "EXCLUDED.last_seen",
      display_name: "CASE WHEN EXCLUDED.display_name != '' THEN EXCLUDED.display_name ELSE display_name END",
    },
  };

  it("sqlite: ON CONFLICT … DO UPDATE với excluded.col", () => {
    const sql = upsertSql(spec, "sqlite");
    assert.equal(
      sql,
      "INSERT INTO contacts (tenant_id, account_id, user_id, display_name, last_seen) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT (account_id, user_id) DO UPDATE SET message_count = message_count + 1, last_seen = excluded.last_seen, " +
        "display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE display_name END",
    );
  });

  it("mysql: ON DUPLICATE KEY UPDATE và EXCLUDED.col → VALUES(col)", () => {
    const sql = upsertSql(spec, "mysql");
    assert.equal(
      sql,
      "INSERT INTO contacts (tenant_id, account_id, user_id, display_name, last_seen) VALUES (?, ?, ?, ?, ?) " +
        "ON DUPLICATE KEY UPDATE message_count = message_count + 1, last_seen = VALUES(last_seen), " +
        "display_name = CASE WHEN VALUES(display_name) != '' THEN VALUES(display_name) ELSE display_name END",
    );
    assert.doesNotMatch(sql, /EXCLUDED|excluded/);
  });

  it("số dấu ? bằng số cột insert ở cả hai dialect", () => {
    for (const d of ["sqlite", "mysql"] as const) {
      const marks = upsertSql(spec, d).match(/\?/g)?.length ?? 0;
      assert.equal(marks, spec.insert.length, d);
    }
  });

  it("không có update ⇒ INSERT OR IGNORE / INSERT IGNORE", () => {
    const s = { table: "t", insert: ["a", "b"], conflict: ["a"] };
    assert.equal(upsertSql(s, "sqlite"), "INSERT OR IGNORE INTO t (a, b) VALUES (?, ?)");
    assert.equal(upsertSql(s, "mysql"), "INSERT IGNORE INTO t (a, b) VALUES (?, ?)");
    // update rỗng tường minh cũng là ignore
    assert.equal(upsertSql({ ...s, update: {} }, "mysql"), "INSERT IGNORE INTO t (a, b) VALUES (?, ?)");
  });

  it("updateWhere: sqlite thêm WHERE sau SET, mysql bọc từng cột bằng CASE", () => {
    const s = {
      table: "proactive_send_counters",
      insert: ["account_id", "thread_id", "day_key", "count", "updated_at"],
      conflict: ["account_id", "thread_id", "day_key"],
      update: { count: "count + 1", updated_at: "EXCLUDED.updated_at" },
      updateWhere: "count < 5",
    };
    assert.equal(
      upsertSql(s, "sqlite"),
      "INSERT INTO proactive_send_counters (account_id, thread_id, day_key, count, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT (account_id, thread_id, day_key) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at WHERE count < 5",
    );
    assert.equal(
      upsertSql(s, "mysql"),
      "INSERT INTO proactive_send_counters (account_id, thread_id, day_key, count, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON DUPLICATE KEY UPDATE count = CASE WHEN count < 5 THEN count + 1 ELSE count END, " +
        "updated_at = CASE WHEN count < 5 THEN VALUES(updated_at) ELSE updated_at END",
    );
  });

  it("updateWhere có EXCLUDED cũng được dịch ở cả hai dialect", () => {
    const s = {
      table: "t",
      insert: ["k", "v"],
      conflict: ["k"],
      update: { v: "EXCLUDED.v" },
      updateWhere: "EXCLUDED.v != ''",
    };
    assert.match(upsertSql(s, "sqlite"), / WHERE excluded\.v != ''$/);
    assert.match(upsertSql(s, "mysql"), /CASE WHEN VALUES\(v\) != '' THEN VALUES\(v\) ELSE v END$/);
  });

  it("cột bọc backtick (`key`) giữ nguyên trong INSERT/ON CONFLICT", () => {
    const s = {
      table: "runtime_settings",
      insert: ["`key`", "value"],
      conflict: ["`key`"],
      update: { value: "EXCLUDED.value" },
    };
    assert.equal(
      upsertSql(s, "sqlite"),
      "INSERT INTO runtime_settings (`key`, value) VALUES (?, ?) ON CONFLICT (`key`) DO UPDATE SET value = excluded.value",
    );
    assert.equal(
      upsertSql(s, "mysql"),
      "INSERT INTO runtime_settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
    );
  });

  it("dịch EXCLUDED không phân biệt hoa thường", () => {
    const s = { table: "t", insert: ["a"], conflict: ["a"], update: { a: "excluded.a" } };
    assert.match(upsertSql(s, "mysql"), /VALUES\(a\)/);
    assert.match(upsertSql(s, "sqlite"), /excluded\.a/);
  });
});

describe("likeParam", () => {
  it("bọc %…% và coi undefined là rỗng", () => {
    assert.equal(likeParam("abc"), "%abc%");
    assert.equal(likeParam(undefined), "%%");
    assert.equal(likeParam(""), "%%");
  });
});

describe("intParam", () => {
  it("trả số nguyên không âm, rơi về fallback khi không hợp lệ", () => {
    assert.equal(intParam(12, 50), 12);
    assert.equal(intParam(12.9, 50), 12);
    assert.equal(intParam(0, 50), 0);
    assert.equal(intParam(-1, 50), 50);
    assert.equal(intParam(undefined, 50), 50);
    assert.equal(intParam(Number.NaN, 7), 7);
    assert.equal(intParam(Number.POSITIVE_INFINITY, 7), 7);
    // chuỗi số (query param) cũng ép được - mysql2 `query` chèn thẳng vào SQL nên phải là số
    assert.equal(intParam("25" as unknown as number, 50), 25);
    assert.equal(intParam("1 OR 1=1" as unknown as number, 50), 50);
  });
});
