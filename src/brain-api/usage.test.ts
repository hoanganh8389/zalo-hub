/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:34 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — 7-day counts per fn from agent_turns.meta; newest refused call; bad meta skipped; code kept by trace
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { brainApiUsageOf } from "./usage.js";
import { drainBrainApiTrace, noteBrainApi, resetBrainApiTraceForTest, traceCode } from "./trace.js";

const meta = (lines: unknown[]) => JSON.stringify({ trace_id: "t", brain_api: lines });

describe("brain-api usage (S131-C3)", () => {
  it("counts calls, refusals, pack answers, rows and average ms per fn", () => {
    const u = brainApiUsageOf([
      { created_at: "2026-10-24T01:00:00.000Z", meta: meta([{ fn: "find", tool: "journal.find", ms: 100, rows: 3, source: "site", door: "ready", gate: "pass" }, { fn: "get", tool: "journal.get", ms: 40, door: "ready", gate: "pass" }]) },
      { created_at: "2026-10-23T09:00:00.000Z", meta: meta([{ fn: "find", tool: "journal.find", ms: 300, rows: 1, source: "pack", door: "unread", gate: "pass" }]) },
    ]);
    assert.equal(u.turns, 2);
    assert.deepEqual(u.by_fn.find, { calls: 2, refused: 0, from_pack: 1, rows: 4, avg_ms: 200 });
    assert.equal(u.by_fn.get!.calls, 1);
    assert.equal(u.last_error, null);
  });

  it("the newest refused line is the last error (rows come newest first), with its code and door", () => {
    const u = brainApiUsageOf([
      { created_at: "2026-10-24T01:00:00.000Z", meta: meta([{ fn: "record", tool: "journal.record", ms: 0, door: "missing", gate: "refuse", code: "journal_not_loaded" }]) },
      { created_at: "2026-10-22T01:00:00.000Z", meta: meta([{ fn: "find", tool: "journal.find", ms: 0, door: "old", gate: "refuse", code: "journal_door_old" }]) },
    ]);
    assert.deepEqual(u.last_error, { fn: "record", code: "journal_not_loaded", door: "missing", at: "2026-10-24T01:00:00.000Z" });
    assert.equal(u.by_fn.record!.refused, 1);
    assert.equal(u.by_fn.find!.refused, 1);
  });

  it("skips broken meta, turns without brain_api and unknown fns", () => {
    const u = brainApiUsageOf([
      { created_at: "x", meta: "{not json" },
      { created_at: "x", meta: null },
      { created_at: "x", meta: JSON.stringify({ trace_id: "t" }) },
      { created_at: "x", meta: meta([{ fn: "drop_table", tool: "x", ms: 1, door: "ready" }]) },
    ]);
    assert.equal(Object.keys(u.by_fn).length, 0);
    assert.equal(u.turns, 1);
  });

  it("trace keeps only a clean error code on the entry", () => {
    resetBrainApiTraceForTest();
    assert.equal(traceCode("journal_not_loaded"), "journal_not_loaded");
    assert.equal(traceCode("Lỗi: <script>"), undefined);
    noteBrainApi("turn-1", { fn: "record", tool: "journal.record", ms: 0, door: "missing", gate: "refuse" }, { code: "JOURNAL_NOT_LOADED" });
    noteBrainApi("turn-1", { fn: "find", tool: "journal.find", ms: 5, door: "ready", gate: "pass" }, { code: "has space" });
    const lines = drainBrainApiTrace("turn-1");
    assert.equal(lines[0]!.code, "journal_not_loaded");
    assert.equal("code" in lines[1]!, false);
  });
});
