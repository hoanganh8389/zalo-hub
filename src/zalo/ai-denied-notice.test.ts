// [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX — the owner's 1-1 turn stopped by `ai_denied:*` gets one fixed notice (throttled); customers / groups stay silent.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir = "";
let mod: typeof import("./ai-denied-notice.js");
let sent: string[] = [];
const api = {
  sendMessage: async (m: { msg?: string } | string) => {
    sent.push(typeof m === "string" ? m : String(m.msg ?? ""));
    return { message: { msgId: sent.length }, attachment: [] };
  },
} as never;
const OWNER = "8872247607042412101";
const target = (over: Record<string, unknown> = {}) =>
  ({ api, accountId: "100001", ownerUserId: OWNER, senderId: OWNER, threadId: OWNER, threadType: 0, isGroup: false, ...over }) as never;

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./ai-denied-notice.js");
});
beforeEach(() => {
  sent = [];
  mod.resetAiDeniedNotice();
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("aiDeniedNotice (pure)", () => {
  it("budget: says what happened, what to do, and the code", () => {
    const t = mod.aiDeniedNotice("ai_denied:budget_exhausted");
    assert.match(t, /hết hạn mức AI/);
    assert.match(t, /nạp thêm hoặc nâng gói/);
    assert.match(t, /\(mã: budget_exhausted\)$/);
  });
  it("missing snapshot and an unknown reason each have their own sentence", () => {
    assert.match(mod.aiDeniedNotice("ai_denied:snapshot_missing"), /chưa nhận được thông tin gói/);
    assert.match(mod.aiDeniedNotice("ai_denied:plan_off"), /không cho dùng AI.*\(mã: plan_off\)/);
  });
});

describe("maybeNotifyAiDenied", () => {
  it("owner 1-1 ⇒ one notice; a second message within 30 min ⇒ none", async () => {
    const t0 = 1_800_000_000_000;
    assert.equal(await mod.maybeNotifyAiDenied(target(), "ai_denied:budget_exhausted", t0), true);
    assert.equal(await mod.maybeNotifyAiDenied(target(), "ai_denied:budget_exhausted", t0 + 60_000), false);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /hết hạn mức AI/);
    assert.equal(await mod.maybeNotifyAiDenied(target(), "ai_denied:budget_exhausted", t0 + mod.AI_DENIED_NOTICE_EVERY_MS + 1), true);
  });
  it("a customer, a group, or a non-ai_denied reason ⇒ silent", async () => {
    assert.equal(await mod.maybeNotifyAiDenied(target({ senderId: "999" }), "ai_denied:budget_exhausted"), false);
    assert.equal(await mod.maybeNotifyAiDenied(target({ isGroup: true }), "ai_denied:budget_exhausted"), false);
    assert.equal(await mod.maybeNotifyAiDenied(target(), "mode_manual"), false);
    assert.equal(sent.length, 0);
  });
});
