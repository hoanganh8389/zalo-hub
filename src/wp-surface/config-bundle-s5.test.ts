import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, createTenantAccount, expectJson, hdr, type WpTestContext } from "./wp-test-harness.js";

/**
 * PHASE-0.81 S81-S5 - Guru mặc định đổi (guru:2 → guru:0, R-GS-4): bundle mới chỉ mang `guru:0`. Ghim agent theo thread trỏ
 * `t<key>:guru:2` phải được gỡ, không thì lượt của thread đó trả lời bằng persona cũ. Ghim tới agent còn trong bundle giữ nguyên.
 */
let ctx: WpTestContext;
let acc = "";

before(async () => {
  ctx = await bootWpTest();
  acc = await createTenantAccount(ctx.app, 151, "S5", "100151");
});
after(async () => {
  await ctx.close();
});

const put = async (version: number, refs: string[], accRef: string) =>
  expectJson<{ warnings: string[] }>(
    await ctx.app.request("/wp/config", {
      method: "PUT",
      headers: hdr(151),
      body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version, key_id: 151, agents: refs.map((ref) => ({ ref, system_prompt: `persona ${ref}` })), accounts: [{ account_id: acc, agent_ref: accRef }] }),
    }),
    200,
  );

describe("S81-S5 ghim agent theo thread khi Guru mặc định đổi", () => {
  it("guru:2 → guru:0: ghim t151:guru:2 bị gỡ, account trỏ guru:0; ghim còn hợp lệ giữ; bundle không agent không đụng ghim", async () => {
    const threads = await import("../conversation/thread-store.js");
    await put(1, ["guru:2", "guru:5"], "guru:2");
    for (const t of ["th-a", "th-b"]) await threads.recordThreadActivity({ accountId: acc, threadId: t, threadType: 0, displayName: "x", lastSenderName: "x" });
    await threads.setThreadAgentId(acc, "th-a", "t151:guru:2");
    await threads.setThreadAgentId(acc, "th-b", "t151:guru:5");

    const r = await put(2, ["guru:0", "guru:5"], "guru:0");
    assert.ok(r.warnings.some((w) => /gỡ 1 ghim agent/.test(w)), r.warnings.join("|"));
    assert.equal(await threads.getThreadAgentId(acc, "th-a"), null, "rơi về agent của account");
    assert.equal(await threads.getThreadAgentId(acc, "th-b"), "t151:guru:5", "ghim còn hợp lệ giữ nguyên");
    const { getAccount } = await import("../config/account-store.js");
    assert.equal((await getAccount(acc))!.agentId, "t151:guru:0");

    const khongAgent = await expectJson<{ warnings: string[] }>(
      await ctx.app.request("/wp/config", { method: "PUT", headers: hdr(151), body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: 3, key_id: 151, agents: [], accounts: [{ account_id: acc }] }) }),
      200,
    );
    assert.ok(!khongAgent.warnings.some((w) => /ghim/.test(w)));
    assert.equal(await threads.getThreadAgentId(acc, "th-b"), "t151:guru:5");
  });
});
