// [2026-10-11 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-O9/B30 — chủ chốt: giữ tool cũ, đổi tên "MPR deep research"; phân vai với request_harness
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

describe("MPR deep research ↔ request_harness: phân vai", () => {
  it("khoá tool cũ giữ nguyên, tên hiển thị mới; cả hai cùng mode deep_analysis, chỉ chủ", async () => {
    const dir = setupTestEnv();
    try {
      const { OWNER_TOOL_DEFINITIONS } = await import("./tool-catalog-owner.js");
      const mpr = OWNER_TOOL_DEFINITIONS.find((t) => t.key === "request_deep_analysis")!;
      const hr = OWNER_TOOL_DEFINITIONS.find((t) => t.key === "request_harness")!;
      assert.ok(mpr && hr, "cả hai tool còn trong catalog");
      assert.equal(mpr.label, "MPR deep research");
      assert.equal(hr.label, "Nghiên cứu sâu (harness)");
      assert.deepEqual([mpr.mode, hr.mode], ["deep_analysis", "deep_analysis"]);
      assert.deepEqual([mpr.ownerOnly, hr.ownerOnly], [true, true]);
      assert.ok(!/Phân tích sâu/i.test(mpr.label), "không còn trùng cụm 'phân tích sâu' với câu người dùng");
    } finally {
      cleanupTestEnv(dir);
    }
  });

  it("luật persona: MPR cho tri thức theo lĩnh vực và đẩy số liệu kinh doanh sang harness; harness nhận số liệu kinh doanh + nghiên cứu web", async () => {
    const dir = setupTestEnv();
    try {
      const { toolPersonaSections } = await import("../persona-tool-rules.js");
      const mpr = { text: toolPersonaSections(["request_deep_analysis"]).join(" ") };
      const hr = { text: toolPersonaSections(["request_harness"]).join(" ") };
      assert.ok(mpr.text && hr.text, "mỗi tool có luật riêng");
      assert.ok(!hr.text.includes("MPR deep research"), "tool harness không kéo luật của MPR vào");
      assert.match(mpr.text, /MPR deep research/);
      assert.match(mpr.text, /KHÔNG dùng cho phân tích số liệu kinh doanh/);
      assert.match(mpr.text, /request_harness/, "chỉ sang harness");
      assert.match(hr.text, /SỐ LIỆU KINH DOANH/);
      assert.match(hr.text, /request_deep_analysis/, "chỉ lại sang MPR cho lá số/y khoa/pháp luật/thuế");
      assert.match(mpr.text, /HỎI chủ/);
      assert.match(hr.text, /HỎI chủ/);
    } finally {
      cleanupTestEnv(dir);
    }
  });

  it("mô tả cho model của tool cũ nói rõ KHÔNG dùng cho số liệu kinh doanh", async () => {
    const dir = setupTestEnv();
    try {
      const { createRequestDeepAnalysisTool } = await import("./owner-tools/request-deep-analysis-tool.js");
      const t = createRequestDeepAnalysisTool({ axis: undefined } as never);
      assert.match(String(t.description), /MPR DEEP RESEARCH/);
      assert.match(String(t.description), /KHÔNG dùng để phân tích SỐ LIỆU KINH DOANH/);
    } finally {
      cleanupTestEnv(dir);
    }
  });

  it("[2026-10-12 S101-B30 v2] HARNESS_ENABLED=false (mặc định, env của tiến trình test này) ⇒ request_harness vắng khỏi schema, MPR không bị ảnh hưởng", async () => {
    const dir = setupTestEnv();
    try {
      const { OWNER_TOOL_DEFINITIONS } = await import("./tool-catalog-owner.js");
      const hr = OWNER_TOOL_DEFINITIONS.find((t) => t.key === "request_harness")!;
      const mpr = OWNER_TOOL_DEFINITIONS.find((t) => t.key === "request_deep_analysis")!;
      assert.equal(hr.available?.(), false, "mặc định tắt, tool phải vắng khỏi schema");
      // [2026-10-22 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-19 (owner: "để qua cell hết") — MPR is now hidden by its OWN gate (DEEP_ANALYSIS_MPR, default off), not by the harness gate
      assert.equal(mpr.available?.(), false, "DEEP_ANALYSIS_MPR mặc định tắt: cell tự phân tích sâu, tool MPR vắng khỏi schema");
      const { toolPersonaSections } = await import("../persona-tool-rules.js");
      const onlyMpr = toolPersonaSections(["request_deep_analysis"]).join(" ");
      assert.ok(!onlyMpr.includes("Nghiên cứu sâu (harness)"), "ẩn tool thì availableToolKeys không có harness ⇒ đoạn luật persona của harness cũng không bị kéo vào");
    } finally {
      cleanupTestEnv(dir);
    }
  });
});
