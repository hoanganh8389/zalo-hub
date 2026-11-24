import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 round 3 — the PUBLIC reply. The cell posts under a comment only when the owner asked for it twice: the page is in `auto`
 * AND COMPOSIO_COMMENTS=send (AUTO_SEND on). A page in `assisted` still gets a draft in the same environment.
 */
// [2026-10-15 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B18

const KEY = 7732;
const PAGE = "509638961896174";
const POST = "509638961896174_111222333";
const ANSWER = "Dạ shop còn hàng ạ, bạn inbox shop nhé!";
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

let ctx: WpTestContext;
const owners = new Map<string, string>();
let comments: { id: string; message: string; created_time: string; from: { id: string }; comment_count: number }[] = [];
let posted: Record<string, unknown>[] = [];
let seq = 0;
let n = 0;
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fake(url: string, init: { method: string; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [{ id: "ac_f", is_composio_managed: true, status: "ENABLED", toolkit: { slug: "facebook" } }] });
  if (path === "/connected_accounts/link") {
    const id = `ca_snd${++seq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "l", redirect_url: "https://connect.composio.dev/x", expires_at: "x", connected_account_id: id });
  }
  if (path === "/connected_accounts") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    return reply(200, { items: owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, toolkit: { slug: "facebook" } }] : [] });
  }
  if (path.startsWith("/tools/execute/")) {
    const slug = path.slice("/tools/execute/".length);
    const args = (body.arguments ?? {}) as Record<string, unknown>;
    if (slug === "FACEBOOK_LIST_MANAGED_PAGES") return reply(200, { data: { data: [{ id: PAGE, name: "Page", tasks: ["MANAGE"] }] }, error: null, successful: true });
    if (slug === "FACEBOOK_GET_PAGE_POSTS") return reply(200, { data: { data: [{ id: POST, created_time: new Date().toISOString(), comments: { data: comments } }] }, error: null, successful: true });
    if (slug === "FACEBOOK_CREATE_COMMENT") {
      posted.push(args);
      return reply(200, { data: { id: "999888777_555444" }, error: null, successful: true });
    }
    return reply(200, { data: { data: [] }, error: null, successful: true });
  }
  return reply(404, {});
}

async function call(method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(KEY), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(20);
  }
  throw new Error("waitFor: hết giờ");
}
const cm = (text: string) => ({ id: `${666000 + ++n}_${888000 + n}`, message: text, created_time: new Date(Date.now() + 1500).toISOString(), from: { id: "98765432" }, comment_count: 0 });

let P: typeof import("./composio-poller.js");
const deps = (): import("./composio-poller.js").PollDeps => ({
  runner: { turn: { resolveModel: (() => new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream(answer(ANSWER)) })) as never }, debounceMs: 40, maxWaitMs: 400, typingEveryMs: 60_000 },
});
const look = async () => {
  P.bizcityResetPollerState();
  return P.bizcityPollTick(deps());
};
const setMode = (mode: string) => call("PUT", `/pages/${PAGE}/auto`, { mode });

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key", COMPOSIO_POLL: "on", COMPOSIO_COMMENTS: "send", COMPOSIO_AUTO_SEND: "true" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fake);
  P = await import("./composio-poller.js");
  await createTenantAccount(ctx.app, KEY, "Shop Hoa", "100001");
  const schema = await import("../brain-core/entitlement/schema.js");
  const store = await import("../brain-core/entitlement/store.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  const link = await call("POST", "/connect", { toolkit: "facebook", callback_url: "" });
  await call("POST", "/refresh", { connected_account_id: String(link.json.connected_account_id) });
  assert.equal((await call("PUT", "/facebook/pages", { connected_account_id: String(link.json.connected_account_id), page_ids: [PAGE] })).status, 200);
});
beforeEach(async () => {
  comments = [];
  posted = [];
  const { getDb } = await import("../db/index.js");
  await getDb().run("DELETE FROM outbound_idempotency", []);
  await getDb().run("DELETE FROM composio_actions", []);
  await getDb().run("DELETE FROM channel_connections", []);
  await getDb().run("DELETE FROM messages WHERE account_id = ?", [`web-${KEY}`]);
  await setMode("manual");
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  P.stopComposioPoller();
  await ctx.close();
});

describe("PHASE-0.114 public reply — asked twice", () => {
  it("M1 page in auto + COMMENTS=send: ONE public reply under the comment, recorded as sent by cell:auto, never posted twice", async () => {
    assert.equal((await setMode("auto")).status, 200);
    await look(); // starts the cursor
    const c = cm("Shop còn hàng không?");
    comments = [c];
    await look();
    await waitFor(() => posted.length === 1);
    assert.equal(posted[0].object_id, c.id, "the reply goes under THAT comment");
    assert.equal(posted[0].message, ANSWER);
    const sent = (await call("GET", "/actions?status=sent")).json.actions as { requested_by: string; kind: string }[];
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, "facebook.reply_comment");
    assert.equal(sent[0].requested_by, "cell:auto");
    await look();
    await sleep(300);
    assert.equal(posted.length, 1, "no second public reply to the same comment");
  });

  it("M2 the same environment, page in assisted: only a draft, nothing posted in public", async () => {
    assert.equal((await setMode("assisted")).status, 200);
    await look();
    comments = [cm("Giá bao nhiêu vậy?")];
    await look();
    await waitFor(async () => ((await call("GET", "/actions?status=pending")).json.actions as unknown[]).length === 1);
    await sleep(200);
    assert.equal(posted.length, 0);
  });
});
