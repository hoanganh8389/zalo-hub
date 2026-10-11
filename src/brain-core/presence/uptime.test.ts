import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clipWindowStart, computeUptime, type Interval } from "./uptime.js";

const T0 = new Date("2026-09-30T00:00:00Z");
const oneHourLater = new Date(T0.getTime() + 60 * 60_000);

describe("computeUptime (Z5)", () => {
  it("1 giờ, down 10 phút ⇒ 83,33 %, 1 lần rớt, lâu nhất 600 s", () => {
    const downStart = new Date(T0.getTime() + 20 * 60_000);
    const downEnd = new Date(downStart.getTime() + 10 * 60_000);
    const intervals: Interval[] = [
      { state: "up", since: T0.toISOString(), until: downStart.toISOString() },
      { state: "down", since: downStart.toISOString(), until: downEnd.toISOString() },
      { state: "up", since: downEnd.toISOString(), until: null },
    ];
    const r = computeUptime(intervals, T0, oneHourLater);
    assert.equal(r.uptime_pct, 83.33);
    assert.equal(r.disconnects, 1);
    assert.equal(r.longest_down_s, 600);
    assert.equal(r.gaps, false);
  });

  it("khoảng unknown không vào tử số, có vào mẫu số, gaps=true", () => {
    const gapStart = new Date(T0.getTime() + 30 * 60_000);
    const intervals: Interval[] = [
      { state: "up", since: T0.toISOString(), until: gapStart.toISOString() },
      { state: "unknown", since: gapStart.toISOString(), until: oneHourLater.toISOString() },
    ];
    const r = computeUptime(intervals, T0, oneHourLater);
    assert.equal(r.uptime_pct, 50);
    assert.equal(r.disconnects, 0, "unknown không tính là rớt kết nối");
    assert.equal(r.gaps, true);
  });

  it("hoàn toàn không có dòng nào phủ (chưa có dữ liệu) ⇒ 0%, gaps=true, không phải 0 lần rớt bị hiểu nhầm là up", () => {
    const r = computeUptime([], T0, oneHourLater);
    assert.equal(r.uptime_pct, 0);
    assert.equal(r.disconnects, 0);
    assert.equal(r.gaps, true);
  });

  it("lỗ giữa 2 khoảng có ghi (không liền mạch) cũng bật gaps dù cả 2 đều là up", () => {
    const mid1 = new Date(T0.getTime() + 10 * 60_000);
    const mid2 = new Date(T0.getTime() + 40 * 60_000);
    const intervals: Interval[] = [
      { state: "up", since: T0.toISOString(), until: mid1.toISOString() },
      { state: "up", since: mid2.toISOString(), until: oneHourLater.toISOString() },
    ];
    const r = computeUptime(intervals, T0, oneHourLater);
    assert.equal(r.gaps, true, "khoảng 10-40 phút không có dòng nào phủ");
  });

  it("cửa sổ rỗng (to <= from) ⇒ 0% an toàn, không chia cho 0", () => {
    const r = computeUptime([], T0, T0);
    assert.equal(r.uptime_pct, 0);
  });
});

describe("clipWindowStart (Z5)", () => {
  it("cửa sổ bắt đầu trước khi số được tạo ⇒ tính từ lúc tạo", () => {
    const createdAt = new Date(T0.getTime() + 30 * 60_000);
    const requestedFrom = T0;
    assert.equal(clipWindowStart(requestedFrom, createdAt).getTime(), createdAt.getTime());
  });

  it("cửa sổ bắt đầu SAU khi số được tạo ⇒ giữ nguyên, không lùi lại", () => {
    const createdAt = T0;
    const requestedFrom = new Date(T0.getTime() + 30 * 60_000);
    assert.equal(clipWindowStart(requestedFrom, createdAt).getTime(), requestedFrom.getTime());
  });
});
