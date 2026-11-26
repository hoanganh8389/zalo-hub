// [2026-11-14 09:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 HOTFIX — bizcityPutSummary must not send SQLite "ON CONFLICT" to MariaDB.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { upsertSql } from "../db/sql.js";

describe("memory_summaries upsert (MySQL)", () => {
  it("the store has no raw ON CONFLICT and the MySQL form is ON DUPLICATE KEY UPDATE with VALUES()", () => {
    const src = readFileSync(new URL("./memory-ladder-store.ts", import.meta.url), "utf8");
    assert.doesNotMatch(src, /ON CONFLICT \([a-z_, ]+\) DO UPDATE/, "no hand-written SQLite upsert");
    const sql = upsertSql({ table: "memory_summaries", insert: ["account_id", "scope", "scope_key", "summary"], conflict: ["account_id", "scope", "scope_key"], update: { summary: "EXCLUDED.summary" } }, "mysql");
    assert.doesNotMatch(sql, /ON CONFLICT/);
    assert.match(sql, /ON DUPLICATE KEY UPDATE summary = VALUES\(summary\)/);
  });
});
