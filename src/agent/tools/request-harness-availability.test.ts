// [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-B30 v2 — HARNESS_ENABLED=true ⇒ tool trở lại, không cần sửa code gì khác
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

describe("request_harness: HARNESS_ENABLED=true ở tiến trình test này", () => {
  it("bật cờ ⇒ tool hiện lại trong catalog", async () => {
    const dir = setupTestEnv({ HARNESS_ENABLED: "true" });
    try {
      const { OWNER_TOOL_DEFINITIONS } = await import("./tool-catalog-owner.js");
      const hr = OWNER_TOOL_DEFINITIONS.find((t) => t.key === "request_harness")!;
      assert.equal(hr.available?.(), true, "cờ bật ⇒ cổng mở, tool trở lại schema");
    } finally {
      const { closeDatabase } = await import("../../conversation/database.js");
      await closeDatabase();
      cleanupTestEnv(dir);
    }
  });
});
