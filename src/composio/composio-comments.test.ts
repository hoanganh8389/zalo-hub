import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 round 3 — the cell reads the COMMENTS of a Composio-only Fanpage and drafts (or, when asked twice, sends) a PUBLIC reply under each.
 * Composio and the model are fakes; the turn, the idem claim, the draft → decide pair and the history are the real thing.
 */
// [2026-10-15 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B17

const KEY = 7731;
const PAGE = "409638961896174";
const POST = "409638961896174_111222333";
const ANSWER = "Dạ hộp 500g giá 199k ạ, bạn inbox shop để được tư vấn nhé!";
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

type Cm = { id: string; message: string; created_time: string; from?: { id: string; name?: string }; comment_count?: number };
let ctx: WpTestContext;
let modelCalls = 0;
const owners = new Map<string, string>();
let comments: Cm[] = [];
let refuseExpand = false;
let execLog: { slug: string; args: Record<string, unknown> }[] = [];
let seq = 0;
let caId = "";
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [{ id: "ac_f", is_composio_managed: true, status: "ENABLED", toolkit: { slug: "facebook" } }] });
  if (path === "/connected_accounts/link") {
    const id = `ca_cmt${++seq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "l", redirect_url: "https://connect.composio.dev/x", expires_at: "x", connected_account_id: id });
  }
  if (path === "/connected_accounts") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    return reply(200, { items: owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, toolkit: { slug: "facebook" } }] : [] });
  }
  if (path.startsWith("/tools/execute/")) {
    const slug = path.slice("/tools/execute/".length);
    if (owners.get(String(body.connected_account_id)) !== body.user_id) return reply(403, { error: { message: "not owned", code: 403, slug: "forbidden", status: 403 } });
    const args = (body.arguments ?? {}) as Record<string, unknown>;
    execLog.push({ slug, args });
    if (slug === "FACEBOOK_LIST_MANAGED_PAGES") return reply(200, { data: { data: [{ id: PAGE, name: "Page", tasks: ["MANAGE"] }] }, error: null, successful: true });
    if (slug === "FACEBOOK_GET_PAGE_CONVERSATIONS") return reply(200, { data: { data: [] }, error: null, successful: true });
    if (slug === "FACEBOOK_GET_PAGE_POSTS") {
      const expanded = String(args.fields ?? "").includes("comments.");
      if (expanded && refuseExpand) return reply(200, { data: {}, error: "Invalid field: comments.limit(10)", successful: false });
      return reply(200, { data: { data: [expanded ? { id: POST, message: "Bài mới", created_time: new Date().toISOString(), comments: { data: comments } } : { id: POST, created_time: new Date().toISOString() }] }, error: null, successful: true });
    }
    if (slug === "FACEBOOK_GET_COMMENTS") return reply(200, { data: { data: comments }, error: null, successful: true });
    if (slug === "FACEBOOK_CREATE_COMMENT") return reply(200, { data: { id: "999888777_555444" }, error: null, successful: true });
    return reply(200, { data: {}, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function call(method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(KEY), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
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
let n = 0;
const iso = (off: number) => new Date(Date.now() + off).toISOString();
const cm = (text: string, off = 1500, over: Partial<Cm> = {}): Cm => ({ id: `${555000 + ++n}_${777000 + n}`, message: text, created_time: iso(off), from: { id: "98765432", name: "Trần B" }, comment_count: 0, ...over });

let P: typeof import("./composio-poller.js");
let ST: typeof import("./composio-store.js");
const pollDeps = (): import("./composio-poller.js").PollDeps => ({
  runner: { turn: { resolveModel: (() => new MockLanguageModelV4({ doStream: async () => (modelCalls++, thanhKetQuaStream(answer(ANSWER))) })) as never }, debounceMs: 40, maxWaitMs: 400, typingEveryMs: 60_000 },
});
const drafts = async () => (await call("GET", "/actions?status=pending")).json.actions as { id: string; kind: string; context: string; text: string; target: string }[];
const commentCalls = () => execLog.filter((e) => e.slug === "FACEBOOK_GET_PAGE_POSTS" || e.slug === "FACEBOOK_GET_COMMENTS").length;
const lookNow = async () => {
  P.bizcityResetPollerState(); // the comments beat is spaced by a timer; a test wants a look NOW
  return P.bizcityPollTick(pollDeps());
};

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key", COMPOSIO_POLL: "on", COMPOSIO_COMMENTS: "draft", COMPOSIO_AUTO_SEND: "true" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
  P = await import("./composio-poller.js");
  ST = await import("./composio-store.js");
  await createTenantAccount(ctx.app, KEY, "Shop Hoa", "100001");
  const schema = await import("../brain-core/entitlement/schema.js");
  const store = await import("../brain-core/entitlement/store.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  const link = await call("POST", "/connect", { toolkit: "facebook", callback_url: "" });
  caId = String(link.json.connected_account_id);
  await call("POST", "/refresh", { connected_account_id: caId });
  assert.equal((await call("PUT", "/facebook/pages", { connected_account_id: caId, page_ids: [PAGE] })).status, 200);
});

beforeEach(async () => {
  modelCalls = 0;
  comments = [];
  refuseExpand = false;
  execLog = [];
  P.bizcityResetPollerState();
  const { getDb } = await import("../db/index.js");
  await getDb().run("DELETE FROM outbound_idempotency", []);
  await getDb().run("DELETE FROM composio_actions", []);
  await getDb().run("DELETE FROM channel_connections", []);
  await getDb().run("DELETE FROM messages WHERE account_id = ?", [`web-${KEY}`]);
  await call("PUT", `/pages/${PAGE}/auto`, { mode: "manual" });
  assert.equal((await call("PUT", `/pages/${PAGE}/auto`, { mode: "assisted" })).status, 200);
});

after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  P.stopComposioPoller();
  await ctx.close();
});

describe("PHASE-0.114 comments — the inbound body", () => {
  it("I1 a comment becomes the fb comment channel-inbound: thread <post>#<comment>, reply under THAT comment, a hidden commenter still works", async () => {
    const { bizcityFbCommentToInbound } = await import("./composio-comments.js");
    const b = bizcityFbCommentToInbound({ pageId: PAGE, postId: POST, commentId: "555_777", fromId: "98765432", fromName: "Trần B", text: "Giá hộp 500g bao nhiêu?", at: 1_700_000_000_000 }, KEY);
    assert.equal(b.contact.platform, "fb");
    assert.equal(b.channel.channel_ref, PAGE);
    assert.equal(b.thread_key, `${POST}#555_777`);
    assert.equal(b.platform_meta.kind, "comment");
    assert.equal(b.platform_meta.comment_parent, `${POST}#555_777`);
    assert.equal(b.platform_meta.window_24h_until, null);
    const hidden = bizcityFbCommentToInbound({ pageId: PAGE, postId: POST, commentId: "555_778", fromId: "", fromName: "", text: "x", at: 1 }, KEY);
    assert.match(hidden.contact.platform_uid, /^anon_[0-9a-f]{12}$/);
  });
});

describe("PHASE-0.114 comments — assisted: a public reply is a draft", () => {
  it("J1 comments that existed before the switch are never answered; a new top-level comment becomes a DRAFT under that comment; nothing is posted", async () => {
    comments = [cm("bình luận cũ", -60_000)];
    let t = await lookNow();
    assert.equal(t.accepted, 0, "history before the switch is never answered");
    assert.equal(modelCalls, 0);

    comments = [...comments, cm("Giá hộp 500g bao nhiêu vậy shop?")];
    t = await lookNow();
    assert.equal(t.accepted, 1);
    await waitFor(async () => (await drafts()).length === 1);
    const d = (await drafts())[0];
    assert.equal(d.kind, "facebook.reply_comment");
    assert.equal(d.context, "Giá hộp 500g bao nhiêu vậy shop?");
    assert.equal(d.text, ANSWER);
    assert.ok(d.target.startsWith("comment:"));
    assert.equal(execLog.filter((e) => e.slug === "FACEBOOK_CREATE_COMMENT").length, 0, "a draft posts nothing in public");
    const { getDb } = await import("../db/index.js");
    const h = await getDb().all<{ role: string }>("SELECT role FROM messages WHERE account_id = ? AND role = 'assistant'", [`web-${KEY}`]);
    assert.equal(h.length, 0, "a draft is not an answer: it stays out of the history");
  });

  it("J2 the same comment is never drafted twice (idem), even after a restart of the poller", async () => {
    await lookNow(); // starts the comment cursor
    comments = [cm("Còn hàng không shop?")];
    await lookNow();
    await waitFor(async () => (await drafts()).length === 1);
    await ST.bizcityRecordCommentPoll(KEY, PAGE, { cursor: iso(-60_000) }); // pretend the cursor never moved
    await lookNow();
    await sleep(300);
    assert.equal((await drafts()).length, 1);
    assert.equal(modelCalls, 1);
  });

  it("J3 never the Page's own comment, never a comment that already has a reply, never an empty one", async () => {
    await lookNow();
    comments = [cm("Cảm ơn bạn đã quan tâm", 1500, { from: { id: PAGE } }), cm("Đã có người trả lời rồi", 1600, { comment_count: 2 }), cm("   ", 1700)];
    const t = await lookNow();
    assert.equal(t.accepted, 0);
    await sleep(200);
    assert.equal(modelCalls, 0);
  });

  it("J4 Composio refuses the nested fields: the poller falls back to one call per post and still finds the comment", async () => {
    await lookNow();
    refuseExpand = true;
    comments = [cm("Cho mình hỏi giá nhé")];
    const t = await lookNow();
    assert.equal(t.accepted, 1);
    assert.ok(execLog.some((e) => e.slug === "FACEBOOK_GET_COMMENTS"), "fallback reads the post's comments directly");
    const get = execLog.find((e) => e.slug === "FACEBOOK_GET_COMMENTS");
    assert.equal(get?.args.filter, "toplevel");
    await waitFor(async () => (await drafts()).length === 1);
  });

  it("J5 at most 10 comments per look, oldest first; the cursor stops at the last one taken and the next look takes the rest", async () => {
    await lookNow();
    comments = Array.from({ length: 12 }, (_, i) => cm(`Câu hỏi số ${i + 1}`, 1000 + i * 10));
    let t = await lookNow();
    assert.equal(t.accepted, 10);
    await waitFor(async () => (await drafts()).length === 10, 8000);
    t = await lookNow();
    assert.equal(t.accepted, 2, "the remaining two are read on the next look");
    await waitFor(async () => (await drafts()).length === 12, 8000);
  });

  it("J6 comments are looked at on their own wider beat, not on every message beat", async () => {
    await lookNow();
    const first = commentCalls();
    assert.ok(first >= 1);
    await P.bizcityPollTick(pollDeps()); // the page timer says "not due yet" and the comment timer too
    assert.equal(commentCalls(), first, "no second comment read before COMPOSIO_COMMENTS_EVERY_S");
  });
});

describe("PHASE-0.114 comments — status", () => {
  it("K1 status tells the screen what comments do", async () => {
    const st = (await call("GET", "/status")).json;
    assert.equal(st.comments_mode, "draft");
  });
});
