import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { copyTable, copyTables, formatCopyReport, readOnlySqliteExecutor } from "./copy-tables.js";
import { DATA_TABLES, MIGRATIONS, runSqliteMigrations } from "./migrations/index.js";
import { SQLITE_BASE_SCHEMA } from "./migrations/sqlite-schema.js";
import { openSqlitePort, type SqlitePort } from "./sqlite-driver.js";

/**
 * Lõi di trú chạy trên `DbExecutor` nên kiểm được sqlite → sqlite: nguồn là
 * file mở CHỈ ĐỌC bằng node:sqlite (như CLI), đích là port đã migration. Kiểm
 * giữ id, giữ chuỗi JSON, 0/1 boolean, phân trang qua nhiều lô, dry-run không
 * ghi, truncate, và DB nguồn hình dạng CŨ (thiếu bảng/cột tenant).
 */
let dir: string;
/** Mọi handle mở trong test - đóng ở `after` TRƯỚC khi xoá thư mục (Windows: file đang mở không xoá được) */
const dangMo: { close(): void | Promise<void> }[] = [];

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-copy-tables-"));
});

after(async () => {
  for (const h of dangMo.reverse()) await h.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function moNguon(file: string): DatabaseSync {
  const raw = new DatabaseSync(file, { readOnly: true });
  dangMo.push(raw);
  return raw;
}

function taoNguonDayDu(file: string, soTin: number): void {
  const raw = new DatabaseSync(file);
  runSqliteMigrations(raw);
  const now = new Date().toISOString();
  raw.prepare("INSERT INTO agents (id, name, persona, tenant_id, faq, disabled_tools, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    "agent-1",
    "Não",
    "persona",
    3,
    '[{"q":"giờ mở cửa?","a":"8h"}]',
    '["web_search"]',
    now,
  );
  raw.prepare(
    "INSERT INTO accounts (id, label, agent_id, tenant_id, enabled, allowlist_user_ids, disabled_tools, office_hours, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("acc-1", "Số 1", "agent-1", 3, 0, '["u1","u2"]', "[]", "", now);
  raw.prepare("INSERT INTO threads (account_id, thread_id, thread_type, display_name, bot_enabled, tenant_id) VALUES (?, ?, ?, ?, ?, ?)").run(
    "acc-1",
    "th-1",
    0,
    "Khách",
    1,
    3,
  );
  const ins = raw.prepare(
    "INSERT INTO messages (tenant_id, account_id, thread_id, role, content, images, sent_msg_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (let i = 1; i <= soTin; i++) {
    ins.run(3, "acc-1", "th-1", i % 2 ? "user" : "assistant", `tin ${i}`, i % 10 === 0 ? '["media/a.jpg"]' : null, null, now);
  }
  raw.prepare("INSERT INTO runtime_settings (key, value, updated_at) VALUES (?, ?, ?)").run("llm_model", "m-1", now);
  raw.prepare("INSERT INTO tenants (key_id, client_instance_id, created_at, updated_at) VALUES (?, ?, ?, ?)").run(3, "site-3", now, now);
  raw.prepare(
    "INSERT INTO outbox (tenant_id, account_id, event, payload, status, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(3, "acc-1", "bot_reply", '{"event":"bot_reply"}', "sent", now, now);
  raw.close();
}

function moDich(file: string): SqlitePort {
  const port = openSqlitePort({ file, onOpen: (raw) => runSqliteMigrations(raw) });
  dangMo.push(port);
  return port;
}

describe("copy-tables (sqlite → sqlite)", () => {
  it("chép đủ bảng, giữ id, JSON là chuỗi, 0 lệch đếm; phân trang nhiều lô", async () => {
    const srcFile = path.join(dir, "src-full.db");
    taoNguonDayDu(srcFile, 1234);
    const srcRaw = moNguon(srcFile);
    const src = readOnlySqliteExecutor(srcRaw);
    const dest = moDich(path.join(dir, "dest-full.db"));
    const logs: string[] = [];

    const report = await copyTables(src, dest, { batchSize: 500, log: (l) => logs.push(l) });
    assert.equal(report.ok, true, formatCopyReport(report));
    assert.equal(report.dryRun, false);
    assert.equal(report.tables.length, DATA_TABLES.length + 1);
    const msg = report.tables.find((t) => t.table === "messages")!;
    assert.equal(msg.source, 1234);
    assert.equal(msg.dest, 1234);
    assert.equal(msg.copied, 1234);
    assert.deepEqual(msg.skippedColumns, []);
    // 3 lô: 500 + 500 + 234
    assert.deepEqual(
      logs.filter((l) => l.includes("messages:")),
      ["  messages: 500/1234", "  messages: 1000/1234", "  messages: 1234/1234"],
    );

    // id giữ nguyên, nội dung đúng thứ tự
    const m10 = await dest.get<{ id: number; content: string; images: string | null; tenant_id: number }>(
      "SELECT id, content, images, tenant_id FROM messages WHERE id = 10",
    );
    assert.equal(m10?.content, "tin 10");
    assert.equal(m10?.images, '["media/a.jpg"]');
    assert.equal(Number(m10?.tenant_id), 3);
    const last = await dest.get<{ id: number }>("SELECT MAX(id) AS id FROM messages");
    assert.equal(Number(last?.id), 1234);

    // JSON giữ chuỗi, boolean giữ 0/1
    const acc = await dest.get<{ enabled: number; allowlist_user_ids: string; office_hours: string }>(
      "SELECT enabled, allowlist_user_ids, office_hours FROM accounts WHERE id = 'acc-1'",
    );
    assert.equal(acc?.enabled, 0);
    assert.equal(acc?.allowlist_user_ids, '["u1","u2"]');
    assert.equal(acc?.office_hours, "");
    const ag = await dest.get<{ faq: string }>("SELECT faq FROM agents WHERE id = 'agent-1'");
    assert.equal(ag?.faq, '[{"q":"giờ mở cửa?","a":"8h"}]');

    // Cột `key` bọc backtick chạy được
    const rs = await dest.get<{ value: string }>("SELECT value FROM runtime_settings WHERE `key` = 'llm_model'");
    assert.equal(rs?.value, "m-1");

    // schema_migrations: đích đã có sẵn 3 bước (INSERT OR IGNORE) - vẫn khớp đếm
    const sm = report.tables.find((t) => t.table === "schema_migrations")!;
    assert.equal(sm.ok, true);
    assert.equal(sm.source, sm.dest);

    // Bảng markdown có dòng tổng
    const md = formatCopyReport(report);
    assert.match(md, /\| messages \| 1234 \| 1234 \| 1234 \| khớp \|/);
    assert.match(md, /0 lệch đếm/);

  });

  it("copyTables --truncate chạy lần hai: xoá con trước cha rồi chép lại, 0 lệch", async () => {
    const srcFile = path.join(dir, "src-trunc.db");
    taoNguonDayDu(srcFile, 25);
    const src = readOnlySqliteExecutor(moNguon(srcFile));
    const dest = moDich(path.join(dir, "dest-trunc.db"));
    assert.equal((await copyTables(src, dest)).ok, true);
    const lan2 = await copyTables(src, dest, { truncate: true });
    assert.equal(lan2.ok, true, formatCopyReport(lan2));
    assert.equal(Number((await dest.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages"))?.n), 25);
  });

  it("dry-run: chỉ đếm, không ghi gì vào đích", async () => {
    const srcFile = path.join(dir, "src-dry.db");
    taoNguonDayDu(srcFile, 20);
    const srcRaw = moNguon(srcFile);
    const dest = moDich(path.join(dir, "dest-dry.db"));

    const report = await copyTables(readOnlySqliteExecutor(srcRaw), dest, { dryRun: true });
    assert.equal(report.dryRun, true);
    assert.equal(report.totalCopied, 0);
    const msg = report.tables.find((t) => t.table === "messages")!;
    assert.equal(msg.source, 20);
    assert.equal(msg.dest, 0);
    assert.equal(msg.ok, false, "dry-run báo lệch vì đích còn rỗng");
    assert.equal(Number((await dest.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages"))?.n), 0);

  });

  it("chép lần hai trùng khoá ⇒ lỗi (giao dịch rollback, không chép nửa chừng); --truncate thì sạch rồi chép lại", async () => {
    const srcFile = path.join(dir, "src-twice.db");
    taoNguonDayDu(srcFile, 30);
    const srcRaw = moNguon(srcFile);
    const src = readOnlySqliteExecutor(srcRaw);
    const dest = moDich(path.join(dir, "dest-twice.db"));

    // bảng cha trước: đích cưỡng chế tenant nên messages không vào được khi account chưa có
    await copyTable(src, dest, "agents");
    await copyTable(src, dest, "accounts");
    const r1 = await copyTable(src, dest, "messages", { batchSize: 7 });
    assert.equal(r1.ok, true);
    await assert.rejects(copyTable(src, dest, "messages", { batchSize: 7 }), /UNIQUE|PRIMARY KEY|constraint/i);
    assert.equal(Number((await dest.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages"))?.n), 30, "lô hỏng không để lại dòng thừa");

    const r2 = await copyTable(src, dest, "messages", { batchSize: 7, truncate: true });
    assert.equal(r2.ok, true);
    assert.equal(r2.copied, 30);
    assert.equal(r2.dest, 30);

  });

  it("nguồn hình dạng CŨ (chỉ schema Libe gốc): bảng tenant vắng ⇒ ghi chú, cột tenant_id ở đích nhận DEFAULT 0", async () => {
    const srcFile = path.join(dir, "src-old.db");
    const cu = new DatabaseSync(srcFile);
    cu.exec(SQLITE_BASE_SCHEMA);
    cu.prepare("INSERT INTO accounts (id, label, agent_id) VALUES (?, ?, ?)").run("acc-cu", "Cũ", "agent-cu");
    for (let i = 0; i < 3; i++) {
      cu.prepare("INSERT INTO messages (account_id, thread_id, role, content) VALUES (?, ?, ?, ?)").run("acc-cu", "t", "user", `m${i}`);
    }
    cu.close();
    const srcRaw = moNguon(srcFile);
    const dest = moDich(path.join(dir, "dest-old.db"));

    const report = await copyTables(readOnlySqliteExecutor(srcRaw), dest);
    assert.equal(report.ok, true, formatCopyReport(report));
    const tenants = report.tables.find((t) => t.table === "tenants")!;
    assert.equal(tenants.source, null);
    assert.equal(tenants.note, "không có ở nguồn");
    const sm = report.tables.find((t) => t.table === "schema_migrations")!;
    assert.equal(sm.source, null, "DB cũ chưa có schema_migrations");
    assert.equal(sm.ok, true, "bước migration là của đích, nguồn Libe gốc không có ⇒ không tính lệch");
    assert.equal(sm.dest, MIGRATIONS.length, "đích tự ghi mọi bước migration của nó");

    const acc = await dest.get<{ tenant_id: number; mode: string }>("SELECT tenant_id, mode FROM accounts WHERE id = 'acc-cu'");
    assert.equal(Number(acc?.tenant_id), 0);
    assert.equal(acc?.mode, "auto");
    assert.equal(Number((await dest.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages"))?.n), 3);

  });

  it("bảng chỉ có ở nguồn (không có ở đích) ⇒ ok=false, ghi chú", async () => {
    const srcFile = path.join(dir, "src-extra.db");
    const raw = new DatabaseSync(srcFile);
    raw.exec("CREATE TABLE la (id INTEGER PRIMARY KEY, x TEXT); INSERT INTO la (x) VALUES ('1');");
    raw.close();
    const srcRaw = moNguon(srcFile);
    const dest = moDich(path.join(dir, "dest-extra.db"));
    const r = await copyTable(readOnlySqliteExecutor(srcRaw), dest, "la");
    assert.equal(r.ok, false);
    assert.equal(r.dest, null);
    assert.equal(r.note, "không có ở đích");
  });

  it("executor nguồn chỉ đọc từ chối run/exec", async () => {
    const raw = new DatabaseSync(":memory:");
    const x = readOnlySqliteExecutor(raw);
    await assert.rejects(x.run("CREATE TABLE t (a)"), /chỉ đọc/);
    await assert.rejects(x.exec("CREATE TABLE t (a)"), /chỉ đọc/);
    raw.close();
  });
});
