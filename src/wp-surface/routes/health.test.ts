import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
const auth = { authorization: "Bearer test-cell-secret" };

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, 111, "Health", "acc-health");
  await createTenantAccount(app, 222, "Khác", "acc-health-222");
});

after(async () => {
  await ctx.close();
});

describe("GET /wp/health", () => {
  it("parity zca + phần riêng của cell", async () => {
    ctx.fake.setApi(id, {});
    const res = await app.request("/wp/health", { headers: auth });
    assert.equal(res.status, 200);
    const b = await json<Record<string, Record<string, unknown> & string>>(res);
    assert.equal(b.ok, true);
    assert.match(String(b.version), /^zalo-hub\//);
    assert.equal(b.contract, "zalo-hub-bridge/1.0");
    assert.equal(b.cell_id, "zh-test-1");
    assert.equal(typeof b.uptime_s, "number");
    assert.deepEqual(b.accounts, { total: 2, connected: 1, personal: 2, oa: 0 });
    assert.deepEqual(b.store, { driver: "sqlite", ok: true });
    assert.deepEqual(Object.keys(b.outbox as object).sort(), ["dead", "pending"]);
  });
});

describe("GET /wp/metrics", () => {
  it("text Prometheus: gauge của cell + histogram/counter đã ghi", async () => {
    const m = await import("../../shared/metrics.js");
    m.observeTurnLatency(111, 1234);
    m.incCounter("zalohub_test_total", { tenant: 111 });
    const quota = await import("../../tenant/tenant-quota.js");
    const release = await quota.acquireTurnSlot(111);
    const res = await app.request("/wp/metrics", { headers: auth });
    release();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/plain; version=0.0.4; charset=utf-8");
    const text = await res.text();
    for (const line of [
      "# TYPE zalohub_outbox_pending gauge",
      "zalohub_outbox_pending 0",
      "zalohub_outbox_dead 0",
      "zalohub_batch_queue 0",
      "zalohub_send_queue_threads 0",
      "zalohub_document_render_active 0",
      "zalohub_document_render_queued 0",
      'zalohub_tenant_turns_active{tenant="111"} 1',
      'zalohub_tenant_turns_queued{tenant="111"} 0',
      'zalohub_tenant_circuit_open{tenant="111"} 0',
      'zalohub_turn_latency_ms_bucket{tenant="111",le="2000"} 1',
      'zalohub_turn_latency_ms_bucket{tenant="111",le="1000"} 0',
      'zalohub_turn_latency_ms_count{tenant="111"} 1',
      'zalohub_test_total{tenant="111"} 1',
    ]) {
      assert.ok(text.includes(line), `thiếu dòng: ${line}\n${text}`);
    }
    assert.match(text, /zalohub_rss_bytes \d+/);
  });
});

describe("GET /wp/diagnostics", () => {
  it("thiếu accountId ⇒ 400; tenant khác ⇒ 404; của mình ⇒ trạng thái + audit", async () => {
    const thieu = await app.request("/wp/diagnostics", { headers: hdr(111) });
    assert.equal(thieu.status, 400);
    assert.equal((await json(thieu)).error, "account_id_required");
    assert.equal((await app.request(`/wp/diagnostics?accountId=${id}`, { headers: hdr(222) })).status, 404);

    ctx.fake.running.delete(id);
    const off = await json<Record<string, Record<string, unknown>>>(await app.request(`/wp/diagnostics?accountId=${id}&limit=2`, { headers: hdr(111) }));
    assert.equal(off.ok, true);
    assert.equal(off.contract_version, "1.0");
    assert.equal(off.service.status, "session_disconnected");
    assert.equal(off.service.account_status, "logged_out");
    assert.equal(off.service.ai_enabled, true);
    assert.equal(off.service.mode, "auto");
    assert.equal(off.service.draining, false);
    assert.deepEqual(off.scope, { account_id: id, account_found: true });
    assert.equal(off.process.cell_id, "zh-test-1");
    assert.equal(off.process.status, "alive");
    const events = off.events as unknown as { action: string; accountId: string }[];
    assert.ok(events.length >= 1 && events.length <= 2);
    assert.ok(events.every((e) => e.accountId === "" || e.accountId === id));
    assert.equal(off.next_cursor, null);

    ctx.fake.setApi(id, {});
    const on = await json<Record<string, Record<string, unknown>>>(await app.request(`/wp/diagnostics?accountId=${id}`, { headers: hdr(111) }));
    assert.equal(on.service.status, "healthy");
  });

  it("audit của account khác cùng tenant không lọt vào events", async () => {
    const other = await createTenantAccount(app, 111, "khác", "acc-health-b");
    const { audit } = await import("../../tenant/audit-log.js");
    await audit({ tenantId: 111, accountId: other, action: "x.other" });
    await audit({ tenantId: 111, action: "x.tenant" });
    const b = await json<{ events: { action: string }[] }>(await app.request(`/wp/diagnostics?accountId=${id}`, { headers: hdr(111) }));
    const actions = b.events.map((e) => e.action);
    assert.ok(actions.includes("x.tenant"));
    assert.ok(!actions.includes("x.other"));
  });
});

describe("GET /wp/tenants/me", () => {
  it("đếm account của tenant", async () => {
    const b = await json(await app.request("/wp/tenants/me", { headers: hdr(111) }));
    assert.equal(b.key_id, 111);
    assert.equal(b.accounts, 2);
    const b2 = await json(await app.request("/wp/tenants/me", { headers: hdr(444) }));
    assert.equal(b2.accounts, 0);
  });
});

describe("POST /wp/test-echo (parity zca)", () => {
  it("cần cell secret; trả nguyên body + ts", async () => {
    const chua = await app.request("/wp/test-echo", { method: "POST", body: "{}" });
    assert.equal(chua.status, 401);
    const res = await app.request("/wp/test-echo", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ ping: 1 }),
    });
    assert.equal(res.status, 200);
    const b = await json<{ ok: boolean; echo: unknown; ts: number }>(res);
    assert.equal(b.ok, true);
    assert.deepEqual(b.echo, { ping: 1 });
    assert.equal(typeof b.ts, "number");
  });
});
