import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/** Các cổng chặn bot của PHASE-0.80 - mỗi lý do một ca, theo đúng thứ tự ưu tiên. */
let dataDir: string;
let gate: typeof import("./bot-gate.js");
let backoff: typeof import("../tenant/on-behalf-backoff.js");
let threads: typeof import("../conversation/thread-store.js");

before(async () => {
  dataDir = setupTestEnv({ BOT_TIMEZONE: "Asia/Ho_Chi_Minh" });
  gate = await import("./bot-gate.js");
  backoff = await import("../tenant/on-behalf-backoff.js");
  threads = await import("../conversation/thread-store.js");
  await threads.recordThreadActivity({ accountId: "acc", threadId: "t-pause", threadType: 0, displayName: "x", lastSenderName: "x" });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const acc = (over: Partial<Parameters<typeof gate.lyDoChanBot>[0]> = {}) => ({ id: "acc", mode: "auto" as const, aiEnabled: true, officeHours: null, ...over });
/** Thứ Hai 10:00 giờ VN */
const monday = new Date("2026-09-28T10:00:00+07:00");

describe("lyDoChanBot", () => {
  it("mặc định ⇒ null (được trả lời)", async () => {
    assert.equal(await gate.lyDoChanBot(acc(), "t-moi", monday), null);
  });

  it("mode_manual", async () => {
    assert.equal(await gate.lyDoChanBot(acc({ mode: "manual", aiEnabled: false }), "t", monday), "mode_manual");
    // PHASE-0.81 D-S81-3 (A5.2): hybrid = manual trên cell - không bao giờ tự trả lời
    assert.equal(await gate.lyDoChanBot(acc({ mode: "hybrid" }), "t", monday), "mode_manual");
  });

  it("A2.4 cổng snapshot C-1: thiếu / allowed:false / exhausted / hết hạn ⇒ ai_denied:<reason>; có quyền ⇒ null; tenant 0 không qua cổng", async () => {
    const store = await import("../brain-core/entitlement/store.js");
    const { tenantSnapshotSchema } = await import("../brain-core/entitlement/schema.js");
    const { s81Body } = await import("../brain-core/s81-fixture.js");
    const base = s81Body<Record<string, unknown>>("tenant-snapshot.put");
    const t = (over: Record<string, unknown>) => tenantSnapshotSchema.parse({ ...base, key_id: 777, expires_at: "2026-09-29T00:00:00Z", ...over });
    const a = acc({ id: "acc-777", tenantId: 777 });
    assert.equal(await gate.lyDoChanBot(a, "t", monday), "ai_denied:snapshot_missing");
    await store.putSnapshot(t({ updated_at: "2026-09-27T01:00:00Z" }));
    assert.equal(await gate.lyDoChanBot(a, "t", monday), null);
    await store.putSnapshot(t({ allowed: false, reason: "plan_expired", updated_at: "2026-09-27T02:00:00Z" }));
    assert.equal(await gate.lyDoChanBot(a, "t", monday), "ai_denied:plan_expired");
    await store.putSnapshot(t({ budget: { state: "exhausted", remaining_usd: 0 }, updated_at: "2026-09-27T03:00:00Z" }));
    assert.equal(await gate.lyDoChanBot(a, "t", monday), "ai_denied:budget_exhausted");
    await store.putSnapshot(t({ updated_at: "2026-09-27T04:00:00Z", expires_at: "2026-09-28T00:00:00Z" }));
    assert.equal(await gate.lyDoChanBot(a, "t", monday), "ai_denied:snapshot_expired");
    // mode/ai_disabled vẫn thắng cổng snapshot (rẻ trước)
    assert.equal(await gate.lyDoChanBot({ ...a, mode: "manual" }, "t", monday), "mode_manual");
    assert.equal(await gate.lyDoChanBot(acc({ tenantId: 0 }), "t-moi", monday), null);
  });

  it("ai_disabled", async () => {
    assert.equal(await gate.lyDoChanBot(acc({ aiEnabled: false }), "t", monday), "ai_disabled");
  });

  it("ai_denied:<reason> khi đang lùi on-behalf, hết giờ thì thôi", async () => {
    backoff.markOnBehalfDenied("acc", "over_limit", monday.getTime());
    assert.equal(await gate.lyDoChanBot(acc(), "t", monday), "ai_denied:over_limit");
    const sau = new Date(monday.getTime() + 60 * 60_000);
    assert.equal(await gate.lyDoChanBot(acc(), "t", sau), null);
    backoff.clearOnBehalfBackoff();
  });

  it("outside_office_hours theo giờ trực + BOT_TIMEZONE", async () => {
    const oh = { enabled: true, days: { mon: [["08:00", "09:00"]] as [string, string][] } };
    assert.equal(await gate.lyDoChanBot(acc({ officeHours: oh }), "t", monday), "outside_office_hours");
    assert.equal(await gate.lyDoChanBot(acc({ officeHours: { ...oh, days: { mon: [["08:00", "12:00"]] } } }), "t", monday), null);
    assert.equal(await gate.lyDoChanBot(acc({ officeHours: { ...oh, enabled: false } }), "t", monday), null);
  });

  it("paused_manual_reply khi thread còn paused_until trong tương lai", async () => {
    await threads.setThreadPausedUntil("acc", "t-pause", new Date(monday.getTime() + 10 * 60_000).toISOString());
    assert.equal(await gate.lyDoChanBot(acc(), "t-pause", monday), "paused_manual_reply");
    assert.equal(await gate.lyDoChanBot(acc(), "t-pause", new Date(monday.getTime() + 11 * 60_000)), null);
    await threads.setThreadPausedUntil("acc", "t-pause", null);
    assert.equal(await gate.lyDoChanBot(acc(), "t-pause", monday), null);
  });

  it("thứ tự ưu tiên: manual > ai_disabled > denied > office hours > pause", async () => {
    backoff.markOnBehalfDenied("acc", "x", monday.getTime());
    await threads.setThreadPausedUntil("acc", "t-pause", new Date(monday.getTime() + 10 * 60_000).toISOString());
    const oh = { enabled: true, days: {} };
    assert.equal(await gate.lyDoChanBot(acc({ mode: "manual", aiEnabled: false, officeHours: oh }), "t-pause", monday), "mode_manual");
    assert.equal(await gate.lyDoChanBot(acc({ aiEnabled: false, officeHours: oh }), "t-pause", monday), "ai_disabled");
    assert.equal(await gate.lyDoChanBot(acc({ officeHours: oh }), "t-pause", monday), "ai_denied:x");
    backoff.clearOnBehalfBackoff();
    assert.equal(await gate.lyDoChanBot(acc({ officeHours: oh }), "t-pause", monday), "outside_office_hours");
    assert.equal(await gate.lyDoChanBot(acc(), "t-pause", monday), "paused_manual_reply");
    await threads.setThreadPausedUntil("acc", "t-pause", null);
  });
});
