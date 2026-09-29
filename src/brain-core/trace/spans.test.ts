import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SPAN_NAMES, markReceived, receivedAtOf, startSpans } from "./spans.js";

describe("spans (A4.1)", () => {
  it("đủ 6 mốc, tăng dần, tính từ t_recv; mark lần đầu thắng; không lùi", () => {
    let now = 1_000;
    const s = startSpans(1_000, () => now);
    now = 2_200; s.mark("t_batch_close");
    now = 2_340; s.mark("t_ctx_ready");
    now = 3_100; s.mark("t_first_token");
    now = 3_500; s.mark("t_first_token"); // lần hai bị bỏ
    now = 3_600; s.mark("t_first_send");
    now = 4_900; s.mark("t_done");
    const j = s.toJSON();
    assert.deepEqual(Object.keys(j), [...SPAN_NAMES]);
    assert.deepEqual(j, { t_recv: 0, t_batch_close: 1200, t_ctx_ready: 1340, t_first_token: 2100, t_first_send: 2600, t_done: 3900 });
    const v = Object.values(j);
    assert.deepEqual(v, [...v].sort((a, b) => a - b));
    const s2 = startSpans(5_000, () => 5_100);
    s2.mark("t_done");
    s2.mark("t_ctx_ready", 4_000); // trước t_recv ⇒ kẹp 0
    assert.equal(s2.toJSON().t_ctx_ready, 0);
    assert.equal("t_first_token" in s2.toJSON(), false, "mốc không có ⇒ không có khoá");
  });
  it("markReceived gắn theo object tin, lần đầu thắng", () => {
    const msg = {};
    markReceived(msg, 10);
    markReceived(msg, 20);
    assert.equal(receivedAtOf(msg), 10);
    assert.equal(receivedAtOf({}), undefined);
  });
});
