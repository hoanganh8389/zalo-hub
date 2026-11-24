// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P11 — test: nhịp tim job sâu (≤ 2 tin) + "Log các bước:" cùng khuôn T5.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HARNESS_HEARTBEAT_AT_S, harnessHeartbeatDue, harnessHeartbeatText, harnessStepLog, harnessVisibleSteps } from "./harness-deliver.js";
import type { HarnessEvent, HarnessJob } from "./harness-job-store.js";
import { toolLevelErrorCode } from "./harness-tool-slice.js";

const ev = (seq: number, kind: HarnessEvent["kind"], tool: string, status: HarnessEvent["status"], durationMs = 2_000): HarnessEvent => ({
  id: seq, jobId: "j", seq, kind, tool, owner: "", argsHash: "", durationMs, status, errorCode: "", tokensIn: 0, tokensOut: 0, costUsd: 0, at: "",
});

describe("harness heartbeat (S99-P11)", () => {
  it("two marks only: 90 s and 300 s", () => {
    assert.deepEqual([...HARNESS_HEARTBEAT_AT_S], [90, 300]);
    assert.equal(harnessHeartbeatDue(30), 0);
    assert.equal(harnessHeartbeatDue(90), 1);
    assert.equal(harnessHeartbeatDue(299), 1);
    assert.equal(harnessHeartbeatDue(301), 2);
    assert.equal(harnessHeartbeatDue(9_999), 2, "never a third");
  });

  it("text says what, how long, how many steps", () => {
    const job = { kind: "analysis@1" } as HarnessJob;
    assert.equal(harnessHeartbeatText(job, 185, 4), "Mình vẫn đang làm «Phân tích» — đã chạy khoảng 3 phút, xong 4 bước. Có kết quả mình gửi ngay vào đây.");
  });

  it("a tool-level error is not 'xong' (real job 23:20: six steps, all marked xong, job failed)", () => {
    assert.equal(toolLevelErrorCode({ isError: false, structuredContent: { success: true } }), "");
    assert.equal(toolLevelErrorCode({ isError: true }), "tool_error");
    assert.equal(toolLevelErrorCode({ structuredContent: { success: false, error: { code: "MCP_SCOPE_DENIED" } } }), "MCP_SCOPE_DENIED");
    assert.equal(toolLevelErrorCode({ isError: true, structuredContent: { error: { code: "bad code with spaces" } } }), "tool_error", "codes are sanitised");
    assert.equal(toolLevelErrorCode(undefined), "");
  });

  it("only tool / web steps are shown; the log uses the T5 words", () => {
    const events = [
      ev(1, "llm_step", "llm", "ok"),
      ev(2, "mcp_call", "knowledge.search", "ok", 1_500),
      ev(3, "web_search", "web_search", "ok", 3_000),
      ev(4, "mcp_call", "sales.summary", "denied", 0),
      ev(5, "web_fetch", "web_fetch", "error", 4_000),
      ev(6, "cap_hit", "llm", "denied"),
    ];
    assert.equal(harnessVisibleSteps(events).length, 4);
    assert.equal(
      harnessStepLog(events),
      "\nLog các bước:\n1. Tra sổ — xong (2 giây)\n2. Tìm trên web — xong (3 giây)\n3. Tra số liệu bán hàng — thiếu quyền\n4. Đọc trang web — lỗi (4 giây)",
    );
    assert.equal(harnessStepLog([ev(1, "llm_step", "llm", "ok")]), "", "nothing visible ⇒ no log");
  });
});
