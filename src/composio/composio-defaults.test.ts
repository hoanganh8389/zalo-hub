import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMPOSIO_PRODUCT_DEFAULTS } from "./composio-defaults.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.114 — the product defaults the owner chose (2026-10-15, after the first real send): a page answers its Messenger customers BY ITSELF,
 * stays out of a conversation for 15 minutes after a person replied, and nothing waits as a draft unless the owner picks it. The values are pinned
 * here AND read back from the real config with the variables UNSET, so a change in the env schema cannot silently move them.
 */
// [2026-10-15 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B22

describe("PHASE-0.114 product defaults", () => {
  it("D1 the pinned values are the owner's: auto, auto-send on, 15 minutes, comments off", () => {
    assert.deepEqual({ ...COMPOSIO_PRODUCT_DEFAULTS }, { defaultMode: "auto", autoSend: true, humanYieldMin: 15, comments: "off", reportHour: 20 });
  });

  it("D2 with NOTHING set in the environment the cell loads exactly those defaults", async () => {
    const dir = setupTestEnv({ COMPOSIO_API_KEY: "k" });
    for (const k of ["COMPOSIO_AUTO_SEND", "COMPOSIO_DEFAULT_MODE", "COMPOSIO_HUMAN_YIELD_MIN", "COMPOSIO_COMMENTS", "COMPOSIO_POLL", "COMPOSIO_REPORT", "COMPOSIO_REPORT_HOUR"]) delete process.env[k];
    try {
      const { env } = await import("../config/env.js");
      assert.equal(env.COMPOSIO_DEFAULT_MODE, "auto");
      assert.equal(env.COMPOSIO_AUTO_SEND, true);
      assert.equal(env.COMPOSIO_HUMAN_YIELD_MIN, 15);
      assert.equal(env.COMPOSIO_COMMENTS, "off");
      assert.equal(env.COMPOSIO_FB_PUBLISH, true, "page posting (draft → the person types \"duyệt <mã>\") is ON by default since 2026-10-17");
      assert.equal(env.COMPOSIO_POLL, "auto");
      assert.equal(env.COMPOSIO_REPORT, "on"); // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R2
      assert.equal(env.COMPOSIO_REPORT_HOUR, 20);
      const { bizcityDefaultModeFor } = await import("./composio-service.js");
      assert.equal(bizcityDefaultModeFor(env.COMPOSIO_DEFAULT_MODE, env.COMPOSIO_AUTO_SEND), "auto", "a newly selected page starts answering by itself");
    } finally {
      cleanupTestEnv(dir);
    }
  });
});
