import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { recordSelfEcho, resetSelfEchoRegistry, waitForCliMsgId } from "./self-echo-registry.js";

/**
 * Module thuần (không DB, không env) nên KHÔNG cần setupTestEnv - test thẳng.
 */

afterEach(() => {
  resetSelfEchoRegistry();
});

describe("self-echo-registry", () => {
  it("echo tới SAU khi đã gọi waitForCliMsgId -> resolve đúng cliMsgId", async () => {
    const promise = waitForCliMsgId("acc-1", "m1", 1000);
    recordSelfEcho("acc-1", "m1", "cli-1");
    assert.equal(await promise, "cli-1");
  });

  it("echo tới TRƯỚC khi gọi waitForCliMsgId (race) -> vẫn resolve đúng, không mất", async () => {
    recordSelfEcho("acc-1", "m2", "cli-2");
    const ra = await waitForCliMsgId("acc-1", "m2", 1000);
    assert.equal(ra, "cli-2");
  });

  it("không có echo nào tới -> hết giờ trả undefined, không treo mãi", async () => {
    const ra = await waitForCliMsgId("acc-1", "m3", 50);
    assert.equal(ra, undefined);
  });

  it("khác accountId thì KHÔNG khớp nhầm dù cùng msgId", async () => {
    recordSelfEcho("acc-A", "m4", "cli-A");
    const ra = await waitForCliMsgId("acc-B", "m4", 50);
    assert.equal(ra, undefined);
  });

  it("nhiều người cùng chờ 1 msgId -> tất cả đều nhận được cliMsgId khi echo tới", async () => {
    const p1 = waitForCliMsgId("acc-1", "m5", 1000);
    const p2 = waitForCliMsgId("acc-1", "m5", 1000);
    recordSelfEcho("acc-1", "m5", "cli-5");
    assert.deepEqual(await Promise.all([p1, p2]), ["cli-5", "cli-5"]);
  });

  it("echo tới 2 lần cho 2 msgId khác nhau -> mỗi người chờ nhận đúng cái của mình", async () => {
    const pA = waitForCliMsgId("acc-1", "mA", 1000);
    const pB = waitForCliMsgId("acc-1", "mB", 1000);
    recordSelfEcho("acc-1", "mB", "cli-B");
    recordSelfEcho("acc-1", "mA", "cli-A");
    assert.equal(await pA, "cli-A");
    assert.equal(await pB, "cli-B");
  });
});
