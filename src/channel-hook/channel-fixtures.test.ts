// @contract fb-webhook@1.0.0
// @contract channel-config@1.0.0
// @contract channel-record@1.0.0
// @contract channel-tools@1.0.0
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { MockLanguageModelV4 } from "ai/test";
import { cidDir } from "../../contracts/checksum.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, json, outboxRows } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

/**
 * PHASE-0.109 S109-B0b — the cell's side of the PHP/TS shared fixtures: what the code builds / returns / emits equals what
 * `contracts/fixtures/cid/{fb-webhook.messenger,channel-config,channel-record,channel-tools}.json` say. The site (PHP) tests read the same files.
 */
// [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B0b

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(cidDir(), `${name}.json`), "utf8")) as Json;

/** key set of every object, recursively (arrays by their first element) - the SHAPE of a frame */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? [shape(v[0])] : [];
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shape((v as Json)[k])]));
  return typeof v === "string" ? "s" : typeof v === "number" ? "n" : v === null ? "null" : typeof v;
}

let ctx: Awaited<ReturnType<typeof bootWpTest>>;
let app: Hono<WpEnv>;
let hook: ReturnType<typeof import("./fb-hook-routes.js").makeFbHookApp>;
let S: typeof import("./fb-signature.js");
let P: typeof import("./fb-webhook-parse.js");
let G: typeof import("./fb-graph.js");
const KEY = 7;
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const ANSWER = "Dạ shop còn hộp 500g ạ, bạn lấy mấy hộp để mình tư vấn?";
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  const web = fx("fb-webhook.messenger");
  ctx = await bootWpTest({ FB_SHARED_APP_SECRET: web.app_secret, FB_SHARED_VERIFY_TOKEN: "fixture-verify-token-1" });
  app = ctx.app;
  S = await import("./fb-signature.js");
  P = await import("./fb-webhook-parse.js");
  G = await import("./fb-graph.js");
  const H = await import("./fb-hook-routes.js");
  await createTenantAccount(app, KEY, "Shop Hoa", "100001");
  const schema = await import("../brain-core/entitlement/schema.js");
  const store = await import("../brain-core/entitlement/store.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  G.bizcitySetGraphFetch(async () => ({ status: 200, text: async () => JSON.stringify({ message_id: "m_out_1" }) }));
  hook = H.makeFbHookApp({
    runner: {
      turn: { resolveModel: (() => new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream(answer(ANSWER)) })) as never },
      debounceMs: 30,
      maxWaitMs: 200,
      typingEveryMs: 60_000,
      now: () => 1_791_000_007_000, // inside the 24 h window of the fixture message (1_791_000_000_000)
    },
  });
});
beforeEach(async () => {
  const { getDb } = await import("../db/index.js");
  for (const t of ["channel_connections", "channel_routes", "channel_turn_trace", "outbound_idempotency", "messages", "outbox"]) await getDb().run(`DELETE FROM ${t}`, []);
});
after(async () => {
  G.bizcitySetGraphFetch(null);
  await ctx.close();
});

describe("fixture fb-webhook.messenger", () => {
  it("chữ ký trong fixture đúng với app_secret + raw_body (PHP/TS cùng kiểm được)", () => {
    const f = fx("fb-webhook.messenger");
    assert.equal(S.bizcitySignFbBody(f.app_secret, f.raw_body), f.headers["x-hub-signature-256"]);
    assert.equal(S.bizcityFbSignatureOk(f.app_secret, f.raw_body, f.headers["x-hub-signature-256"]), true);
  });

  it("raw_body ⇒ đúng channel-inbound@1.5.0 mà fixture nói (expect.inbound)", () => {
    const f = fx("fb-webhook.messenger");
    const parsed = P.bizcityParseFbWebhook(JSON.parse(f.raw_body));
    assert.equal(parsed.messages.length, 1);
    const got = P.bizcityFbToInbound(parsed.messages[0], KEY) as Json;
    const want = f.expect.inbound as Json;
    for (const k of ["contract", "kind", "idem", "trace_id", "thread_key"]) assert.equal(got[k], want[k], k);
    assert.deepEqual(got.contact, want.contact);
    assert.deepEqual(got.channel, want.channel);
    assert.deepEqual(got.message.id, want.message.id);
    assert.deepEqual(got.message.text, want.message.text);
    assert.deepEqual(got.message.sent_at, want.message.sent_at);
    assert.deepEqual(got.platform_meta, want.platform_meta);
    for (const k of ["role", "tenant_id", "person_id", "user_hash", "wp_user_id", "principal"]) assert.equal(k in got, false, `${k} không được có trong body`);
  });

  it("POST fixture qua cổng thật: 200 đúng body mà fixture nói; GET handshake trả challenge", async () => {
    const f = fx("fb-webhook.messenger");
    const put = await app.request("/wp/channel/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "channel-config@1.0.0", connections: [{ platform: "messenger", channel_ref: "109638961896174", route_id: "shared", page_token: "EAAB-fixture-page-token-111" }] }) });
    assert.equal(put.status, 200);
    const res = await hook.request(`/fb-hook/${f.route_id}`, { method: "POST", headers: f.headers, body: f.raw_body });
    assert.equal(res.status, f.expect.response.status);
    assert.deepEqual(await json(res), f.expect.response.body);
    const q = f.handshake.query.replace("<verify token of the route>", "fixture-verify-token-1");
    const hs = await hook.request(`/fb-hook/${f.route_id}?${q}`);
    assert.equal(await hs.text(), f.handshake.response_body);
  });

  it("các ca từ chối của fixture", async () => {
    const f = fx("fb-webhook.messenger");
    assert.equal((await hook.request("/fb-hook/shared", { method: "POST", headers: { ...f.headers, "x-hub-signature-256": "sha256=" + "0".repeat(64) }, body: f.raw_body })).status, 403);
    const { "x-hub-signature-256": _drop, ...noSig } = f.headers;
    assert.equal((await hook.request("/fb-hook/shared", { method: "POST", headers: noSig, body: f.raw_body })).status, 403);
    assert.equal((await hook.request("/fb-hook/shared", { method: "POST", headers: f.headers, body: f.raw_body.replace("500g", "900g") })).status, 403);
    const unknown = await hook.request("/fb-hook/r_khongtontaikhongtontai123", { method: "POST", headers: f.headers, body: f.raw_body });
    assert.deepEqual(await json(unknown), { ok: true, accepted: 0 });
  });
});

describe("fixture channel-config / channel-tools", () => {
  const put = (b: unknown) => app.request("/wp/channel/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify(b) });

  it("PUT route own ⇒ response khớp hình fixture; route_id sinh bởi cell", async () => {
    const f = fx("channel-config").put.route_own;
    const j = await json<Json>(await put(f.request));
    assert.deepEqual(shape(j), shape(f.response));
    assert.match(j.route_id, /^r_[A-Za-z0-9_-]{24}$/);
    assert.equal(j.callback_path, `/fb-hook/${j.route_id}`);
  });

  it("PUT page ⇒ response khớp hình fixture; GET ⇒ khớp hình fixture; không bao giờ trả bí mật", async () => {
    const f = fx("channel-config");
    const r = await put(f.put.route_own.request);
    const route = (await json<Json>(r)).route_id;
    const j = await json<Json>(await put(f.put.page.request));
    assert.deepEqual(shape(j), shape(f.put.page.response));
    assert.equal(j.connections[0].guru_id, 12);
    assert.equal(j.connections[0].has_page_token, true);
    const g = await json<Json>(await app.request("/wp/channel/config", { headers: hdr(KEY) }));
    assert.deepEqual(shape(g), shape(f.get.response));
    assert.equal(g.routes[0].route_id, route);
    const text = JSON.stringify([j, g]);
    for (const k of f.never_returned as string[]) assert.equal(new RegExp(`"${k}"\\s*:`).test(text), false, `${k} không được có trong response`);
    for (const secret of ["fixture-app-secret-123", "fixture-verify-token-1", "EAAB-fixture-page-token-111"]) assert.equal(text.includes(secret), false, secret);
  });

  it("GET /wp/channel/tools ⇒ khớp hình fixture, mỗi tool có group + on + locked", async () => {
    const f = fx("channel-tools");
    await put(fx("channel-config").put.page.request);
    const j = await json<Json>(await app.request("/wp/channel/tools?channel_ref=109638961896174", { headers: hdr(KEY) }));
    assert.equal(j.contract, f.response.contract);
    assert.deepEqual(Object.keys(j).sort(), Object.keys(f.response).sort());
    assert.ok(j.tools.length > 0);
    for (const t of j.tools) {
      assert.ok(f.groups.includes(t.group), t.key);
      assert.equal(typeof t.on, "boolean");
      assert.equal(typeof t.locked, "boolean");
    }
    assert.equal(j.tools.find((t: Json) => t.key === "create_image")?.locked ?? true, true);
  });
});

describe("fixture channel-trace", () => {
  it("GET /wp/channel/trace sau một lượt thật ⇒ cùng hình với fixture; khoá hàng đúng; không lộ nội dung/PSID/token", async () => {
    const f = fx("channel-trace");
    const w = fx("fb-webhook.messenger");
    await app.request("/wp/channel/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify(fx("channel-config").put.page.request) });
    await hook.request("/fb-hook/shared", { method: "POST", headers: w.headers, body: w.raw_body });
    const url = "/wp/channel/trace?channel_ref=109638961896174&limit=20";
    const end = Date.now() + 4000;
    let j: Json = { rows: [] };
    while (Date.now() < end) {
      j = await json<Json>(await app.request(url, { headers: hdr(KEY) }));
      if (j.rows.length >= 1) break;
      await sleep(20);
    }
    assert.equal(j.rows.length, 1);
    // the injected test clock (2026-10-03) is older than 24 h of REAL time, so the numbers are null here: the KEYS are what the fixture pins
    assert.deepEqual(Object.keys(j.health).sort(), Object.keys(f.response.health).sort());
    assert.deepEqual(shape(j.rows[0]), shape(f.response.rows[0]));
    assert.deepEqual(Object.keys(j.rows[0]).sort(), f.row_keys);
    assert.equal(j.contract, f.response.contract);
    const dump = JSON.stringify(j);
    assert.equal(dump.includes("Shop còn hộp"), false);
    assert.equal(dump.includes("24681357"), false);
    for (const k of f.never_returned as string[]) assert.equal(new RegExp(`"${k}"\\s*:`).test(dump), false, k);
  });
});

describe("fixture channel-record", () => {
  it("event do cell phát (in / out) khớp hình fixture, đủ trường bắt buộc, khoá idempotency đúng khuôn", async () => {
    const f = fx("channel-record");
    const w = fx("fb-webhook.messenger");
    await app.request("/wp/channel/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify(fx("channel-config").put.page.request) });
    await hook.request("/fb-hook/shared", { method: "POST", headers: w.headers, body: w.raw_body });
    const end = Date.now() + 4000;
    let recs: Awaited<ReturnType<typeof outboxRows>> = [];
    while (Date.now() < end) {
      recs = (await outboxRows()).filter((r) => r.event === "channel_record");
      if (recs.length >= 2) break;
      await sleep(20);
    }
    assert.equal(recs.length, 2);
    for (const dir of ["in", "out"] as const) {
      const got = recs.find((r) => r.payload.direction === dir)!.payload as Json;
      assert.deepEqual(shape(got), shape(f[dir]), dir);
      for (const k of f.required as string[]) assert.ok(k in got, `${dir}.${k}`);
      assert.equal(got.contract, "channel-record@1.0.0");
    }
    const inn = recs.find((r) => r.payload.direction === "in")!.payload as Json;
    assert.equal(inn.idempotency_key, f.in.idempotency_key);
    assert.equal(inn.text, f.in.text);
    assert.equal(inn.trace_id, f.in.trace_id);
    assert.equal((recs.find((r) => r.payload.direction === "out")!.payload as Json).text, ANSWER);
  });

  it("lý do handoff của fixture = danh sách lý do của kiểu TypeScript", () => {
    const f = fx("channel-record");
    assert.deepEqual([...f.reasons].sort(), ["bot_error", "bot_off", "no_token", "send_failed", "token_invalid", "window_closed"]);
    assert.ok(f.reasons.includes(f.handoff.reason));
  });
});
