import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, createTenantAccount, expectJson, hdr, type WpTestContext } from "./wp-test-harness.js";

/**
 * PHASE-0.81 - quyết định chủ chương trình cho `daily_message_cap` (01 §11 Q-C5-2, 2026-09-27): cell tôn trọng cài đặt
 * PHÍA CELL (trang Cấu hình đã đặt ⇒ bundle không đè, `ignored`); cell chưa đặt ⇒ nhận giá trị Bot Studio, kẹp 1-100.
 */
let ctx: WpTestContext;
let acc = "";
let version = 1;

before(async () => {
  ctx = await bootWpTest();
  acc = await createTenantAccount(ctx.app, 131, "Cap", "100131");
});
after(async () => {
  await ctx.close();
});

async function push(cap: unknown) {
  const body = { contract: "zalo-hub-bridge/1.1", version: version++, key_id: 131, accounts: [{ account_id: acc }], agents: [], tuning: { daily_message_cap: cap } };
  return expectJson<{ ignored: string[]; warnings: string[] }>(await ctx.app.request("/wp/config", { method: "PUT", headers: hdr(131), body: JSON.stringify(body) }), 200);
}

describe("daily_message_cap: cell thắng, không có thì 1-100", () => {
  it("cell chưa đặt ⇒ nhận Bot Studio; 500 ⇒ kẹp 100 + cảnh báo; 0 ⇒ kẹp 1", async () => {
    const { getTuningForAccount } = await import("../config/runtime-tuning-settings.js");
    let r = await push(40);
    assert.deepEqual(r.warnings, []);
    assert.equal(getTuningForAccount(acc, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 40);
    r = await push(500);
    assert.ok(r.warnings.some((w) => /daily_message_cap: 500 .* dùng 100/.test(w)), r.warnings.join("|"));
    assert.equal(getTuningForAccount(acc, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 100);
    await push(0);
    assert.equal(getTuningForAccount(acc, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 1);
  });

  it("trang Cấu hình của cell đã đặt ⇒ bundle không đè (ignored cell_setting_wins)", async () => {
    const { writeSetting, deleteSetting } = await import("../config/settings-cache.js");
    const { setAccountTuning, getTuningForAccount } = await import("../config/runtime-tuning-settings.js");
    await setAccountTuning(acc, 131, "SCHEDULER_MAX_PROACTIVE_PER_DAY", null);
    await writeSetting("tuning_SCHEDULER_MAX_PROACTIVE_PER_DAY", "7");
    try {
      const r = await push(60);
      assert.ok(r.ignored.includes("tuning.daily_message_cap:cell_setting_wins"), r.ignored.join("|"));
      assert.equal(getTuningForAccount(acc, "SCHEDULER_MAX_PROACTIVE_PER_DAY"), 7);
    } finally {
      await deleteSetting("tuning_SCHEDULER_MAX_PROACTIVE_PER_DAY");
    }
  });
});
