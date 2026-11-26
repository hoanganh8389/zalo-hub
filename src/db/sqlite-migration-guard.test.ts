import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { auditCell, formatCellAudit } from "./cell-audit.js";
import { copyTables, readOnlySqliteExecutor } from "./copy-tables.js";
import { runSqliteMigrations } from "./migrations/index.js";
import type { DbExecutor } from "./port.js";
import {
  assertSqliteMigrated,
  buildMigrationMark,
  probeSqliteFile,
  readMigrationMark,
  SQLITE_FILE_NAME,
  SQLITE_MIGRATED_KEY,
  writeMigrationMark,
} from "./sqlite-migration-guard.js";
import { openSqlitePort, type SqlitePort } from "./sqlite-driver.js";

/**
 * R-ZH-MYSQL (phiếu 18 §3A.3): cell trên STORE_DRIVER=mysql từ chối khởi động khi SQLite còn
 * dữ liệu mà MySQL chưa có dấu di trú; dấu chỉ có sau di trú 0 lệch; kiểm toán độc lập bắt cả
 * hai kiểu mất dữ liệu thầm lặng (chưa di trú / còn ghi vào SQLite sau di trú).
 * Đích ở đây là SQLite (cùng `DbExecutor`); ca đối chiếu SQLite cũ bật `expectMigrated` tường minh.
 */
let dir: string;
const dangMo: { close(): void | Promise<void> }[] = [];

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-migration-guard-"));
});
after(async () => {
  for (const h of dangMo.reverse()) await h.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function thuMuc(ten: string): string {
  const d = path.join(dir, ten);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** SQLite kiểu "cell cũ": đã migration; `soAccount`/`soTin` dòng thật */
function taoSqlite(dataDir: string, soAccount: number, soTin: number): string {
  const file = path.join(dataDir, SQLITE_FILE_NAME);
  const raw = new DatabaseSync(file);
  try {
    runSqliteMigrations(raw);
    const now = new Date().toISOString();
    if (soAccount > 0) raw.prepare("INSERT INTO agents (id, name, persona, created_at) VALUES ('agent-1', 'Não', 'p', ?)").run(now);
    for (let i = 1; i <= soAccount; i++) {
      raw.prepare("INSERT INTO accounts (id, label, agent_id, created_at) VALUES (?, ?, 'agent-1', ?)").run(`acc-${i}`, `Số ${i}`, now);
    }
    for (let i = 1; i <= soTin; i++) {
      raw.prepare("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, 'acc-1', 't', 'user', ?, ?)").run(`tin ${i}`, now);
    }
  } finally {
    raw.close();
  }
  return file;
}

function moDich(name: string): SqlitePort {
  const port = openSqlitePort({ file: path.join(dir, `${name}.db`), onOpen: (raw) => runSqliteMigrations(raw) });
  dangMo.push(port);
  return port;
}

describe("probeSqliteFile", () => {
  it("không file / file rỗng / có schema không dữ liệu ⇒ hasData=false", () => {
    const d = thuMuc("probe-none");
    assert.equal(probeSqliteFile(path.join(d, SQLITE_FILE_NAME)).exists, false);
    fs.writeFileSync(path.join(d, SQLITE_FILE_NAME), "");
    assert.equal(probeSqliteFile(path.join(d, SQLITE_FILE_NAME)).hasData, false);
    const d2 = thuMuc("probe-empty");
    const p = probeSqliteFile(taoSqlite(d2, 0, 0));
    assert.equal(p.exists, true);
    assert.equal(p.hasData, false);
  });

  it("đếm accounts/messages/contacts; chỉ cần một bảng có dòng là hasData", () => {
    const d = thuMuc("probe-data");
    const p = probeSqliteFile(taoSqlite(d, 2, 5));
    assert.deepEqual(p.counts, { accounts: 2, messages: 5, contacts: 0 });
    assert.equal(p.hasData, true);
  });

  it("file tồn tại mà không đọc được ⇒ ném lỗi (fail closed), không âm thầm coi là rỗng", () => {
    const d = thuMuc("probe-garbage");
    fs.writeFileSync(path.join(d, SQLITE_FILE_NAME), "đây không phải SQLite ".repeat(200));
    assert.throws(() => probeSqliteFile(path.join(d, SQLITE_FILE_NAME)), /Không đọc được file SQLite/);
  });

  it("chỉ đọc: không tạo -wal/-shm cạnh file nguồn, không đổi nội dung", () => {
    const d = thuMuc("probe-readonly");
    const file = taoSqlite(d, 1, 3);
    const truoc = fs.readFileSync(file);
    probeSqliteFile(file);
    assert.ok(truoc.equals(fs.readFileSync(file)));
    assert.deepEqual(fs.readdirSync(d).sort(), [SQLITE_FILE_NAME]);
  });
});

describe("assertSqliteMigrated (chốt chặn khởi động)", () => {
  it("không có file SQLite ⇒ qua (cell mới tinh trên MySQL)", async () => {
    await assertSqliteMigrated(moDich("g-none"), thuMuc("g-none"));
  });

  it("SQLite còn dữ liệu, MySQL chưa có dấu ⇒ từ chối và nêu đúng lệnh cần chạy", async () => {
    const d = thuMuc("g-refuse");
    taoSqlite(d, 1, 4);
    await assert.rejects(assertSqliteMigrated(moDich("g-refuse"), d), (err: Error) => {
      assert.match(err.message, /R-ZH-MYSQL/);
      assert.match(err.message, /accounts=1, messages=4, contacts=0/);
      assert.match(err.message, /migrate-sqlite-to-mysql\.js --from .*--dry-run/);
      assert.match(err.message, /--truncate/);
      assert.match(err.message, /đổi tên\/dời zalo-agent\.db/, "đường thoát có chủ ý phải được nói rõ");
      return true;
    });
  });

  it("có dấu di trú ⇒ qua, kể cả khi SQLite còn nguyên (giữ chỉ đọc 14 ngày)", async () => {
    const d = thuMuc("g-marked");
    const file = taoSqlite(d, 1, 4);
    const dich = moDich("g-marked");
    await writeMigrationMark(dich, { at: new Date().toISOString(), from: file, counts: { accounts: 1, messages: 4, contacts: 0 } });
    await assertSqliteMigrated(dich, d);
    const mark = await readMigrationMark(dich);
    assert.equal(mark?.from, SQLITE_FILE_NAME, "chỉ giữ tên file, không lộ đường dẫn");
    assert.equal(mark?.counts.messages, 4);
  });

  it("dấu nằm ở runtime_settings._system.sqlite_migrated và ghi đè được (chạy lại di trú)", async () => {
    const dich = moDich("g-key");
    await writeMigrationMark(dich, { at: "a", from: "x.db", counts: { accounts: 1 } });
    await writeMigrationMark(dich, { at: "b", from: "x.db", counts: { accounts: 2 } });
    const rows = await dich.all<{ key: string }>("SELECT `key` FROM runtime_settings WHERE `key` = ?", [SQLITE_MIGRATED_KEY]);
    assert.equal(rows.length, 1);
    assert.equal((await readMigrationMark(dich))?.at, "b");
  });

  it("file SQLite hỏng ⇒ từ chối khởi động thay vì chạy tiếp trên MySQL", async () => {
    const d = thuMuc("g-corrupt");
    fs.writeFileSync(path.join(d, SQLITE_FILE_NAME), "rác ".repeat(3000));
    await assert.rejects(assertSqliteMigrated(moDich("g-corrupt"), d), /Không đọc được file SQLite/);
  });
});

describe("di trú thật → dấu → chốt chặn (đường cutover 2B)", () => {
  it("sau copyTables 0 lệch + writeMigrationMark thì cell khởi động được; dấu mang số đếm nguồn", async () => {
    const d = thuMuc("e2e");
    const file = taoSqlite(d, 2, 7);
    const raw = new DatabaseSync(file, { readOnly: true });
    dangMo.push(raw);
    const src = readOnlySqliteExecutor(raw);
    const dich = moDich("e2e");

    await assert.rejects(assertSqliteMigrated(dich, d), /R-ZH-MYSQL/, "trước di trú: chặn");
    const report = await copyTables(src, dich, { truncate: true });
    assert.equal(report.ok, true);
    await assert.rejects(assertSqliteMigrated(dich, d), /R-ZH-MYSQL/, "copy xong nhưng chưa đóng dấu vẫn chặn: dấu chỉ ghi sau kiểm toán tenant");

    const mark = await buildMigrationMark(src, file);
    assert.deepEqual(mark.counts, { accounts: 2, messages: 7, contacts: 0 });
    await writeMigrationMark(dich, mark);
    await assertSqliteMigrated(dich, d);
  });
});

describe("auditCell (kiểm toán độc lập)", () => {
  it("CSDL sạch ⇒ ok, đủ bảng DATA_TABLES + danh sách migration, báo cáo không chứa nội dung dữ liệu", async () => {
    const dich = moDich("a-clean");
    const r = await auditCell(dich);
    assert.equal(r.ok, true, formatCellAudit(r));
    // PHASE-0.81: 21 bảng gốc + 4 bảng brain-core (tenant_entitlements, knowledge_*)
    // PHASE-0.85 §Z5: +1 bảng account_presence · §Z3: +2 bảng tenant_usage_counters/tenant_spend
    // · §Z4: +1 bảng tool_usage · §Z6: +1 bảng tenant_alerts - bám DATA_TABLES, không đếm tay
    const { DATA_TABLES } = await import("./migrations/index.js");
    assert.equal(r.tables.length, DATA_TABLES.length);
    // PHASE-0.87 BC-3: +1 bảng projection_packs
    // [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — +1 bảng owner_claims
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — +2 bảng harness_jobs / harness_events
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — +1 bảng skill_plans
    assert.equal(DATA_TABLES.length, 69); // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5/Z6 — 67 + fb_inbound_seen + fb_threads (migration 065). [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — 65 + guru_day_counters (migration 062, PHASE-0.144) + broadcast_runs (migration 063). [2026-10-25 09:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8/B31 — 63 + cell_doc_reads + cell_label_events (migration 061). [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — 62 + meeting_sessions (migration 056). [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — 61 + cell_sheet_bindings (migration 054). [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1 — 58 + 3 assistant job tables (migration 053). [2026-10-17 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4 — 56 + outreach_drafts + zalo_directory (migration 052). [2026-10-17 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — 55 + composio_post_policy (migration 051).  [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5 — 54 + user_workspaces (migration 050). [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1 — 53 + composio_report (migration 047). [2026-10-15 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9 — 52 + job_outcomes (migration 046).[2026-10-15 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — 51 + activity_day_sent (migration 044; migration 043 only adds columns). [2026-10-15 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2 — 48 + composio_connections/pages/actions (migration 042). [2026-10-14 11:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — 47 + photo_video_jobs (migration 040). [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9 — 44 + channel_routes + channel_connections (migration 038) + channel_turn_trace (039, S109-B16). [2026-10-13 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — 41 + 2 bảng đối soát nhà cung cấp + 1 bảng của 037_gateway_tasks (agent khác). [2026-10-13 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6 — + 5 bảng sổ cái token
 // [2026-10-12 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — + deep_analysis_jobs
    assert.ok(r.tables.every((t) => t.rows !== null));
    assert.ok(r.migrations.length >= 5);
    assert.deepEqual(r.tenantIssues, []);
    assert.doesNotMatch(JSON.stringify(r), /password|secret|key_id/i);
  });

  it("dòng lệch tenant (đích bị cấy) ⇒ ok=false kèm tên bảng", async () => {
    const dich = moDich("a-tenant");
    const now = new Date().toISOString();
    await dich.run("INSERT INTO tenants (key_id, client_instance_id, created_at, updated_at) VALUES (5, 'site-5', ?, ?)", [now, now]);
    await dich.run("INSERT INTO agents (id, name, persona, tenant_id, created_at) VALUES ('t5:agent', 'Não', 'p', 5, ?)", [now]);
    await dich.run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES ('acc-t', 'x', 't5:agent', 5, ?)", [now]);
    dich.raw.exec("DROP TRIGGER trg_contacts_tenant_ins");
    await dich.run("INSERT INTO contacts (tenant_id, account_id, user_id, display_name, first_seen, last_seen, message_count) VALUES (0, 'acc-t', 'u', 'x', ?, ?, 1)", [now, now]);
    const r = await auditCell(dich);
    assert.equal(r.ok, false);
    assert.deepEqual(r.tenantIssues, [{ table: "contacts", mismatched: 1, orphans: 0 }]);
    assert.match(r.problems.join("\n"), /Cô lập tenant: contacts/);
  });

  it("MySQL chưa có dấu mà SQLite còn dữ liệu ⇒ ok=false; có dấu ⇒ sạch", async () => {
    const d = thuMuc("a-unmigrated");
    taoSqlite(d, 1, 3);
    const dich = moDich("a-unmigrated");
    const chua = await auditCell(dich, { dataDir: d, expectMigrated: true });
    assert.equal(chua.ok, false);
    assert.match(chua.problems.join("\n"), /chưa có dấu di trú/);

    await writeMigrationMark(dich, { at: new Date().toISOString(), from: SQLITE_FILE_NAME, counts: { accounts: 1, messages: 3, contacts: 0 } });
    const roi = await auditCell(dich, { dataDir: d, expectMigrated: true });
    assert.equal(roi.ok, true, formatCellAudit(roi));
    assert.equal(roi.migrationMark?.counts.messages, 3);
  });

  it("SQLite nhận thêm dòng SAU khi đã di trú ⇒ ok=false (còn tiến trình ghi vào SQLite)", async () => {
    const d = thuMuc("a-drift");
    const file = taoSqlite(d, 1, 3);
    const dich = moDich("a-drift");
    await writeMigrationMark(dich, { at: new Date().toISOString(), from: SQLITE_FILE_NAME, counts: { accounts: 1, messages: 3, contacts: 0 } });
    const raw = new DatabaseSync(file);
    try {
      raw.prepare("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, 'acc-1', 't', 'user', 'muộn', ?)").run(new Date().toISOString());
    } finally {
      raw.close();
    }
    const r = await auditCell(dich, { dataDir: d, expectMigrated: true });
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /SQLite\.messages có 4 dòng, nhiều hơn 3/);
  });

  it("chưa khởi tạo (không có schema_migrations) ⇒ ok=false, không ném lỗi", async () => {
    const trong: DbExecutor = {
      dialect: "mysql",
      async get() { return undefined; },
      async all() { return []; },
      async run() { return { changes: 0, lastInsertId: 0 }; },
      async exec() {},
    };
    const r = await auditCell(trong);
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /Chưa có schema_migrations/);
  });
});
