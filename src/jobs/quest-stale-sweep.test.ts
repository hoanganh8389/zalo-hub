import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";
import type { SweepRow } from "./quest-stale-sweep.js";

let shouldSweep: typeof import("./quest-stale-sweep.js").shouldSweep;
before(async () => {
  setupTestEnv();
  ({ shouldSweep } = await import("./quest-stale-sweep.js"));
});

// PHASE-0.130 W6-2 sweep — the selection rule only (pure); closing goes through closeStaleQuestJob, covered by quest-inbox-live.test.ts
const NOW = Date.parse("2026-10-24T15:00:00Z");
const ago = (h: number): string => new Date(NOW - h * 3_600_000).toISOString();
const row = (status: string, h: number, lease: string | null = null): SweepRow => ({ tenant_id: 1, job_id: "j", status, updated_at: ago(h), lease_until: lease });
const none = { openGate: false, paused: false };

describe("quest stale sweep — selection", () => {
  it("not live and idle ≥ H ⇒ swept", () => {
    assert.equal(shouldSweep(row("waiting_approval", 30), none, NOW, 24), true);
    assert.equal(shouldSweep(row("retryable_failed", 25), none, NOW, 24), true);
  });
  it("blocked_permission older than H is included (the 7-day job of 2026-10-17)", () => {
    assert.equal(shouldSweep(row("blocked_permission", 24 * 7), none, NOW, 24), true);
  });
  it("not live but younger than H ⇒ kept", () => {
    assert.equal(shouldSweep(row("blocked_permission", 3), none, NOW, 24), false);
  });
  it("a live job is never touched, however old", () => {
    assert.equal(shouldSweep(row("running", 48, new Date(NOW + 60_000).toISOString()), none, NOW, 24), false, "lease in the future");
    assert.equal(shouldSweep(row("waiting_approval", 48), { openGate: true, paused: false }, NOW, 24), false, "asks the owner");
    assert.equal(shouldSweep(row("running", 48), { openGate: false, paused: true }, NOW, 24), false, "paused by the owner");
    assert.equal(shouldSweep(row("queued", 0), none, NOW, 24), false, "just touched");
  });
});
