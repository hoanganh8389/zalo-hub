// @axis twin-agent-axis@1 seam SEAM-1
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.87 BC-8 - `POST /wp/twin-agent/turn`: Hub-only (cell secret + key id), envelope validated, key_id must be the
 * caller's key, answer is SSE frames ending with `end`. A tenant without a valid snapshot is refused by the same C-1 gate
 * as Zalo (error frame, no model call).
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
const KEY = 7;
const post = (body: unknown, key = KEY) => app.request("/wp/twin-agent/turn", { method: "POST", headers: hdr(key), body: JSON.stringify(body) });

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  await createTenantAccount(app, KEY, "Shop Hoa", "100001");
  await createTenantAccount(app, 8, "Shop Khác", "100002");
});

after(async () => {
  await ctx.close();
});

describe("POST /wp/twin-agent/turn (BC-8)", () => {
  it("không có cell secret ⇒ 401 (không bề mặt trình duyệt nào gọi được)", async () => {
    const res = await app.request("/wp/twin-agent/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fx("turn.twinchat").request.body) });
    assert.equal(res.status, 401);
  });

  it("envelope sai ⇒ 400 invalid_envelope; key_id khác khoá gọi ⇒ 403; số của tenant khác ⇒ 404", async () => {
    assert.equal((await json(await post({ contract: "x" }))).code, "invalid_envelope");
    const res = await post(fx("turn.twinchat").request.body, 8);
    assert.equal(res.status, 403);
    assert.equal((await json(res)).code, "tenant_mismatch");
    const other = { ...fx("turn.twinchat").request.body, account_id: "100002" };
    assert.equal((await post(other)).status, 404);
  });

  it("SSE: tenant chưa có snapshot ⇒ khung error entitlement_denied rồi end (cùng cổng C-1 như Zalo)", async () => {
    const res = await post(fx("turn.twinchat").request.body);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const text = await res.text();
    assert.match(text, /event: error\ndata: \{[^\n]*"code":"entitlement_denied"/);
    assert.ok(text.trimEnd().endsWith("event: end\ndata: {}"), text.slice(-80));
  });

  it("BC-17: lượt web ghi đúng MỘT llm_usage purpose chat_web, channel web; request_id theo trace (Hub chống trùng)", async () => {
    const schema = await import("../../brain-core/entitlement/schema.js");
    const store = await import("../../brain-core/entitlement/store.js");
    const { s81Body } = await import("../../brain-core/s81-fixture.js");
    const accounts = await import("../../config/account-store.js");
    const web = await import("../../agent/web-turn.js");
    const db = await import("../../db/index.js");
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
    );
    const env = web.webTurnEnvelopeSchema.parse(fx("turn.twinchat").request.body);
    const fakeRun = (async () => ({
      text: "Tháng này 40 đơn.",
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, steps: 1, model: "openai/gpt-4o-mini", costUsd: 0.0004 },
      replyKind: "agent",
    })) as never;
    const out = await web.runWebTurn(env, (await accounts.getAccount("100001"))!, () => {}, { run: fakeRun });
    assert.ok(out.ok);
    const rows = await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'llm_usage'");
    assert.equal(rows.length, 1);
    const ev = JSON.parse(rows[0]!.payload) as Record<string, unknown>;
    assert.equal(ev.purpose, "chat_web");
    assert.equal(ev.channel, "web");
    // [2026-10-13 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B10 — lượt web có dòng agent_turns thật ⇒ request_id theo id lượt (không còn `web.<trace_id>`); trace_id giữ ở meta
    const turn = await db.getDb().get<{ id: number; meta: string }>("SELECT id, meta FROM agent_turns WHERE account_id = ? ORDER BY id DESC LIMIT 1", ["100001"]);
    assert.equal(ev.request_id, `zh-${KEY}-100001-${turn!.id}-0`);
    assert.equal((JSON.parse(turn!.meta) as { trace_id?: string }).trace_id, env.trace_id);
    assert.equal(ev.prompt_tokens, 120);
    await store.deleteSnapshot(KEY);
    store.resetSnapshotCache();
  });
});

describe("GET /wp/twin-agent/verticals (S89-B1)", () => {
  it("cell secret + key ⇒ 13 entries without instruction/domains; no secret ⇒ 401", async () => {
    const res = await app.request("/wp/twin-agent/verticals", { method: "GET", headers: hdr(KEY) });
    assert.equal(res.status, 200);
    const body = await json<{ contract: string; verticals: { id: string; roles: string[]; restricted_sources: boolean }[] }>(res);
    assert.equal(body.contract, "brain-vertical@1");
    assert.equal(body.verticals.length, 13);
    assert.deepEqual(body.verticals.find((v) => v.id === "woo_bizops")!.roles, ["owner", "staff"]);
    assert.equal(body.verticals.find((v) => v.id === "law")!.restricted_sources, true);
    assert.doesNotMatch(JSON.stringify(body), /thuvienphapluat|Chế độ PHÁP LUẬT/, "recipe stays in the cell");
    assert.equal((await app.request("/wp/twin-agent/verticals", { method: "GET" })).status, 401);
  });
});
