import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { incCounter, metricsSnapshot, observeTurnLatency, renderPrometheus, resetMetrics } from "./metrics.js";

// Module thuần - import tĩnh.
describe("metrics", () => {
  beforeEach(() => resetMetrics());

  it("observeTurnLatency: histogram tích luỹ theo tenant (bucket ≤ le, +Inf = count)", () => {
    observeTurnLatency(1, 100);
    observeTurnLatency(1, 3000);
    observeTurnLatency(1, 999_999);
    observeTurnLatency(2, 250);
    const s = metricsSnapshot();
    assert.deepEqual(s.turns["1"], { buckets: [1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2], sum: 100 + 3000 + 999_999, count: 3 });
    assert.deepEqual(s.turns["2"], { buckets: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], sum: 250, count: 1 });
  });

  it("incCounter: khoá theo tên + nhãn, cộng dồn, by tuỳ ý, nháy kép trong nhãn đổi thành nháy đơn", () => {
    incCounter("a_total");
    incCounter("a_total");
    incCounter("a_total", { tenant: 5, result: "ok" });
    incCounter("a_total", { tenant: 5, result: "ok" }, 3);
    incCounter("b_total", { op: 'say "hi"' });
    assert.deepEqual(metricsSnapshot().counters, {
      "a_total{}": 2,
      'a_total{tenant="5",result="ok"}': 4,
      "b_total{op=\"say 'hi'\"}": 1,
    });
  });

  it("renderPrometheus: histogram + counter + gauge (có/không nhãn), kết thúc bằng newline", () => {
    observeTurnLatency(7, 600);
    incCounter("zalohub_outbound_total", { tenant: 7, result: "ok" }, 2);
    incCounter("zalohub_outbound_total", { tenant: 7, result: "error" });
    incCounter("zalohub_zalo_errors_total", { tenant: 7, op: "react" });
    const text = renderPrometheus([
      { name: "zalohub_outbox_pending", help: "Event chờ gửi Hub", value: 3 },
      { name: "zalohub_tenant_turns_active", help: "Lượt", value: 1, labels: { tenant: 7 } },
    ]);
    const lines = text.split("\n");
    assert.equal(lines[0], "# HELP zalohub_turn_latency_ms Latency lượt agent (ms) theo tenant");
    assert.equal(lines[1], "# TYPE zalohub_turn_latency_ms histogram");
    assert.ok(text.includes('zalohub_turn_latency_ms_bucket{tenant="7",le="250"} 0'));
    assert.ok(text.includes('zalohub_turn_latency_ms_bucket{tenant="7",le="500"} 0'));
    assert.ok(text.includes('zalohub_turn_latency_ms_bucket{tenant="7",le="1000"} 1'));
    assert.ok(text.includes('zalohub_turn_latency_ms_bucket{tenant="7",le="300000"} 1'));
    assert.ok(text.includes('zalohub_turn_latency_ms_bucket{tenant="7",le="+Inf"} 1'));
    assert.ok(text.includes('zalohub_turn_latency_ms_sum{tenant="7"} 600'));
    assert.ok(text.includes('zalohub_turn_latency_ms_count{tenant="7"} 1'));
    assert.equal(text.match(/zalohub_turn_latency_ms_bucket/g)!.length, 12);
    // counter: một dòng TYPE cho mỗi tên, các nhãn liền sau
    const iType = lines.indexOf("# TYPE zalohub_outbound_total counter");
    assert.ok(iType > 0);
    assert.equal(lines[iType + 1], 'zalohub_outbound_total{tenant="7",result="ok"} 2');
    assert.equal(lines[iType + 2], 'zalohub_outbound_total{tenant="7",result="error"} 1');
    assert.equal(text.match(/# TYPE zalohub_outbound_total counter/g)!.length, 1);
    assert.ok(text.includes("# TYPE zalohub_zalo_errors_total counter"));
    // gauge
    assert.ok(text.includes("# HELP zalohub_outbox_pending Event chờ gửi Hub\n# TYPE zalohub_outbox_pending gauge\nzalohub_outbox_pending 3"));
    assert.ok(text.includes('zalohub_tenant_turns_active{tenant="7"} 1'));
    assert.ok(text.endsWith("\n"));
  });

  it("rỗng vẫn hợp lệ: chỉ header histogram + newline; reset xoá sạch", () => {
    assert.equal(renderPrometheus([]), "# HELP zalohub_turn_latency_ms Latency lượt agent (ms) theo tenant\n# TYPE zalohub_turn_latency_ms histogram\n");
    incCounter("x");
    observeTurnLatency(1, 1);
    resetMetrics();
    assert.deepEqual(metricsSnapshot(), { counters: {}, turns: {} });
  });
});
