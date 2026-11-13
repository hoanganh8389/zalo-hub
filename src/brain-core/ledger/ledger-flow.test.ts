/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7/B8/B13/B15 — chốt ngày, lô 1.2, bản chiếu cho site, giữ 400 ngày, route đọc lại
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { s107Dir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../../wp-surface/middleware.js";

type Json = Record<string, unknown>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let record: typeof import("../usage/record.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let close: typeof import("./ledger-close.js");
let sender: typeof import("./client-ledger-sender.js");
let retention: typeof import("./ledger-retention.js");
let batch: typeof import("../usage/batch-sender.js");
let outbox: typeof import("../../hub-sink/outbox-store.js");
let verify: typeof import("./verify-chain.js");
let db: typeof import("../../db/index.js");

const TZ = "Asia/Ho_Chi_Minh";
let accA = "";
let accB = "";

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  record = await import("../usage/record.js");
  toolUsage = await import("../usage/tool-usage.js");
  close = await import("./ledger-close.js");
  sender = await import("./client-ledger-sender.js");
  retention = await import("./ledger-retention.js");
  batch = await import("../usage/batch-sender.js");
  outbox = await import("../../hub-sink/outbox-store.js");
  verify = await import("./verify-chain.js");
  db = await import("../../db/index.js");
  accA = await createTenantAccount(app, 123, "Số A");
  accB = await createTenantAccount(app, 124, "Số B");
});

after(async () => {
  await ctx.close();
});

const llm = (tenantId: number, accountId: string, turnId: number, at: Date) =>
  record.recordLlmUsage({ tenantId, accountId, turnId, purpose: "bot_zalo", provider: "openrouter", model: "openai/gpt-4o-mini", usage: { cost_usd: 0.0014, prompt_tokens: 5230, completion_tokens: 180, cached_tokens: 0, reasoning_tokens: 0 }, latencyMs: 2100, at });

type Fetched = { url: string; body: Json };
function fakeFetch(answer: (body: Json, n: number) => { status: number; body: unknown }): { fetch: typeof fetch; calls: Fetched[] } {
  const calls: Fetched[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Json;
    calls.push({ url: String(url), body });
    const a = answer(body, calls.length);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

describe("chốt ngày (B8) + lô usage 1.2 (B7)", () => {
  it("chốt hôm qua theo BOT_TIMEZONE sau 00:10; ngày rỗng vẫn chốt; event ledger_close đúng khoá fixture; Hub `closes[]` ⇒ hub_ack_at", async () => {
    // hai lượt ngày 2026-10-12 (giờ VN), chốt lúc 00:15 ngày 13
    await llm(123, accA, 1, new Date("2026-10-12T05:31:05.000Z"));
    await toolUsage.recordToolUsage({ tenantId: 123, accountId: accA, callId: "2", turnId: 1, tool: "create_image", provider: "openrouter", unit: "image", units: 1, providerCostUsd: 0.039, latencyMs: 1, ok: true });
    // hàng tool ghi bằng "bây giờ" - đưa về cùng ngày 12 cho phép chốt (chỉ thời gian, băm không còn đúng ⇒ không kiểm băm tenant này ở đây)
    await db.getDb().run("UPDATE token_ledger SET occurred_at = '2026-10-12T05:31:40.000Z' WHERE tenant_id = 123 AND seq = 2");
    assert.equal(close.lastClosableDay(new Date("2026-10-12T17:05:00.000Z"), TZ), "2026-10-11", "00:05 ngày 13 ⇒ chưa chốt ngày 12");
    assert.equal(close.lastClosableDay(new Date("2026-10-12T17:15:00.000Z"), TZ), "2026-10-12");
    const r = await close.runDailyCloses(TZ, new Date("2026-10-12T17:15:00.000Z"));
    assert.ok(r.closed >= 2);
    const c = await db.getDb().get<Json>("SELECT * FROM token_ledger_closes WHERE tenant_id = 123 AND day = '2026-10-12'");
    assert.equal(Number(c!.first_seq), 1);
    assert.equal(Number(c!.last_seq), 2);
    assert.equal(Number(c!.rows_count), 2);
    assert.equal(Number(c!.tool_calls), 1);
    assert.equal(Number(c!.sum_cost_e8), 4_040_000, "0.0014 + 0.039 (fixture sum_cost_usd 0.04040000)");
    const empty = await db.getDb().get<Json>("SELECT * FROM token_ledger_closes WHERE tenant_id = 124 AND day = '2026-10-12'");
    assert.ok(empty, "tenant không có lượt vẫn chốt");
    assert.equal(Number(empty!.rows_count), 0);

    const due = await outbox.listDueOutbox(new Date(Date.now() + 3_600_000).toISOString(), 500);
    const ev = due.find((d) => d.event === "ledger_close" && (d.payload as unknown as Json).key_id === 123)!;
    const fixtureClose = ((fx("usage-batch.v12") as { request: { body: { events: Json[] } } }).request.body.events)[2]!;
    const wire = { ...(ev.payload as unknown as Json) };
    delete wire.event;
    assert.deepEqual(Object.keys(wire).sort(), Object.keys(fixtureClose).sort());
    assert.equal(wire.sum_cost_usd, "0.04040000");
    assert.equal(wire.timezone, TZ);

    // Hub 1.2 trả closes[] trong phản hồi lô
    const usageRows = due.filter((d) => d.event === "llm_usage" || d.event === "tool_usage" || d.event === "ledger_close");
    assert.equal(batch.batchContractOf(usageRows), "bizcity-provider-plane/1.2");
    const hub = fakeFetch(() => ({ status: 200, body: { ok: true, accepted: 2, duplicate: 0, rejected: [], closes: [{ key_id: 123, day: "2026-10-12", status: "match", hub_rows: 2, hub_billed_tokens: 5410 }] } }));
    await batch.sendUsageRows(usageRows, { fetch: hub.fetch, baseUrl: "http://hub", cellSecret: "s" });
    assert.equal(hub.calls[0]!.body.contract, "bizcity-provider-plane/1.2");
    const acked = await db.getDb().get<Json>("SELECT hub_ack_at, hub_status FROM token_ledger_closes WHERE tenant_id = 123 AND day = '2026-10-12'");
    assert.ok(acked!.hub_ack_at);
    assert.equal(acked!.hub_status, "match");
  });

  it("Hub 1.1 từ chối nhãn 1.2 (400 invalid_batch) ⇒ gửi lại một lần dưới nhãn cũ; không có closes ⇒ vô hại", async () => {
    await llm(124, accB, 9, new Date());
    const due = (await outbox.listDueOutbox(new Date(Date.now() + 3_600_000).toISOString(), 500)).filter((d) => d.tenantId === 124 && (d.event === "llm_usage" || d.event === "ledger_close"));
    const hub = fakeFetch((body) =>
      body.contract === "bizcity-provider-plane/1.2"
        ? { status: 400, body: { ok: false, code: "invalid_batch" } }
        : { status: 200, body: { ok: true, accepted: 1, duplicate: 0, rejected: [{ request_id: "", reason: "invalid_event" }] } },
    );
    const n = await batch.sendUsageRows(due, { fetch: hub.fetch, baseUrl: "http://hub", cellSecret: "s" });
    assert.deepEqual(hub.calls.map((c) => c.body.contract), ["bizcity-provider-plane/1.2", "bizcity-provider-plane/1.0"]);
    assert.equal(n, due.length, "ledger_close không có request_id ⇒ không bị đánh chết vì `rejected` id rỗng");
  });
});

describe("GET /wp/tenants/:key/ledger (fixture ledger-replay)", () => {
  it("events = đúng event lô usage của hàng; tool kèm ledger_row_hash; key khác path ⇒ 403 key_mismatch", async () => {
    const res = await app.request("/wp/tenants/123/ledger?from_seq=2&limit=500", { headers: hdr(123) });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Json;
    const want = (fx("ledger-replay") as { response: { body: Json } }).response.body;
    assert.deepEqual(Object.keys(body).sort(), Object.keys(want).sort());
    const events = body.events as Json[];
    assert.equal(events.length, 1);
    const wantEv = (want.events as Json[])[0]!;
    assert.deepEqual(Object.keys(events[0]!).sort(), Object.keys(wantEv).sort());
    assert.equal(events[0]!.ledger_seq, 2);
    assert.equal(events[0]!.tool_kind, "builtin");
    assert.equal(body.next_seq, null);
    const all = (await (await app.request("/wp/tenants/123/ledger?from_seq=1&limit=1", { headers: hdr(123) })).json()) as Json;
    const llmEv = (all.events as Json[])[0]!;
    assert.ok(!("type" in llmEv), "llm_usage không có type");
    const fixtureLlm = ((fx("usage-batch.v12") as { request: { body: { events: Json[] } } }).request.body.events)[0]!;
    assert.deepEqual(Object.keys(llmEv).sort(), Object.keys(fixtureLlm).sort());
    assert.equal(all.next_seq, 2);
    const bad = await app.request("/wp/tenants/999/ledger", { headers: hdr(123) });
    assert.equal(bad.status, 403);
    assert.deepEqual(await bad.json(), { ok: false, code: "key_mismatch" });
  });
});

describe("bản chiếu cho site usage-ledger@1 (B13)", () => {
  it("lô theo account_seq, đúng khoá fixture, KHÔNG có giá vốn / token thật / pct; ack ⇒ client_acked_seq", async () => {
    const hub = fakeFetch((body) => ({ status: 200, body: { ok: true, contract: "usage-ledger@1", account_id: String(body.account_id), acked_to_account_seq: body.to_account_seq, inserted: 2, duplicate: 0 } }));
    const n = await sender.drainClientLedger({ fetch: hub.fetch, baseUrl: "http://hub", cellSecret: "s" });
    assert.ok(n >= 2);
    const call = hub.calls.find((c) => c.body.key_id === 123)!;
    assert.equal(call.url, "http://hub/zalo-hub/usage-ledger");
    const want = (fx("usage-ledger.v1") as { request: { body: Json } }).request.body;
    assert.deepEqual(Object.keys(call.body).sort(), Object.keys(want).sort());
    const rows = call.body.rows as Json[];
    assert.deepEqual(Object.keys(rows[0]!).sort(), Object.keys((want.rows as Json[])[0]!).sort());
    assert.deepEqual(rows.map((r) => r.account_seq), [1, 2]);
    assert.equal(rows[1]!.billed_usd, null, "hàng tool: site nhân đơn giá Hub");
    const blob = JSON.stringify(call.body);
    for (const k of ["cost_usd", "prompt_tokens", "completion_tokens", "real_tokens", "markup_pct", "revenue_usd"]) assert.ok(!blob.includes(`"${k}"`), `không lộ ${k}`);
    assert.equal(call.body.idempotency_key, `ul:123:${accA}:1-2`);
    const h = await db.getDb().get<Json>("SELECT client_acked_seq, client_state FROM token_ledger_account_heads WHERE tenant_id = 123 AND account_id = ?", [accA]);
    assert.equal(Number(h!.client_acked_seq), 2);
    assert.equal(h!.client_state, "ok");
  });

  it("gap ⇒ gửi lại từ gap; duplicate:true = ack; 404 ⇒ giữ, lùi dần", async () => {
    await db.getDb().run("UPDATE token_ledger_account_heads SET client_acked_seq = 2, client_next_at = '' WHERE tenant_id = 123");
    await llm(123, accA, 3, new Date());
    const gap = fakeFetch(() => ({ status: 200, body: { ok: true, acked_to_account_seq: 0, gap_from_account_seq: 1, inserted: 0, duplicate: 0 } }));
    await sender.drainClientLedger({ fetch: gap.fetch, baseUrl: "http://hub", cellSecret: "s" });
    const g = await db.getDb().get<Json>("SELECT client_acked_seq, client_state FROM token_ledger_account_heads WHERE tenant_id = 123 AND account_id = ?", [accA]);
    assert.deepEqual([Number(g!.client_acked_seq), g!.client_state], [0, "gap"]);
    const dup = fakeFetch(() => ({ status: 200, body: { ok: true, duplicate: true } }));
    await sender.drainClientLedger({ fetch: dup.fetch, baseUrl: "http://hub", cellSecret: "s" });
    assert.deepEqual((dup.calls.find((c) => c.body.key_id === 123)!.body.rows as Json[]).map((r) => r.account_seq), [1, 2, 3], "gửi lại từ gap_from");
    const d = await db.getDb().get<Json>("SELECT client_acked_seq FROM token_ledger_account_heads WHERE tenant_id = 123 AND account_id = ?", [accA]);
    assert.equal(Number(d!.client_acked_seq), 3);
    await llm(123, accA, 4, new Date());
    const nf = fakeFetch(() => ({ status: 404, body: { code: "rest_no_route" } }));
    await sender.drainClientLedger({ fetch: nf.fetch, baseUrl: "http://hub", cellSecret: "s" });
    const k = await db.getDb().get<Json>("SELECT client_acked_seq, client_state, client_attempts, client_next_at FROM token_ledger_account_heads WHERE tenant_id = 123 AND account_id = ?", [accA]);
    assert.deepEqual([Number(k!.client_acked_seq), k!.client_state, Number(k!.client_attempts)], [3, "no_route", 1]);
    assert.ok(String(k!.client_next_at) > new Date().toISOString(), "lùi dần - chưa đến hạn gửi lại");
    assert.equal((await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM token_ledger WHERE tenant_id = 123"))!.n, 4, "không bỏ hàng nào");
  });

  it("web home: xác thực bằng một số Zalo đang bật của tenant; không có số ⇒ no_auth_account, giữ hàng", async () => {
    assert.equal(await sender.authAccountFor(123, "web-123"), accA);
    await record.recordLlmUsage({ tenantId: 777, accountId: "web-777", turnId: 1, purpose: "chat_web", channel: "web", provider: "openrouter", model: "m", usage: { cost_usd: 0.001, prompt_tokens: 1, completion_tokens: 1 } as never, latencyMs: 1 });
    const f = fakeFetch(() => ({ status: 200, body: { ok: true } }));
    await sender.drainClientLedger({ fetch: f.fetch, baseUrl: "http://hub", cellSecret: "s" });
    assert.ok(!f.calls.some((c) => c.body.key_id === 777));
    const h = await db.getDb().get<Json>("SELECT client_state FROM token_ledger_account_heads WHERE tenant_id = 777");
    assert.equal(h!.client_state, "no_auth_account");
    const proj = sender.buildUsageLedgerBatch(123, "web-123", accA, []);
    assert.equal(proj.account_id, "web-123");
  });
});

describe("giữ sổ 400 ngày (B15, T107-18)", () => {
  it("chỉ xoá ngày cũ đã Hub ack khớp + site ack đủ; giữ dòng chốt; verifyChain bắt đầu từ mỏ neo vẫn ok", async () => {
    const T = 555;
    const old = new Date("2025-01-10T03:00:00.000Z");
    await llm(T, "acc-555", 1, old);
    await llm(T, "acc-555", 2, new Date("2025-01-11T03:00:00.000Z"));
    await llm(T, "acc-555", 3, new Date("2025-01-12T03:00:00.000Z"));
    await close.runDailyCloses(TZ, new Date("2025-01-12T18:00:00.000Z"));
    const now = new Date("2026-03-01T00:00:00.000Z");
    // chưa ack ⇒ không xoá gì
    assert.equal((await retention.pruneLedger(TZ, now)).purgedDays, 0);
    // ngày 10: Hub ack khớp + site ack đủ; ngày 11: Hub ack nhưng site chưa
    await db.getDb().run("UPDATE token_ledger_closes SET hub_ack_at = '2025-01-11T00:00:00.000Z', hub_status = 'match' WHERE tenant_id = ? AND day IN ('2025-01-10', '2025-01-11')", [T]);
    await db.getDb().run("UPDATE token_ledger_account_heads SET client_acked_seq = 1 WHERE tenant_id = ?", [T]);
    const r = await retention.pruneLedger(TZ, now);
    assert.deepEqual([r.purgedDays, r.deletedRows], [1, 1]);
    const left = await db.getDb().all<{ seq: number }>("SELECT seq FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [T]);
    assert.deepEqual(left.map((x) => Number(x.seq)), [2, 3]);
    assert.ok((await db.getDb().get<Json>("SELECT purged_at FROM token_ledger_closes WHERE tenant_id = ? AND day = '2025-01-10'", [T]))!.purged_at, "dòng chốt giữ mãi");
    const v = await verify.verifyChain(T);
    assert.deepEqual([v.ok, v.anchor, v.checked], [true, "close", 2]);
  });
});
