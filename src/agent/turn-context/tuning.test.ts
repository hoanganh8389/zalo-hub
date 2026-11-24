/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 (TC-12, doc 20 §5) — the 8 keys of the tuning group `context`: ranges = env schema = the builder's
// defaults, DIAG_REDACT read-only, the cross rule preserve ≤ maxRecent, and turnContextSettingsFor answers the defaults when nothing is overridden.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { TURN_CONTEXT_DEFAULTS } from "./types.js";

let dataDir = "";
let defs: typeof import("../../config/tuning-definitions.js");
let rt: typeof import("../../config/runtime-tuning-settings.js");
let st: typeof import("./settings.js");

before(async () => {
  dataDir = setupTestEnv();
  defs = await import("../../config/tuning-definitions.js");
  rt = await import("../../config/runtime-tuning-settings.js");
  st = await import("./settings.js");
});
after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tuning group `context` — Turn Context keys (S132-B8)", () => {
  it("8 keys in the group, the doc 20 §5 ranges, DIAG_REDACT read-only", () => {
    const want: Record<string, [number, number] | "bool"> = {
      TURN_CONTEXT_ENABLED: "bool",
      TURN_CONTEXT_MAX_RECENT: [1, 50],
      TURN_CONTEXT_PRESERVE_LATEST: [1, 20],
      TURN_CONTEXT_TOKEN_BUDGET: [500, 16000],
      TURN_CONTEXT_JOB_LIMIT: [1, 50],
      TURN_CONTEXT_INCLUDE_JOBS: "bool",
      TURN_CONTEXT_DIAG_RETENTION_H: [0, 168],
      TURN_CONTEXT_DIAG_REDACT: "bool",
    };
    for (const [k, w] of Object.entries(want)) {
      const d = defs.TUNING_DEFS[k];
      assert.ok(d, k);
      assert.equal(d!.group, "context", k);
      if (w === "bool") assert.equal(d!.kind, "boolean", k);
      else assert.deepEqual(d!.kind === "number" ? [d!.min, d!.max] : null, w, k);
    }
    assert.equal(defs.TUNING_DEFS.TURN_CONTEXT_DIAG_REDACT!.readOnly, true);
  });

  it("the env defaults are the builder's defaults; turnContextSettingsFor answers them when nothing is overridden", () => {
    assert.deepEqual(st.turnContextSettingsFor("acc-none"), TURN_CONTEXT_DEFAULTS);
    assert.equal(rt.getTuning("TURN_CONTEXT_DIAG_REDACT"), true);
  });

  it("cross rule: preserve > maxRecent is refused when either changes", () => {
    assert.equal(rt.validateTuning({ TURN_CONTEXT_PRESERVE_LATEST: 10, TURN_CONTEXT_MAX_RECENT: 5 }).length, 1);
    assert.deepEqual(rt.validateTuning({ TURN_CONTEXT_PRESERVE_LATEST: 5, TURN_CONTEXT_MAX_RECENT: 5 }), []);
  });
});
