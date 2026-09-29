import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/** 10 §6 · lùi theo account khi Branch 21 trả 403 on_behalf_denied. */
let dataDir: string;
let m: typeof import("./on-behalf-backoff.js");

before(async () => {
  dataDir = setupTestEnv({ ON_BEHALF_DENIED_BACKOFF_MINUTES: "5" });
  m = await import("./on-behalf-backoff.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("markOnBehalfDenied / onBehalfBackoffReason", () => {
  it("đánh dấu ⇒ lý do trong ON_BEHALF_DENIED_BACKOFF_MINUTES, hết giờ tự xoá", () => {
    m.clearOnBehalfBackoff();
    const t0 = 5_000_000;
    assert.equal(m.onBehalfBackoffReason("acc", t0), null);
    m.markOnBehalfDenied("acc", "over_limit", t0);
    assert.equal(m.onBehalfBackoffReason("acc", t0), "over_limit");
    assert.equal(m.onBehalfBackoffReason("acc", t0 + 5 * 60_000 - 1), "over_limit");
    assert.equal(m.onBehalfBackoffReason("acc", t0 + 5 * 60_000), null);
    assert.equal(m.onBehalfBackoffReason("acc", t0), null, "đã xoá khi hết giờ - không hồi sinh");
  });

  it("theo từng account; clear một hoặc tất cả; đánh dấu lại ghi đè lý do", () => {
    m.clearOnBehalfBackoff();
    m.markOnBehalfDenied("a", "expired", 0);
    m.markOnBehalfDenied("b", "over_limit", 0);
    assert.equal(m.onBehalfBackoffReason("a", 1), "expired");
    assert.equal(m.onBehalfBackoffReason("b", 1), "over_limit");
    assert.equal(m.onBehalfBackoffReason("c", 1), null);
    m.markOnBehalfDenied("a", "suspended", 0);
    assert.equal(m.onBehalfBackoffReason("a", 1), "suspended");
    m.clearOnBehalfBackoff("a");
    assert.equal(m.onBehalfBackoffReason("a", 1), null);
    assert.equal(m.onBehalfBackoffReason("b", 1), "over_limit");
    m.clearOnBehalfBackoff();
    assert.equal(m.onBehalfBackoffReason("b", 1), null);
  });
});

describe("detectOnBehalfDenied", () => {
  it("OnBehalfDeniedError ⇒ reason của nó", () => {
    const e = new m.OnBehalfDeniedError("over_limit");
    assert.equal(e.name, "OnBehalfDeniedError");
    assert.equal(e.message, "on_behalf_denied:over_limit");
    assert.equal(m.detectOnBehalfDenied(e), "over_limit");
  });

  it("APICallError-like 403 với body {code, reason} ⇒ reason", () => {
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"code":"on_behalf_denied","reason":"over_limit"}' }), "over_limit");
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"error":{"code":"on_behalf_denied","reason":"expired"}}' }), "expired");
  });

  it("WP_Error của Hub {code, message, data:{status, reason}} ⇒ data.reason", () => {
    const body = JSON.stringify({ code: "on_behalf_denied", message: "Gói đã hết hạn", data: { status: 403, reason: "plan_expired", help_code: "x" } });
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: body }), "plan_expired");
  });

  it("có code nhưng không reason / body không phải JSON ⇒ 'denied'; message chứa mã cũng nhận", () => {
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"code":"on_behalf_denied"}' }), "denied");
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"code":"on_behalf_denied","reason":""}' }), "denied");
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: "on_behalf_denied: text thô" }), "denied");
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, message: "Forbidden on_behalf_denied" }), "denied");
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"code":"on_behalf_denied","reason":{"nested":1}}' }), "denied");
  });

  it("không phải 403, không có mã, hoặc không phải object ⇒ null", () => {
    assert.equal(m.detectOnBehalfDenied({ statusCode: 429, responseBody: '{"code":"on_behalf_denied","reason":"x"}' }), null);
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403, responseBody: '{"code":"forbidden"}' }), null);
    assert.equal(m.detectOnBehalfDenied({ statusCode: 403 }), null);
    assert.equal(m.detectOnBehalfDenied(new Error("on_behalf_denied")), null, "Error thường không có statusCode");
    assert.equal(m.detectOnBehalfDenied(null), null);
    assert.equal(m.detectOnBehalfDenied("on_behalf_denied"), null);
    assert.equal(m.detectOnBehalfDenied(undefined), null);
  });
});
