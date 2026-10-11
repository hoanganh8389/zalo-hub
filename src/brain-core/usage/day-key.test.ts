import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dayKey } from "./day-key.js";

describe("dayKey (Z3)", () => {
  it("23:30 UTC ngày 29/9 = ngày 30/9 ở Asia/Ho_Chi_Minh (UTC+7)", () => {
    assert.equal(dayKey(new Date("2026-09-29T23:30:00Z"), "Asia/Ho_Chi_Minh"), "2026-09-30");
  });

  it("00:30 UTC ngày 30/9 vẫn là ngày 30/9 ở UTC (không múi giờ)", () => {
    assert.equal(dayKey(new Date("2026-09-30T00:30:00Z"), "UTC"), "2026-09-30");
  });

  it("cùng một mốc UTC ra hai ngày khác nhau tuỳ tz - đúng lý do có tham số tz", () => {
    const at = new Date("2026-09-29T23:30:00Z");
    assert.equal(dayKey(at, "UTC"), "2026-09-29");
    assert.equal(dayKey(at, "Asia/Ho_Chi_Minh"), "2026-09-30");
  });

  it("kết quả ổn định giữa hai lần gọi (cache formatter không làm lệch)", () => {
    const at = new Date("2026-10-01T03:00:00Z");
    assert.equal(dayKey(at, "Asia/Ho_Chi_Minh"), dayKey(at, "Asia/Ho_Chi_Minh"));
  });
});
