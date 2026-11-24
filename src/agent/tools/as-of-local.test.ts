// [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 đánh giá chat thật — as_of kèm giờ địa phương (lỗi: UTC bị gắn nhãn giờ Việt Nam)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

describe("as-of-local", () => {
  it("14:40 UTC = 21:40 giờ Việt Nam: giữ chuỗi gốc, thêm bản quy đổi (đúng ca chat 2026-10-11)", async () => {
    const dir = setupTestEnv();
    try {
      const m = await import("./as-of-local.js");
      assert.equal(m.asOfLocalSuffix("2026-10-11T14:40:00Z"), " (21:40 11/10/2026 giờ Việt Nam)");
      assert.equal(m.asOfWithLocal("2026-10-11T14:40:00Z"), "2026-10-11T14:40:00Z (21:40 11/10/2026 giờ Việt Nam)");
      assert.equal(m.asOfLocalSuffix("2026-10-11T14:40:00+07:00"), " (14:40 11/10/2026 giờ Việt Nam)", "mốc đã có múi +07 giữ nguyên giờ");
      assert.equal(m.asOfLocalSuffix("2026-10-11T20:00:00Z"), " (03:00 12/10/2026 giờ Việt Nam)", "qua nửa đêm sang ngày sau");
      assert.equal(m.asOfLocalSuffix("2026-10-11T14:40:00Z", "UTC"), " (14:40 11/10/2026 UTC)");
    } finally {
      cleanupTestEnv(dir);
    }
  });
  it("không phải mốc ISO ⇒ không thêm gì, không ném", async () => {
    const dir = setupTestEnv();
    try {
      const m = await import("./as-of-local.js");
      for (const bad of ["", "không rõ", "hôm qua", "2026-13-45T99:00:00Z", null, undefined]) assert.equal(m.asOfLocalSuffix(bad as never), "", String(bad));
      assert.equal(m.asOfWithLocal(""), "không rõ");
      assert.equal(m.asOfWithLocal("không rõ"), "không rõ");
    } finally {
      cleanupTestEnv(dir);
    }
  });
});
