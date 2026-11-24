// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — score band, why labels, filters.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callsQuery, missingExpected, parseCallFilters, scoreBand, whyLabel } from "./calls-model";

describe("PHASE-0.141 S141-U5 calls model", () => {
  it("score bands", () => {
    assert.equal(scoreBand(80), "good");
    assert.equal(scoreBand(79), "review");
    assert.equal(scoreBand(50), "review");
    assert.equal(scoreBand(49), "bad");
    assert.equal(scoreBand(null), "none");
  });
  it("why labels fall back to the code", () => {
    assert.equal(whyLabel("expected_tool_missing"), "Không gọi công cụ cần gọi");
    assert.equal(whyLabel("zzz"), "zzz");
  });
  it("missing expected tools", () => {
    assert.deepEqual(missingExpected(["a", "b"], [{ tool: "a", ok: true }]), ["b"]);
  });
  it("filters round-trip into the query", () => {
    const f = parseCallFilters((k) => (({ days: "30", flow: "care", low: "1" }) as Record<string, string>)[k] ?? "");
    assert.deepEqual(callsQuery(f, 99), { days: 30, flow: "care", kind: undefined, max_score: 49, why: undefined, limit: 50, before: 99 });
    assert.equal(parseCallFilters(() => "").days, 7);
  });
});
