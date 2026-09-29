import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadFixture, type JsonObject } from "../../contracts/mocks/load-fixture.js";
import { buildMockWp } from "../../contracts/mocks/mock-wp/index.js";

/** Smoke test mock-wp (P-2): callback `/zalo-bridge/inbound` ghi mọi event; lạ ⇒ {ok, ignored}; token. */

const URL_INBOUND = "http://wp.test/wp-json/bizcity-channel/v1/zalo-bridge/inbound";

describe("mock-wp callback", () => {
  it("event quen ⇒ {ok:true} và được ghi kèm header relay; event lạ ⇒ {ok:true, ignored:true}", async () => {
    const wp = buildMockWp();
    const relayed = { ...loadFixture("bot_reply").event, provider: "zalo_hub" };
    const r = await wp.app.request(URL_INBOUND, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer cb-token", "x-bizcity-managed-bridge": "1", "x-bizcity-request-id": "req-9", "x-correlation-id": "5f2c1a9b8e7d" },
      body: JSON.stringify(relayed),
    });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    const weird = await wp.app.request(URL_INBOUND, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: "future_event", account_id: "1711111111111" }) });
    assert.deepEqual(await weird.json(), { ok: true, ignored: true });
    const ev = wp.events();
    assert.equal(ev.length, 2);
    assert.equal(ev[0]!.event, "bot_reply");
    assert.equal(ev[0]!.route, "inbound");
    assert.deepEqual(ev[0]!.headers, { managed_bridge: "1", correlation_id: "5f2c1a9b8e7d", request_id: "req-9", token_present: true });
    assert.equal((ev[0]!.body as JsonObject).provider, "zalo_hub");
    assert.equal(ev[1]!.ignored, true);
    const listed = (await (await wp.app.request("http://wp.test/received")).json()) as JsonObject;
    assert.equal((listed.events as unknown[]).length, 2);
    assert.equal((await wp.app.request("http://wp.test/received", { method: "DELETE" })).status, 200);
    assert.equal(wp.events().length, 0);
  });

  it("callbackToken đặt ⇒ sai/thiếu Bearer 401; /session-event cũng ghi; route lạ 404", async () => {
    const wp = buildMockWp({ callbackToken: "cb-token" });
    const bad = await wp.app.request(URL_INBOUND, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer nope" }, body: JSON.stringify(loadFixture("inbound_forward").event) });
    assert.equal(bad.status, 401);
    assert.equal(wp.events().length, 0);
    const ok = await wp.app.request(URL_INBOUND, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer cb-token" }, body: JSON.stringify(loadFixture("inbound_forward").event) });
    assert.equal(ok.status, 200);
    const session = await wp.app.request("http://wp.test/wp-json/bizcity-channel/v1/zalo-bridge/session-event", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer cb-token" }, body: JSON.stringify({ event: "session_superseded" }) });
    assert.deepEqual(await session.json(), { ok: true });
    assert.equal(wp.events()[1]!.route, "session-event");
    assert.equal((await wp.app.request("http://wp.test/other", { method: "POST" })).status, 404);
    wp.reset();
    assert.equal(wp.events().length, 0);
  });
});
