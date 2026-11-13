/**
 * Bizcity Central Brain - test bộ kiểm kết quả harness: trường phụ sai không làm hỏng kết quả (PHASE-0.101 S101-B14).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHarnessResult } from "./harness-result.js";

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — trường phụ sai không làm hỏng cả kết quả.
describe("envelope chịu trường phụ sai (S101-B14)", () => {
  it("candidate_skill rỗng / usage số lẻ ⇒ vẫn done, candidate_skill = null", () => {
    const r = parseHarnessResult(JSON.stringify({ status: "done", kind: "analysis@1", result: { summary: "OK", causes: [], recommendations: [] }, candidate_skill: {}, usage: { steps: 1.5 } }), "analysis@1");
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.envelope.candidate_skill, null);
  });
});
