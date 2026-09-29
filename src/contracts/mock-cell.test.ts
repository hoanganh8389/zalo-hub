import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadFixture, type JsonObject } from "../../contracts/mocks/load-fixture.js";
import { buildMockCell } from "../../contracts/mocks/mock-cell/index.js";

/**
 * Smoke test mock-cell (P-2, cho Track B) qua `app.request()`: cổng Bearer +
 * X-BizCity-Key-Id như cell thật, account chéo tenant ⇒ 404, response lấy
 * từ fixture (accounts.create, qr_status, outbound, config_bundle, brain.*).
 */

const SECRET = "mock-cell-secret";
const h = (keyId = "123", extra: Record<string, string> = {}) => ({
  "content-type": "application/json",
  authorization: `Bearer ${SECRET}`,
  "x-bizcity-key-id": keyId,
  "x-bizcity-client-instance": "b2i_test",
  "x-bizcity-request-id": "req-1",
  ...extra,
});
const ACCOUNT = "1711111111111";

async function createFixtureAccount(cell: ReturnType<typeof buildMockCell>) {
  const body = (loadFixture("accounts.create").request as JsonObject).body;
  const r = await cell.app.request("http://cell/wp/accounts", { method: "POST", headers: h(), body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as JsonObject };
}

describe("mock-cell cổng", () => {
  it("health không cần tenant; sai/thiếu Bearer ⇒ 401; thiếu key-id ⇒ 401 tenant_missing", async () => {
    const cell = buildMockCell({ cellSecret: SECRET });
    const ok = (await (await cell.app.request("http://cell/wp/health", { headers: { authorization: `Bearer ${SECRET}` } })).json()) as JsonObject;
    assert.equal(ok.ok, true);
    assert.equal(ok.contract, "zalo-hub-bridge/1.0");
    assert.equal((await cell.app.request("http://cell/wp/health")).status, 401);
    const noKey = await cell.app.request("http://cell/wp/accounts", { headers: { authorization: `Bearer ${SECRET}` } });
    assert.equal(noKey.status, 401);
    assert.equal(((await noKey.json()) as JsonObject).code, "tenant_missing");
    assert.equal((await cell.app.request("http://cell/wp/oa/x", { method: "POST", headers: h() })).status, 400);
    assert.equal((await cell.app.request("http://cell/wp/nope", { headers: h() })).status, 404);
  });
});

describe("mock-cell accounts + QR", () => {
  it("POST /wp/accounts giữ account_id Hub sinh, response = fixture; trùng ⇒ 409; chéo tenant ⇒ 404", async () => {
    const cell = buildMockCell({ cellSecret: SECRET });
    const { status, body } = await createFixtureAccount(cell);
    assert.equal(status, 200);
    assert.deepEqual(body, loadFixture("accounts.create").response);
    assert.equal((await createFixtureAccount(cell)).status, 409);
    const list = (await (await cell.app.request("http://cell/wp/accounts", { headers: h() })).json()) as JsonObject;
    assert.equal((list.accounts as JsonObject[]).length, 1);
    const other = (await (await cell.app.request("http://cell/wp/accounts", { headers: h("999") })).json()) as JsonObject;
    assert.equal((other.accounts as JsonObject[]).length, 0);
    const cross = await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr-status`, { headers: h("999") });
    assert.equal(cross.status, 404);
    assert.equal(((await cross.json()) as JsonObject).code, "account_not_found");
    assert.equal((await cell.app.request("http://cell/wp/accounts", { method: "POST", headers: h(), body: JSON.stringify({ label: "x", account_id: "BAD_ID" }) })).status, 400);
  });

  it("qr trả base64 fixture; qr-status: pending_qr rồi connected ở lần poll thứ 3", async () => {
    const cell = buildMockCell({ cellSecret: SECRET });
    await createFixtureAccount(cell);
    const qr = (await (await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr`, { method: "POST", headers: h() })).json()) as JsonObject;
    assert.deepEqual(qr, (loadFixture("qr_status").qr as JsonObject).response);
    const poll = async () => (await (await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr-status`, { headers: h() })).json()) as JsonObject;
    const first = await poll();
    assert.deepEqual(first, loadFixture("qr_status").response);
    await poll();
    const third = await poll();
    assert.deepEqual(third, loadFixture("qr_status").connected);
    const reset = (await (await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr/reset`, { method: "POST", headers: h() })).json()) as JsonObject;
    assert.equal(reset.reset, true);
    assert.equal((await poll()).status, "pending_qr");
  });
});

describe("mock-cell outbound + config + actions + brain", () => {
  it("outbound: chưa connected ⇒ 409 no_session; sau đó response cùng khoá fixture, replay idempotency, conflict 409", async () => {
    const cell = buildMockCell({ cellSecret: SECRET, qrPollsToConnect: 1 });
    await createFixtureAccount(cell);
    const req = (loadFixture("outbound").request as JsonObject).body;
    const post = (b: unknown) => cell.app.request("http://cell/wp/outbound", { method: "POST", headers: h(), body: JSON.stringify(b) });
    assert.equal((await post(req)).status, 409);
    await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr-status`, { headers: h() });
    const r1 = (await (await post(req)).json()) as JsonObject;
    assert.deepEqual(Object.keys(r1).sort(), Object.keys(loadFixture("outbound").response!).sort());
    assert.equal(r1.ok, true);
    assert.match(String(r1.message_id), /^mock-/);
    const r2 = (await (await post(req)).json()) as JsonObject;
    assert.equal(r2.idempotency_replayed, true);
    assert.equal(r2.message_id, r1.message_id);
    const conflict = await post({ ...(req as JsonObject), text: "khác" });
    assert.equal(conflict.status, 409);
    assert.equal(((await conflict.json()) as JsonObject).code, "idempotency_conflict");
    assert.equal((await post({ ...(req as JsonObject), idempotency_key: "" })).status, 400);
    assert.equal((await post({ ...(req as JsonObject), account_id: "1711111111119", idempotency_key: "k2" })).status, 404);
  });

  it("PUT /wp/config: fixture ⇒ version_applied 42 + ignored như cell thật; cũ ⇒ stale_version; key lệch ⇒ 400", async () => {
    const cell = buildMockCell({ cellSecret: SECRET });
    await createFixtureAccount(cell);
    const fx = loadFixture("config_bundle");
    const put = (b: unknown, keyId = "123") => cell.app.request("http://cell/wp/config", { method: "PUT", headers: h(keyId), body: JSON.stringify(b) });
    const r = (await (await put((fx.request as JsonObject).body)).json()) as JsonObject;
    const { applied: _a, ...contractPart } = r;
    assert.deepEqual(contractPart, fx.response);
    assert.equal(cell.configVersion(123), 42);
    const stale = (await (await put((fx.request as JsonObject).body)).json()) as JsonObject;
    assert.deepEqual(stale.ignored, ["stale_version"]);
    assert.equal(stale.version_applied, 42);
    assert.equal((await put((fx.request as JsonObject).body, "124")).status, 400);
    assert.equal((await put({ contract: "x" })).status, 400);
  });

  it("GET /wp/actions + POST action; brain/threads, brain/traces, brain/traces/:turn từ fixture", async () => {
    const cell = buildMockCell({ cellSecret: SECRET, qrPollsToConnect: 1 });
    await createFixtureAccount(cell);
    const actions = (await (await cell.app.request("http://cell/wp/actions", { headers: h() })).json()) as JsonObject;
    assert.ok((actions.actions as JsonObject[]).some((a) => a.name === "react"));
    assert.equal((await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/actions/nope`, { method: "POST", headers: h(), body: "{}" })).status, 404);
    assert.equal((await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/actions/react`, { method: "POST", headers: h(), body: "{}" })).status, 409);
    await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/qr-status`, { headers: h() });
    const act = (await (await cell.app.request(`http://cell/wp/accounts/${ACCOUNT}/actions/react`, { method: "POST", headers: h(), body: JSON.stringify({ thread_id: "8123456789" }) })).json()) as JsonObject;
    assert.equal(act.action, "react");

    const threads = (await (await cell.app.request(`http://cell/wp/brain/threads?account_id=${ACCOUNT}`, { headers: h() })).json()) as JsonObject;
    assert.deepEqual(threads, loadFixture("brain.threads").response);
    assert.equal((await cell.app.request("http://cell/wp/brain/threads?account_id=1711111111119", { headers: h() })).status, 404);
    const traces = (await (await cell.app.request(`http://cell/wp/brain/traces?account_id=${ACCOUNT}`, { headers: h() })).json()) as JsonObject;
    assert.deepEqual(traces, loadFixture("brain.traces").response);
    const detail = (await (await cell.app.request("http://cell/wp/brain/traces/42", { headers: h() })).json()) as JsonObject;
    assert.deepEqual(detail, (loadFixture("brain.traces").detail as JsonObject).response);
    assert.equal((await cell.app.request("http://cell/wp/brain/traces/41", { headers: h() })).status, 404);
    const pause = (await (await cell.app.request("http://cell/wp/brain/threads/8123456789/pause", { method: "POST", headers: h(), body: JSON.stringify({ account_id: ACCOUNT, minutes: 5 }) })).json()) as JsonObject;
    assert.equal(typeof pause.paused_until, "string");
    const del = (await (await cell.app.request("http://cell/wp/tenants/123", { method: "DELETE", headers: h() })).json()) as JsonObject;
    assert.deepEqual(del.deleted_accounts, [ACCOUNT]);
    assert.equal(cell.accounts().length, 0);
  });
});
