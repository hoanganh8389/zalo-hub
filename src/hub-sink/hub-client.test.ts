import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { HubEvent } from "./events.js";

/**
 * `postHubEvent` (01 §5.3): URL theo event, header xác thực + tenant, và
 * phân loại lỗi cho outbox: 5xx/429/408/mạng ⇒ retryable, 4xx ⇒ dead,
 * `{ok:false}`/`{accepted:false}` ⇒ lỗi dù 200, `{ok:true, ignored:true}` ⇒ đã gửi.
 */

let dataDir: string;
let client: typeof import("./hub-client.js");

const usage: HubEvent = { event: "usage", key_id: 123, account_id: "1711111111111", bridge_instance_id: "zh-test-1", turn_id: 42, tokens_in: 1, tokens_out: 2, model: "m" };
const tenant = { keyId: 123, clientInstanceId: "b2i_test" };

type Captured = { url: string; init: RequestInit; headers: Headers; body: unknown };
function fakeFetch(respond: (c: Captured) => Response | Promise<Response>, captured: Captured[] = []): { fetchImpl: typeof fetch; captured: Captured[] } {
  const fetchImpl: typeof fetch = async (input, init) => {
    const c: Captured = { url: String(input), init: init ?? {}, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "null")) };
    captured.push(c);
    return respond(c);
  };
  return { fetchImpl, captured };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1/", CELL_ID: "zh-test-1" });
  client = await import("./hub-client.js");
});

after(() => cleanupTestEnv(dataDir));

describe("postHubEvent - URL + header", () => {
  it("POST tới <HUB_BASE_URL>/zalo-personal-bridge/inbound với Bearer cell secret + header tenant/cell/request", async () => {
    const { fetchImpl, captured } = fakeFetch(() => json({ ok: true, accepted: true }));
    const r = await client.postHubEvent(usage, tenant, { fetchImpl });
    assert.equal(r.status, 200);
    assert.equal(captured.length, 1);
    const c = captured[0]!;
    assert.equal(c.url, "http://hub.test/wp-json/bizcity/v1/zalo-personal-bridge/inbound");
    assert.equal(c.init.method, "POST");
    assert.equal(c.headers.get("authorization"), "Bearer s");
    assert.equal(c.headers.get("x-bizcity-key-id"), "123");
    assert.equal(c.headers.get("x-bizcity-client-instance"), "b2i_test");
    assert.equal(c.headers.get("x-bizcity-cell-id"), "zh-test-1");
    assert.equal(c.headers.get("content-type"), "application/json");
    assert.match(c.headers.get("x-correlation-id") ?? "", /^[0-9a-f]{12}$/);
    assert.equal(c.headers.get("x-bizcity-request-id"), c.headers.get("x-correlation-id"), "Hub đọc X-BizCity-Request-Id để gắn khi relay");
    assert.deepEqual(c.body, usage);
    assert.ok(c.init.signal instanceof AbortSignal, "có timeout qua AbortController");
  });

  it("supersede_notify đi route riêng /superseded; event có trace_id thì correlation = trace_id", async () => {
    const { fetchImpl, captured } = fakeFetch(() => json({ ok: true }));
    const ev: HubEvent = { event: "supersede_notify", bridge_instance_id: "zh-test-1", superseded_account_id: "1711111111111", new_account_id: "1711111111112", reason: "same_zalo_uid_logged_in_elsewhere", trace_id: "9b8c7d6e5f4a" };
    await client.postHubEvent(ev, tenant, { fetchImpl });
    assert.equal(captured[0]!.url, "http://hub.test/wp-json/bizcity/v1/zalo-personal-bridge/superseded");
    assert.equal(captured[0]!.headers.get("x-correlation-id"), "9b8c7d6e5f4a");
  });

  it("options.baseUrl + cellSecret ghi đè env (mock-hub/test)", async () => {
    const { fetchImpl, captured } = fakeFetch(() => json({ ok: true }));
    await client.postHubEvent(usage, tenant, { fetchImpl, baseUrl: "http://127.0.0.1:3990/wp-json/bizcity/v1", cellSecret: "mock-cell-secret" });
    assert.equal(captured[0]!.url, "http://127.0.0.1:3990/wp-json/bizcity/v1/zalo-personal-bridge/inbound");
    assert.equal(captured[0]!.headers.get("authorization"), "Bearer mock-cell-secret");
    assert.equal(client.inboundUrl("http://x/v1///"), "http://x/v1/zalo-personal-bridge/inbound");
  });
});

describe("postHubEvent - phân loại lỗi cho outbox", () => {
  const expectError = async (respond: () => Response | Promise<Response>) => {
    const { fetchImpl } = fakeFetch(respond);
    let caught: unknown;
    try {
      await client.postHubEvent(usage, tenant, { fetchImpl });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof client.HubClientError, `phải ném HubClientError, nhận ${String(caught)}`);
    return caught;
  };

  it("5xx / 429 / 408 ⇒ retryable=true", async () => {
    for (const status of [500, 502, 503, 429, 408]) {
      const err = await expectError(() => json({ code: "x" }, status));
      assert.equal(err.retryable, true, `status ${status}`);
      assert.equal(err.status, status);
    }
  });

  it("lỗi mạng (fetch ném) ⇒ retryable=true, status 0", async () => {
    const err = await expectError(() => {
      throw new Error("ECONNREFUSED");
    });
    assert.equal(err.retryable, true);
    assert.equal(err.status, 0);
    assert.match(err.message, /transport: ECONNREFUSED/);
  });

  it("4xx (400/401/403/404) ⇒ retryable=false, message mang code Hub trả", async () => {
    for (const status of [400, 401, 403, 404]) {
      const err = await expectError(() => json({ code: "invalid_payload" }, status));
      assert.equal(err.retryable, false, `status ${status}`);
      assert.equal(err.status, status);
      assert.equal(err.message, `hub ${status} invalid_payload`);
    }
  });

  it("200 nhưng {ok:false} hoặc {accepted:false} ⇒ lỗi không retry; {ok:true, ignored:true} ⇒ đã gửi", async () => {
    const e1 = await expectError(() => json({ ok: false, code: "nope" }));
    assert.equal(e1.retryable, false);
    const e2 = await expectError(() => json({ accepted: false }));
    assert.equal(e2.retryable, false);
    const { fetchImpl } = fakeFetch(() => json({ ok: true, ignored: true }));
    const r = await client.postHubEvent(usage, tenant, { fetchImpl });
    assert.deepEqual(r.body, { ok: true, ignored: true });
    const { fetchImpl: noBody } = fakeFetch(() => new Response(null, { status: 204 }));
    assert.equal((await client.postHubEvent(usage, tenant, { fetchImpl: noBody })).body, null);
  });
});
