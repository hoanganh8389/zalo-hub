// @axis twin-agent-axis@1 tool request_deep_analysis
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEEP_JOB_ETA_S, deepJobId, deepJobRefOf } from "./request-deep-analysis-tool.js";

/** PHASE-0.89 S89-Q5 (doc 44): the agent loop turns a queued deep analysis into `twin_event deep_job_queued {job_ref, eta_s}` */
describe("deepJobRefOf", () => {
  it("lấy đúng mã job từ câu 'đã gửi' của tool; câu từ chối / lạ ⇒ null", () => {
    const id = deepJobId(7, "100001", "t-1", 0);
    assert.equal(deepJobRefOf(`Đã gửi yêu cầu phân tích sâu (mã ${id}). Kết quả sẽ được gửi vào cuộc trò chuyện này khi xong`), id);
    assert.equal(deepJobRefOf("not_owner_turn: chỉ chủ tài khoản mới yêu cầu phân tích sâu được."), null);
    assert.equal(deepJobRefOf({ loi: "x" }), null);
    assert.equal(deepJobRefOf("(mã da_123)"), null, "mã sai dạng");
    assert.ok(DEEP_JOB_ETA_S > 0);
  });
});
