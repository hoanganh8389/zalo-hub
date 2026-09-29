import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { openSqlitePort, type SqlitePort } from "./sqlite-driver.js";

/**
 * Driver SQLite thuần - không cần env, mở thẳng file tạm. Ca quan trọng nhất là
 * KHOÁ GIAO DỊCH: thao tác ngoài `withTx` phải đợi giao dịch đang mở kết thúc,
 * nếu không câu lệnh của luồng khác lọt vào giữa và bị ROLLBACK oan.
 */
let dir: string;
let port: SqlitePort;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-sqlite-driver-"));
  port = openSqlitePort({
    file: path.join(dir, "t.db"),
    onOpen: (raw) => raw.exec("CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0)"),
  });
});

after(async () => {
  await port.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("sqlite-driver", () => {
  it("dialect = sqlite, ping OK, WAL bật", async () => {
    assert.equal(port.dialect, "sqlite");
    assert.equal(await port.ping(), true);
    const mode = port.raw.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    assert.equal(mode.journal_mode, "wal");
  });

  it("run trả changes + lastInsertId; get/all trả đúng dòng", async () => {
    const r1 = await port.run("INSERT INTO items (name, n) VALUES (?, ?)", ["a", 1]);
    assert.equal(r1.changes, 1);
    assert.ok(r1.lastInsertId >= 1);
    const r2 = await port.run("INSERT INTO items (name, n) VALUES (?, ?)", ["b", 2]);
    assert.equal(r2.lastInsertId, r1.lastInsertId + 1);

    const one = await port.get<{ id: number; name: string; n: number }>("SELECT * FROM items WHERE id = ?", [r1.lastInsertId]);
    assert.deepEqual({ ...one }, { id: r1.lastInsertId, name: "a", n: 1 });
    assert.equal(await port.get("SELECT * FROM items WHERE id = ?", [-1]), undefined);

    const all = await port.all<{ name: string }>("SELECT name FROM items ORDER BY id");
    assert.deepEqual(
      all.map((r) => r.name),
      ["a", "b"],
    );

    const upd = await port.run("UPDATE items SET n = n + 10 WHERE name IN (?, ?)", ["a", "b"]);
    assert.equal(upd.changes, 2);
    // UPDATE không có lastInsertId mới - vẫn là số, không NaN
    assert.equal(typeof upd.lastInsertId, "number");
  });

  it("exec chạy nhiều câu DDL/DML không tham số", async () => {
    await port.exec("CREATE TABLE t2 (x INTEGER); INSERT INTO t2 VALUES (1); INSERT INTO t2 VALUES (2);");
    const rows = await port.all<{ x: number }>("SELECT x FROM t2 ORDER BY x");
    assert.deepEqual(
      rows.map((r) => r.x),
      [1, 2],
    );
  });

  it("tham số undefined được coi là NULL", async () => {
    const r = await port.run("INSERT INTO items (name, n) VALUES (?, COALESCE(?, 7))", ["c", undefined as unknown as null]);
    const row = await port.get<{ n: number }>("SELECT n FROM items WHERE id = ?", [r.lastInsertId]);
    assert.equal(row?.n, 7);
  });

  it("withTx commit: trả kết quả của fn và dữ liệu còn lại", async () => {
    const id = await port.withTx(async (tx) => {
      assert.equal(tx.dialect, "sqlite");
      const r = await tx.run("INSERT INTO items (name) VALUES (?)", ["tx-ok"]);
      await tx.run("UPDATE items SET n = 5 WHERE id = ?", [r.lastInsertId]);
      return r.lastInsertId;
    });
    const row = await port.get<{ name: string; n: number }>("SELECT name, n FROM items WHERE id = ?", [id]);
    assert.deepEqual({ ...row }, { name: "tx-ok", n: 5 });
  });

  it("withTx rollback: fn ném ⇒ không còn dòng nào, lỗi gốc được ném ra", async () => {
    const truoc = (await port.get<{ n: number }>("SELECT COUNT(*) AS n FROM items"))!.n;
    await assert.rejects(
      port.withTx(async (tx) => {
        await tx.run("INSERT INTO items (name) VALUES (?)", ["tx-fail-1"]);
        await tx.run("INSERT INTO items (name) VALUES (?)", ["tx-fail-2"]);
        throw new Error("hỏng giữa chừng");
      }),
      /hỏng giữa chừng/,
    );
    const sau = (await port.get<{ n: number }>("SELECT COUNT(*) AS n FROM items"))!.n;
    assert.equal(sau, truoc);
    // Sau rollback, port vẫn dùng bình thường (không kẹt trong giao dịch)
    await port.run("INSERT INTO items (name) VALUES (?)", ["sau-rollback"]);
    assert.ok(await port.get("SELECT 1 AS x FROM items WHERE name = ?", ["sau-rollback"]));
  });

  it("khoá giao dịch: thao tác ngoài withTx đợi tới khi commit (thứ tự A, B, commit, C)", async () => {
    const thuTu: string[] = [];
    const tx = port.withTx(async (t) => {
      await t.run("INSERT INTO items (name) VALUES (?)", ["lock-A"]);
      thuTu.push("A");
      await sleep(30);
      await t.run("INSERT INTO items (name) VALUES (?)", ["lock-B"]);
      thuTu.push("B");
      await sleep(10);
      thuTu.push("commit");
    });
    // Cho giao dịch mở xong (BEGIN đã chạy) rồi mới bắn thao tác ngoài
    await sleep(5);
    const ngoai = port.run("INSERT INTO items (name) VALUES (?)", ["lock-C"]).then((r) => {
      thuTu.push("C");
      return r.lastInsertId;
    });
    const ngoaiGet = port.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE name LIKE 'lock-%'").then((r) => {
      thuTu.push("get");
      return r!.n;
    });

    await tx;
    const idC = await ngoai;
    const dem = await ngoaiGet;

    assert.deepEqual(thuTu.slice(0, 3), ["A", "B", "commit"]);
    assert.ok(thuTu.indexOf("C") > thuTu.indexOf("commit"));
    assert.ok(thuTu.indexOf("get") > thuTu.indexOf("commit"));
    // C được chèn SAU B ⇒ id lớn hơn
    const idB = (await port.get<{ id: number }>("SELECT id FROM items WHERE name = ?", ["lock-B"]))!.id;
    assert.ok(idC > idB, `id C (${idC}) phải > id B (${idB})`);
    // get chạy sau commit nên thấy đủ cả 3 dòng
    assert.equal(dem, 3);
  });

  it("khoá giao dịch: giao dịch hỏng không kéo theo thao tác ngoài bị rollback", async () => {
    const tx = port.withTx(async (t) => {
      await t.run("INSERT INTO items (name) VALUES (?)", ["bad-A"]);
      await sleep(20);
      throw new Error("rollback");
    });
    await sleep(5);
    const ngoai = port.run("INSERT INTO items (name) VALUES (?)", ["survivor"]);
    await assert.rejects(tx, /rollback/);
    await ngoai;
    assert.equal(await port.get("SELECT 1 AS x FROM items WHERE name = ?", ["bad-A"]), undefined);
    assert.ok(await port.get("SELECT 1 AS x FROM items WHERE name = ?", ["survivor"]));
  });

  it("hai withTx nối tiếp: cái sau đợi cái trước", async () => {
    const thuTu: string[] = [];
    const t1 = port.withTx(async (t) => {
      await t.run("INSERT INTO items (name) VALUES (?)", ["seq-1"]);
      await sleep(20);
      thuTu.push("t1");
    });
    const t2 = port.withTx(async (t) => {
      await t.run("INSERT INTO items (name) VALUES (?)", ["seq-2"]);
      thuTu.push("t2");
    });
    await Promise.all([t1, t2]);
    assert.deepEqual(thuTu, ["t1", "t2"]);
  });
});
