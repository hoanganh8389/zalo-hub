import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadFixture, type JsonObject } from "../../contracts/mocks/load-fixture.js";
import { buildMockHub } from "../../contracts/mocks/mock-hub/index.js";

/**
 * Smoke test mock-hub (P-2) qua `app.request()` - không mở cổng, không env.
 * Kiểm: cổng Bearer, luật payload như Hub thật (account_id int, message_id,
 * dedupe), nút hỏng (failRate/outage/rejectEvents), route /superseded,
 * Branch 21 giả (header on-behalf, denied 403 đúng hình WP_Error, JSON + SSE).
 */

const BASE = "http://hub.test/wp-json/bizcity/v1";
const SECRET = "mock-cell-secret";
const headers = (extra: Record<string, string> = {}) => ({
  "content-type": "application/json",
  authorization: `Bearer ${SECRET}`,
  "x-bizcity-key-id": "123",
  "x-bizcity-client-instance": "b2i_test",
  "x-bizcity-cell-id": "zh-test-1",
  ...extra,
});
const inboundFixture = () => JSON.parse(JSON.stringify(loadFixture("inbound_forward").event)) as JsonObject;

describe("mock-hub /inbound", () => {
  it("nhận event, ghi lại header tenant, trả {ok, accepted, recorded, relayed}", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const res = await hub.app.request(`${BASE}/zalo-personal-bridge/inbound`, { method: "POST", headers: headers({ "x-bizcity-request-id": "req-1" }), body: JSON.stringify(inboundFixture()) });
    assert.equal(res.status, 200);
    const body = (await res.json()) as JsonObject;
    assert.deepEqual(body, { ok: true, accepted: true, recorded: true, relayed: true, request_id: "req-1" });
    const ev = hub.events();
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.event, "inbound_forward");
    assert.equal(ev[0]!.keyId, 123);
    assert.equal(ev[0]!.clientInstanceId, "b2i_test");
    assert.equal(ev[0]!.cellId, "zh-test-1");
    assert.equal(ev[0]!.duplicate, false);
    assert.equal(hub.stats().inbound_ok, 1);
  });

  it("sai Bearer ⇒ 401; thiếu event/account_id ⇒ 400 invalid_payload; thiếu message_id ⇒ 400", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const url = `${BASE}/zalo-personal-bridge/inbound`;
    assert.equal((await hub.app.request(url, { method: "POST", headers: headers({ authorization: "Bearer wrong" }), body: "{}" })).status, 401);
    const r1 = await hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify({ event: "usage" }) });
    assert.equal(r1.status, 400);
    assert.equal(((await r1.json()) as JsonObject).code, "invalid_payload");
    const noMsg = inboundFixture();
    delete noMsg.message_id;
    const r2 = await hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify(noMsg) });
    assert.equal(r2.status, 400);
    assert.equal(((await r2.json()) as JsonObject).code, "message_id_required");
    assert.equal((await hub.app.request(url, { method: "POST", headers: headers({ "x-bizcity-key-id": "" }), body: JSON.stringify(inboundFixture()) })).status, 400);
    assert.equal(hub.events().length, 0);
  });

  it("dedupe: inbound_forward theo account+message_id, bot_reply theo idempotency_key; usage không relay", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const url = `${BASE}/zalo-personal-bridge/inbound`;
    const post = (b: unknown) => hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify(b) });
    await post(inboundFixture());
    const dup = (await (await post(inboundFixture())).json()) as JsonObject;
    assert.equal(dup.duplicate, true);
    const reply = loadFixture("bot_reply").event!;
    await post(reply);
    assert.equal(((await (await post({ ...reply, message_id: "zm-other" })).json()) as JsonObject).duplicate, true);
    const usage = (await (await post(loadFixture("usage").event)).json()) as JsonObject;
    assert.equal(usage.relayed, false);
    assert.equal(hub.stats().inbound_duplicate, 2);
    assert.equal(hub.events().filter((e) => !e.duplicate).length, 3);
  });

  it("nút hỏng: failRate=1 ⇒ 502, outageUntil ⇒ 503 theo now() giả, rejectEvents ⇒ 400", async () => {
    let now = 1_000_000;
    const hub = buildMockHub({ cellSecret: SECRET, failRate: 1, now: () => now });
    const url = `${BASE}/zalo-personal-bridge/inbound`;
    const post = () => hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify(inboundFixture()) });
    assert.equal((await post()).status, 502);
    hub.setOptions({ failRate: 0, outageUntil: now + 120_000 });
    assert.equal((await post()).status, 503);
    now += 120_000;
    assert.equal((await post()).status, 200);
    hub.setOptions({ rejectEvents: ["inbound_forward"] });
    const r = await post();
    assert.equal(r.status, 400);
    assert.equal(((await r.json()) as JsonObject).code, "event_rejected");
    const s = hub.stats();
    assert.equal(s.inbound_502, 1);
    assert.equal(s.inbound_503, 1);
    assert.equal(s.inbound_400, 1);
    hub.reset();
    assert.equal(hub.events().length, 0);
  });

  it("/superseded nhận supersede_notify (route riêng), thiếu superseded_account_id ⇒ 400", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const url = `${BASE}/zalo-personal-bridge/superseded`;
    const ok = await hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify(loadFixture("supersede_notify").event) });
    assert.equal(ok.status, 200);
    assert.equal(hub.events()[0]!.route, "superseded");
    assert.equal((await hub.app.request(url, { method: "POST", headers: headers(), body: JSON.stringify({ event: "supersede_notify" }) })).status, 400);
  });

  it("/__mock admin: PUT options đổi nút hỏng, GET events, DELETE reset", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const put = await hub.app.request("http://hub.test/__mock/options", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ failRate: 0.5, deniedKeys: { "9": "key_inactive" } }) });
    assert.equal(put.status, 200);
    assert.equal(hub.options.failRate, 0.5);
    assert.deepEqual(hub.options.deniedKeys, { "9": "key_inactive" });
    const list = (await (await hub.app.request("http://hub.test/__mock/events")).json()) as JsonObject;
    assert.ok(Array.isArray(list.events));
    assert.equal((await hub.app.request("http://hub.test/__mock/events", { method: "DELETE" })).status, 200);
  });
});

describe("mock-hub Branch 21 giả", () => {
  const chatUrl = `${BASE}/ai/openai/chat/completions`;
  const chatHeaders = (extra: Record<string, string> = {}) => ({
    "content-type": "application/json",
    authorization: `Bearer ${SECRET}`,
    "x-bizcity-on-behalf-of": "123",
    "x-bizcity-account": "1711111111111",
    "x-bizcity-cell-id": "zh-test-1",
    ...extra,
  });

  it("thiếu header on-behalf ⇒ 400 header_missing; sai secret ⇒ 401", async () => {
    const hub = buildMockHub({ cellSecret: SECRET });
    const r = await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders({ "x-bizcity-account": "" }), body: JSON.stringify({ model: "m", messages: [] }) });
    assert.equal(r.status, 400);
    assert.equal(((await r.json()) as JsonObject).code, "header_missing");
    assert.equal((await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders({ authorization: "Bearer x" }), body: "{}" })).status, 401);
  });

  it("deniedKeys ⇒ 403 đúng hình fixture on_behalf.denied (WP_Error)", async () => {
    const hub = buildMockHub({ cellSecret: SECRET, deniedKeys: { "123": "ai_disabled" } });
    const r = await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders(), body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] }) });
    assert.equal(r.status, 403);
    const body = (await r.json()) as JsonObject;
    const fx = loadFixture("on_behalf.denied").response!.body as JsonObject;
    assert.deepEqual(Object.keys(body).sort(), Object.keys(fx).sort());
    assert.deepEqual(Object.keys(body.data as JsonObject).sort(), Object.keys(fx.data as JsonObject).sort());
    assert.equal(body.code, "on_behalf_denied");
    assert.deepEqual(body.data, { status: 403, reason: "ai_disabled", help_code: "on_behalf_denied" });
    assert.equal(hub.chatRequests()[0]!.denied, "ai_disabled");
    assert.equal(hub.stats().chat_denied, 1);
  });

  it("stream:false ⇒ JSON chat.completion (tool_calls khi có tools + nút toolCall)", async () => {
    const hub = buildMockHub({ cellSecret: SECRET, toolCall: { name: "get_time", arguments: { tz: "Asia/Ho_Chi_Minh" } }, replyText: "Xin chào" });
    const plain = (await (await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders(), body: JSON.stringify({ model: "openai/gpt-4o-mini", messages: [{ role: "user", content: "hi" }] }) })).json()) as JsonObject;
    assert.equal(plain.object, "chat.completion");
    const choice = (plain.choices as JsonObject[])[0]!;
    assert.equal((choice.message as JsonObject).content, "Xin chào");
    assert.equal(choice.finish_reason, "stop");
    assert.deepEqual(plain.usage, { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 });
    const withTools = (await (await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders(), body: JSON.stringify(loadFixture("openai.chat.stream").request!.body as JsonObject as never).replace('"stream":true', '"stream":false') })).json()) as JsonObject;
    const c2 = (withTools.choices as JsonObject[])[0]!;
    assert.equal(c2.finish_reason, "tool_calls");
    assert.equal(((((c2.message as JsonObject).tool_calls as JsonObject[])[0] as JsonObject).function as JsonObject).name, "get_time");
    assert.equal(hub.chatRequests().length, 2);
    assert.equal(hub.chatRequests()[1]!.hasTools, true);
  });

  it("stream:true ⇒ SSE cùng hình fixture: text, tool_call, finish tool_calls, usage, [DONE]", async () => {
    const hub = buildMockHub({ cellSecret: SECRET, toolCall: { name: "get_time", arguments: { tz: "Asia/Ho_Chi_Minh" } } });
    const r = await hub.app.request(chatUrl, { method: "POST", headers: chatHeaders(), body: JSON.stringify(loadFixture("openai.chat.stream").request!.body) });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /text\/event-stream/);
    const text = await r.text();
    const lines = text.split("\n\n").filter(Boolean).map((l) => l.replace(/^data: /, ""));
    assert.equal(lines[lines.length - 1], "[DONE]");
    const chunks = lines.slice(0, -1).map((l) => JSON.parse(l) as JsonObject);
    const fx = (loadFixture("openai.chat.stream").response as JsonObject).sse as (JsonObject | string)[];
    const fxChunks = fx.filter((c): c is JsonObject => typeof c !== "string");
    assert.equal(chunks.length, fxChunks.length, "cùng số chunk với fixture");
    for (let i = 0; i < chunks.length; i++) {
      assert.deepEqual(Object.keys(chunks[i]!).sort(), Object.keys(fxChunks[i]!).sort(), `chunk ${i}: cùng khoá`);
      const a = (chunks[i]!.choices as JsonObject[])[0];
      const e = (fxChunks[i]!.choices as JsonObject[])[0];
      if (a && e) {
        assert.equal(a.finish_reason, e.finish_reason, `chunk ${i}: finish_reason`);
        assert.deepEqual(Object.keys(a.delta as JsonObject).sort(), Object.keys(e.delta as JsonObject).sort(), `chunk ${i}: delta keys`);
      }
    }
    assert.deepEqual(chunks[chunks.length - 1]!.usage, { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 });
  });

  it("GET /ai/openai/models trả danh sách", async () => {
    const hub = buildMockHub({ cellSecret: SECRET, models: ["openai/gpt-4o-mini"] });
    const r = (await (await hub.app.request(`${BASE}/ai/openai/models`, { headers: { authorization: `Bearer ${SECRET}` } })).json()) as JsonObject;
    assert.equal(r.object, "list");
    assert.deepEqual((r.data as JsonObject[]).map((m) => m.id), ["openai/gpt-4o-mini"]);
    assert.equal((await hub.app.request(`${BASE}/ai/openai/models`)).status, 401);
  });
});
