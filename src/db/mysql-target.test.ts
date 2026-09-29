import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertDedicatedDatabase } from "./migrations/index.js";
import { validateMysqlTarget } from "./mysql-driver.js";
import type { DbExecutor } from "./port.js";

/**
 * Hai lớp chặn trước khi cell chạm vào một MySQL ở máy khác:
 *   1. MySQL không phải loopback thì BẮT BUỘC TLS;
 *   2. lần cài đầu chỉ vào CSDL RỖNG - không bao giờ vào CSDL của WP/app khác.
 */
function fakeExecutor(tables: string[]): DbExecutor {
  return {
    dialect: "mysql",
    get: async () => undefined,
    all: (async () => tables.map((name) => ({ name }))) as DbExecutor["all"],
    run: async () => ({ changes: 0, lastInsertId: 0 }),
    exec: async () => {},
  };
}

describe("validateMysqlTarget", () => {
  it("loopback và socket được phép không TLS", () => {
    for (const host of ["127.0.0.1", "localhost", "::1", "LOCALHOST"]) validateMysqlTarget({ host, ssl: "off" });
    validateMysqlTarget({ host: "203.0.113.10", socketPath: "/run/mysqld/mysqld.sock", ssl: "off" });
  });

  it("máy khác mà không TLS ⇒ ném lỗi (mặc định cũng là off)", () => {
    assert.throws(() => validateMysqlTarget({ host: "203.0.113.10", ssl: "off" }), /phải bật TLS/);
    assert.throws(() => validateMysqlTarget({ host: "db.example.com" }), /MYSQL_SSL=require/);
  });

  it("máy khác có require/verify ⇒ hợp lệ", () => {
    validateMysqlTarget({ host: "203.0.113.10", ssl: "require" });
    validateMysqlTarget({ host: "203.0.113.10", ssl: "verify" });
  });
});

describe("assertDedicatedDatabase", () => {
  it("CSDL rỗng ⇒ được cài", async () => {
    await assertDedicatedDatabase(fakeExecutor([]));
  });

  it("CSDL đã là của cell (có schema_migrations) ⇒ được chạy tiếp migration mới", async () => {
    await assertDedicatedDatabase(fakeExecutor(["schema_migrations", "messages", "accounts", "ro_accounts"]));
  });

  it("CSDL của WP ⇒ từ chối, nêu tên bảng, không có công tắc bỏ qua", async () => {
    await assert.rejects(
      assertDedicatedDatabase(fakeExecutor(["wp_options", "wp_posts", "wp_users"])),
      /không rỗng và không phải CSDL của zalo-hub \(3 bảng: wp_options, wp_posts, wp_users\)/,
    );
  });

  it("bảng trùng tên với bảng của cell nhưng chưa có schema_migrations ⇒ vẫn từ chối (của app khác)", async () => {
    await assert.rejects(assertDedicatedDatabase(fakeExecutor(["accounts", "messages"])), /CSDL riêng rỗng/);
  });

  it("nhiều bảng: chỉ liệt kê 8 tên đầu", async () => {
    const nhieu = Array.from({ length: 20 }, (_, i) => `t${String(i).padStart(2, "0")}`);
    await assert.rejects(assertDedicatedDatabase(fakeExecutor(nhieu)), /20 bảng: t00.*t07, …\)/);
  });
});
