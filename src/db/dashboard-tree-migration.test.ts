import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { MIGRATIONS, runSqliteMigrations } from "./migrations/index.js";

/**
 * PHASE-0.91 R-CLIENT-TREE - migrations 017 (threads) / 018 (scheduled_jobs): rows written BEFORE the columns existed get
 * their channel from the backfill (web thread ⇒ `wp` + the site's client_instance_id), no row is added or removed, and a
 * second run changes nothing.
 */
let dir: string;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-tree-"));
});
after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Run every migration up to (not including) `stop`, then let the caller seed rows in the old shape */
function migrateUntil(raw: DatabaseSync, stop: string): void {
  raw.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS) {
    if (m.name === stop) break;
    m.sqlite(raw);
    raw.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(m.name, "2026-10-04T00:00:00.000Z");
  }
}

describe("migrations 017/018 - dashboard tree", () => {
  it("backfill threads + scheduled_jobs channel, idempotent", () => {
    const raw = new DatabaseSync(path.join(dir, "tree.db"));
    try {
    raw.exec("PRAGMA foreign_keys = OFF");
    migrateUntil(raw, "017_threads_channel");
    const now = "2026-10-04T00:00:00.000Z";
    raw.prepare("INSERT INTO tenants (key_id, client_instance_id, callback_url, status, config_version, created_at, updated_at) VALUES (12, 'ci_abc', 'https://www.nhakhoaminhan.vn/wp-json/x', 'active', 0, ?, ?)").run(now, now);
    // migration 004 guards tenant integrity: a thread/job row needs its account in the same tenant
    const acc = raw.prepare("INSERT INTO accounts (id, label, agent_id, tenant_id) VALUES (?, ?, 'default', ?)");
    acc.run("0562608899", "0562 608 899", 12);
    acc.run("web-12", "Web", 12);
    acc.run("local-1", "Local", 0);
    const thread = raw.prepare("INSERT INTO threads (tenant_id, account_id, thread_id, thread_type, display_name, message_count, last_message_at, summary) VALUES (?, ?, ?, 0, '', 1, ?, '')");
    thread.run(12, "0562608899", "uid-1", now);
    thread.run(12, "0562608899", "web:gpt:39", now);
    thread.run(0, "local-1", "uid-2", now);
    const job = raw.prepare("INSERT INTO scheduled_jobs (id, tenant_id, account_id, thread_id, thread_type, name, kind, payload, schedule_kind, timezone, enabled, max_runs, created_by, created_at, updated_at) VALUES (?, ?, ?, 't', 0, 'n', 'message', 'p', 'once', '', 1, 1, 'x', ?, ?)");
    job.run("j1", 12, "0562608899", now, now);
    job.run("j2", 12, "web-12", now, now);

    const done = runSqliteMigrations(raw);
    assert.ok(done.includes("017_threads_channel") && done.includes("018_scheduled_jobs_tree"));

    const t = raw.prepare("SELECT thread_id, platform, channel_ref, role FROM threads ORDER BY thread_id").all().map((r) => ({ ...r })) as Record<string, string>[];
    assert.equal(t.length, 3, "no row added or removed");
    assert.deepEqual(t.find((r) => r.thread_id === "uid-1"), { thread_id: "uid-1", platform: "zalo", channel_ref: "0562608899", role: "customer" });
    assert.deepEqual(t.find((r) => r.thread_id === "web:gpt:39"), { thread_id: "web:gpt:39", platform: "wp", channel_ref: "ci_abc", role: "customer" });
    assert.equal(t.find((r) => r.thread_id === "uid-2")?.channel_ref, "local-1");

    const j = raw.prepare("SELECT id, platform, channel_ref, target_platform FROM scheduled_jobs ORDER BY id").all().map((r) => ({ ...r })) as Record<string, string | null>[];
    assert.deepEqual(j[0], { id: "j1", platform: "zalo", channel_ref: "0562608899", target_platform: null });
    assert.deepEqual(j[1], { id: "j2", platform: "wp", channel_ref: "ci_abc", target_platform: null });

    assert.deepEqual(runSqliteMigrations(raw), [], "second run does nothing");
    } finally {
      raw.close();
    }
  });
});
