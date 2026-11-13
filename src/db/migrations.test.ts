import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { DATA_TABLES, MIGRATIONS, runSqliteMigrations } from "./migrations/index.js";
import { SQLITE_BASE_SCHEMA, SQLITE_TENANT_COLUMNS } from "./migrations/sqlite-schema.js";
import { openSqlitePort } from "./sqlite-driver.js";

/**
 * Migration SQLite chạy thẳng trên file tạm (không qua env/getDb) - ba ca:
 *   1. DB rỗng ⇒ đủ (DATA_TABLES.length) bảng + schema_migrations.
 *   2. Chạy lại ⇒ không làm gì, mỗi bước ghi đúng MỘT dòng.
 *   3. DB CŨ hình dạng Libe gốc (chỉ SQLITE_BASE_SCHEMA, không có tenant) ⇒
 *      nâng cấp tại chỗ thêm cột/bảng tenant, dữ liệu cũ nguyên vẹn.
 */
let dir: string;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-migrations-"));
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function tables(raw: DatabaseSync): string[] {
  return (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(
    (r) => r.name,
  );
}

function columns(raw: DatabaseSync, table: string): string[] {
  return (raw.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((r) => r.name);
}

function migrationRows(raw: DatabaseSync): { name: string; n: number }[] {
  return raw.prepare("SELECT name, COUNT(*) AS n FROM schema_migrations GROUP BY name ORDER BY name").all() as {
    name: string;
    n: number;
  }[];
}

describe("runSqliteMigrations", () => {
  it("DB rỗng: tạo đủ mọi bảng trong DATA_TABLES và ghi từng bước", () => {
    const raw = new DatabaseSync(path.join(dir, "fresh.db"));
    const ran = runSqliteMigrations(raw);
    assert.deepEqual(
      ran,
      MIGRATIONS.map((m) => m.name),
    );

    const co = new Set(tables(raw));
    for (const t of DATA_TABLES) assert.ok(co.has(t), `thiếu bảng ${t}`);
    assert.ok(co.has("schema_migrations"));

    // Cột tenant có mặt ngay trên DB mới
    for (const [t, c] of SQLITE_TENANT_COLUMNS) assert.ok(columns(raw, t).includes(c), `${t}.${c}`);
    raw.close();
  });

  it("chạy hai lần: lần hai không làm gì, schema_migrations mỗi bước đúng một dòng", () => {
    const file = path.join(dir, "twice.db");
    const raw1 = new DatabaseSync(file);
    runSqliteMigrations(raw1);
    raw1.close();

    const raw2 = new DatabaseSync(file);
    const ran = runSqliteMigrations(raw2);
    assert.deepEqual(ran, []);
    const rows = migrationRows(raw2);
    assert.equal(rows.length, MIGRATIONS.length);
    for (const r of rows) assert.equal(Number(r.n), 1, `bước ${r.name} ghi ${r.n} lần`);
    raw2.close();

    // Qua driver (onOpen) cũng idempotent
    const port = openSqlitePort({ file, onOpen: (raw) => assert.deepEqual(runSqliteMigrations(raw), []) });
    return port.close();
  });

  it("DB CŨ hình dạng Libe gốc: nâng cấp thêm cột/bảng tenant, không mất dữ liệu", () => {
    const file = path.join(dir, "old-shape.db");
    const cu = new DatabaseSync(file);
    cu.exec(SQLITE_BASE_SCHEMA);
    // Dữ liệu kiểu Libe gốc - không có tenant_id, không có cột thêm sau này
    cu.prepare("INSERT INTO agents (id, name, persona) VALUES (?, ?, ?)").run("agent-cu", "Não cũ", "persona cũ");
    cu.prepare("INSERT INTO accounts (id, label, agent_id) VALUES (?, ?, ?)").run("acc-cu", "Số cũ", "agent-cu");
    cu.prepare("INSERT INTO threads (account_id, thread_id, thread_type, display_name) VALUES (?, ?, ?, ?)").run(
      "acc-cu",
      "th-1",
      0,
      "Khách A",
    );
    for (let i = 0; i < 5; i++) {
      cu.prepare("INSERT INTO messages (account_id, thread_id, role, content) VALUES (?, ?, ?, ?)").run(
        "acc-cu",
        "th-1",
        i % 2 ? "assistant" : "user",
        `tin ${i}`,
      );
    }
    cu.prepare("INSERT INTO runtime_settings (key, value) VALUES (?, ?)").run("llm_model", "old-model");
    cu.prepare("INSERT INTO memories (account_id, subject_id, content, learned_in_thread_id) VALUES (?, ?, ?, ?)").run(
      "acc-cu",
      "u-1",
      "thích trà",
      "th-1",
    );
    assert.ok(!columns(cu, "accounts").includes("tenant_id"), "tiền đề: DB cũ chưa có tenant_id");
    assert.ok(!tables(cu).includes("tenants"), "tiền đề: DB cũ chưa có bảng tenants");
    cu.close();

    const raw = new DatabaseSync(file);
    const ran = runSqliteMigrations(raw);
    assert.deepEqual(
      ran,
      MIGRATIONS.map((m) => m.name),
    );

    // Bảng mới + cột mới
    const co = new Set(tables(raw));
    for (const t of DATA_TABLES) assert.ok(co.has(t), `thiếu bảng ${t}`);
    for (const [t, c] of SQLITE_TENANT_COLUMNS) assert.ok(columns(raw, t).includes(c), `${t}.${c}`);
    // Cột thêm dần của Libe gốc (SQLITE_BASE_COLUMNS) cũng được bổ sung
    assert.ok(columns(raw, "messages").includes("sent_msg_ids"));
    assert.ok(columns(raw, "agents").includes("stt_api_key"));

    // Dữ liệu cũ còn nguyên, tenant_id mặc định 0 (cell-local)
    const acc = raw.prepare("SELECT id, label, agent_id, tenant_id, mode, status FROM accounts").get() as Record<string, unknown>;
    assert.equal(acc.id, "acc-cu");
    assert.equal(acc.label, "Số cũ");
    assert.equal(acc.tenant_id, 0);
    assert.equal(acc.mode, "auto");
    assert.equal(acc.status, "logged_out");
    assert.equal((raw.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n, 5);
    assert.equal(
      (raw.prepare("SELECT content FROM messages ORDER BY id LIMIT 1").get() as { content: string }).content,
      "tin 0",
    );
    assert.equal((raw.prepare("SELECT tenant_id FROM messages LIMIT 1").get() as { tenant_id: number }).tenant_id, 0);
    assert.equal((raw.prepare("SELECT value FROM runtime_settings WHERE key = 'llm_model'").get() as { value: string }).value, "old-model");
    assert.equal((raw.prepare("SELECT content FROM memories").get() as { content: string }).content, "thích trà");
    assert.equal((raw.prepare("SELECT faq FROM agents").get() as { faq: string }).faq, "[]");

    // Index tenant đã tạo
    const idx = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((r) => r.name);
    assert.ok(idx.includes("idx_messages_tenant"));
    assert.ok(idx.includes("idx_accounts_tenant"));
    // [2026-10-07 04:05 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — 022: today's messages per client without a full scan
    assert.ok(idx.includes("idx_messages_created"));
    raw.close();
  });

  it("DATA_TABLES không trùng tên và không chứa schema_migrations", () => {
    assert.equal(new Set(DATA_TABLES).size, DATA_TABLES.length);
    assert.ok(!(DATA_TABLES as readonly string[]).includes("schema_migrations"));
  });
});
