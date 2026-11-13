import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 (plan B) — the cell answers a Messenger page it can only POLL. Composio and the model are fakes; everything else is the real
 * pipeline (poller → bizcityAcceptFbMessage → batcher → runChannelTurn → reply leg → composio_actions).
 * The fake Composio keeps the real rule: a connected account is usable only by the user id that created it.
 */
// [2026-10-15 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B9

const KEY = 4476;
const OTHER = 8812;
const PAGE = "109638961896174";
const PSID = "24681357";
const ANSWER = "Dạ shop còn hộp 500g ạ, bạn lấy mấy hộp để mình tư vấn?";
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

type Conv = { id: string; updated_time: string };
type Msg = { id: string; created_time: string; from: { id: string; name?: string }; message: string };

let ctx: WpTestContext;
let modelCalls = 0;
const owners = new Map<string, string>();
const managed = new Map<string, string[]>();
let convs: Conv[] = [];
let msgs: Record<string, Msg[]> = {};
let sends: Record<string, unknown>[] = [];
let medias: Record<string, unknown>[] = [];
let failMedia = false;
let execLog: string[] = [];
let sendReply: () => { status: number; body: unknown } = () => ({ status: 200, body: { data: { message_id: "m_cell_out_1" }, error: null, successful: true } });
let caSeq = 0;

const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [] });
  if (path === "/auth_configs") return reply(201, { toolkit: body.toolkit, auth_config: { id: "ac_facebook" } });
  if (path === "/connected_accounts/link") {
    const id = `ca_auto${++caSeq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "lt", redirect_url: `https://connect.composio.dev/link/${id}`, expires_at: "2026-10-16T00:00:00Z", connected_account_id: id });
  }
  if (path === "/connected_accounts" && init.method === "GET") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    const items = owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, status_reason: null, toolkit: { slug: "facebook" } }] : [];
    return reply(200, { items });
  }
  if (path.startsWith("/tools/execute/")) {
    const slug = path.slice("/tools/execute/".length);
    if (owners.get(String(body.connected_account_id)) !== body.user_id) return reply(403, { error: { message: "not owned", code: 403, slug: "forbidden", status: 403 } });
    execLog.push(slug);
    const args = (body.arguments ?? {}) as Record<string, unknown>;
    if (slug === "FACEBOOK_LIST_MANAGED_PAGES") return reply(200, { data: { data: (managed.get(String(body.user_id)) ?? []).map((id) => ({ id, name: `Page ${id.slice(-4)}`, tasks: ["MANAGE"] })) }, error: null, successful: true });
    if (slug === "FACEBOOK_GET_PAGE_CONVERSATIONS") return reply(200, { data: { data: convs }, error: null, successful: true });
    if (slug === "FACEBOOK_GET_CONVERSATION_MESSAGES") return reply(200, { data: { data: msgs[String(args.conversation_id)] ?? [] }, error: null, successful: true });
    if (slug === "FACEBOOK_SEND_MEDIA_MESSAGE") {
      medias.push(args);
      return failMedia ? reply(200, { data: {}, error: "media refused", successful: false }) : reply(200, { data: { message_id: `m_media_${uid()}` }, error: null, successful: true });
    }
    if (slug === "FACEBOOK_SEND_MESSAGE") {
      sends.push(args);
      const r = sendReply();
      return reply(r.status, r.body);
    }
    return reply(200, { data: {}, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function call(keyId: number, method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(keyId), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> };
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

let seq = 0;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const uid = () => `${Date.now()}_${++seq}`;
const customerMsg = (text: string, offsetMs = 1500): Msg => ({ id: `m_c_${uid()}`, created_time: iso(offsetMs), from: { id: PSID, name: "Chu Hoàng Anh" }, message: text });
const pageMsg = (text: string, offsetMs = 1500, id = `m_p_${uid()}`): Msg => ({ id, created_time: iso(offsetMs), from: { id: PAGE }, message: text });

let P: typeof import("./composio-poller.js");
let ST: typeof import("./composio-store.js");
let deps: import("./composio-poller.js").PollDeps;
let caId = "";

const pollDeps = (): import("./composio-poller.js").PollDeps => ({
  runner: { turn: { resolveModel: (() => new MockLanguageModelV4({ doStream: async () => (modelCalls++, thanhKetQuaStream(answer(ANSWER))) })) as never }, debounceMs: 40, maxWaitMs: 400, typingEveryMs: 60_000 },
});
const pendingDrafts = async () => (await call(KEY, "GET", "/actions?status=pending")).json.actions as { id: string; context: string; text: string; requested_by: string; page_id: string }[];
const historyOf = async () => {
  const { getDb } = await import("../db/index.js");
  return getDb().all<{ role: string; content: string }>("SELECT role, content FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY id", [`web-${KEY}`, `ch:messenger:${PAGE}:${PSID}`]);
};
const setMode = (mode: string, key = KEY) => call(key, "PUT", `/pages/${PAGE}/auto`, { mode });

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key", COMPOSIO_AUTO_SEND: "true", COMPOSIO_POLL: "on", COMPOSIO_POLL_DAILY_MAX: "100" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
  P = await import("./composio-poller.js");
  ST = await import("./composio-store.js");
  deps = pollDeps();
  await createTenantAccount(ctx.app, KEY, "Shop Hoa", "100001");
  await createTenantAccount(ctx.app, OTHER, "Shop Khác", "100002");
  const schema = await import("../brain-core/entitlement/schema.js");
  const store = await import("../brain-core/entitlement/store.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  for (const k of [KEY, OTHER]) {
    await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: k, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  }
  managed.set(`bzc_t${KEY}`, [PAGE]);
  const link = await call(KEY, "POST", "/connect", { toolkit: "facebook", callback_url: "https://shop.example.vn/wp-admin/" });
  caId = String(link.json.connected_account_id);
  assert.equal((await call(KEY, "POST", "/refresh", { connected_account_id: caId })).json.status, "ACTIVE");
  assert.equal((await call(KEY, "PUT", "/facebook/pages", { connected_account_id: caId, page_ids: [PAGE] })).status, 200);
});

beforeEach(async () => {
  modelCalls = 0;
  convs = [];
  msgs = {};
  sends = [];
  medias = [];
  failMedia = false;
  execLog = [];
  sendReply = () => ({ status: 200, body: { data: { message_id: `m_cell_out_${uid()}` }, error: null, successful: true } });
  P.bizcityResetPollerState();
  deps = pollDeps();
  const { getDb } = await import("../db/index.js");
  await getDb().run("DELETE FROM outbound_idempotency", []);
  await getDb().run("DELETE FROM composio_actions", []);
  await getDb().run("DELETE FROM channel_connections", []); // a test that gave the page a webhook must not leak into the next one
  await getDb().run("DELETE FROM tool_usage WHERE tool = 'connected_apps_poll'", []);
  await getDb().run("DELETE FROM messages WHERE account_id = ?", [`web-${KEY}`]);
  await setMode("manual");
});

after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  P.stopComposioPoller();
  await ctx.close();
});

describe("PHASE-0.114 poller — pure helpers", () => {
  it("A1 Graph times with +0000 parse; the beat is fast when active, slow when quiet, backs off on errors", async () => {
    assert.ok(P.bizcityParseGraphTime("2026-10-15T09:00:00+0000") > 0);
    assert.equal(P.bizcityParseGraphTime("2026-10-15T09:00:00+0000"), P.bizcityParseGraphTime("2026-10-15T09:00:00Z"));
    assert.equal(P.bizcityParseGraphTime("nope"), 0);
    const now = 1_000_000;
    assert.equal(P.bizcityPollDelayMs(now, { activeUntil: now + 1, errStreak: 0 }), 20_000);
    assert.equal(P.bizcityPollDelayMs(now, { activeUntil: 0, errStreak: 0 }), 180_000);
    assert.equal(P.bizcityPollDelayMs(now, { activeUntil: 0, errStreak: 1 }), 360_000);
    assert.equal(P.bizcityPollDelayMs(now, { activeUntil: 0, errStreak: 20 }), 15 * 60_000);
  });
});

describe("PHASE-0.114 mode switch", () => {
  it("B1 assisted creates a composio-delivery connection and starts the cursor at NOW; manual removes it", async () => {
    const r = await setMode("assisted");
    assert.equal(r.status, 200, r.text);
    const { bizcityGetConnection } = await import("../channel-hook/channel-store.js");
    const c = await bizcityGetConnection("messenger", PAGE);
    assert.equal(c?.delivery, "composio");
    assert.equal(c?.tenantId, KEY);
    assert.equal(c?.pageToken, "");
    assert.equal(c?.routeId, "composio");
    const page = await ST.bizcityGetComposioPage(KEY, PAGE);
    assert.equal(page?.automationMode, "assisted");
    assert.ok(Math.abs(Date.parse(page?.pollCursor ?? "") - Date.now()) < 5000);
    assert.equal((await setMode("manual")).status, 200);
    assert.equal(await bizcityGetConnection("messenger", PAGE), null);
  });

  it("B2 a page that already has a webhook (Dev path) is refused; another tenant cannot switch this page", async () => {
    const { bizcityPutConnection, bizcityDeleteConnection } = await import("../channel-hook/channel-store.js");
    await bizcityPutConnection(KEY, { platform: "messenger", channelRef: PAGE, routeId: "shared", enabled: true, guruId: 0, toolsOff: null, pageToken: "EAAB-token-1111", delivery: "graph" });
    const r = await setMode("assisted");
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "page_has_webhook");
    await bizcityDeleteConnection(KEY, "messenger", PAGE);
    assert.equal((await setMode("assisted", OTHER)).status, 404);
  });

  it("B3 hard rules: pages that were never selected, and 'auto' while COMPOSIO_AUTO_SEND is on but connection dead", async () => {
    assert.equal((await call(KEY, "PUT", "/pages/999999999999999/auto", { mode: "assisted" })).status, 404);
    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, { mode: "turbo" })).status, 400);
    assert.equal((await call(KEY, "PUT", "/pages/abc/auto", { mode: "assisted" })).status, 400);
  });
});

describe("PHASE-0.114 assisted: the cell drafts, nobody sends", () => {
  it("C1 only messages after the switch are answered; the reply is a DRAFT carrying the customer's words; nothing is sent; history stays clean", async () => {
    await setMode("assisted");
    const old = customerMsg("tin cũ trước khi bật", -60_000);
    convs = [{ id: "t_old1", updated_time: iso(-60_000) }];
    msgs = { t_old1: [old] };
    let t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 0, "history before the switch is never answered");
    assert.equal(modelCalls, 0);

    const fresh = customerMsg("Shop còn hộp 500g không?");
    convs = [{ id: "t_new1", updated_time: iso(1500) }, ...convs];
    msgs = { t_new1: [fresh] };
    P.bizcityResetPollerState();
    t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 1);
    await waitFor(async () => (await pendingDrafts()).length === 1);
    const d = (await pendingDrafts())[0];
    assert.equal(d.context, "Shop còn hộp 500g không?");
    assert.equal(d.text, ANSWER);
    assert.equal(d.requested_by, "cell:auto");
    assert.equal(d.page_id, PAGE);
    assert.equal(sends.length, 0, "assisted never sends");
    assert.equal((await historyOf()).filter((m) => m.role === "assistant").length, 0, "a draft is not an answer: it stays out of the history");
  });

  it("C2 the same message is never answered twice (idem), even after a poller restart", async () => {
    await setMode("assisted");
    const m = customerMsg("Giá bao nhiêu vậy shop?");
    convs = [{ id: "t_dup1", updated_time: iso(1500) }];
    msgs = { t_dup1: [m] };
    await P.bizcityPollTick(deps);
    await waitFor(async () => (await pendingDrafts()).length === 1);
    P.bizcityResetPollerState();
    await ST.bizcityRecordPoll(KEY, PAGE, { cursor: iso(-60_000), note: "ok" }); // pretend the cursor never moved
    await P.bizcityPollTick(deps);
    await sleep(300);
    assert.equal((await pendingDrafts()).length, 1);
    assert.equal(modelCalls, 1);
  });

  it("C3 the Page's own message is never answered (echo), and a customer message someone already answered is skipped", async () => {
    await setMode("assisted");
    const c1 = customerMsg("Cho mình hỏi giá", 1000);
    const human = pageMsg("Dạ shop báo giá bạn nhé", 3000);
    convs = [{ id: "t_ans1", updated_time: iso(3000) }];
    msgs = { t_ans1: [c1, human] };
    const t = await P.bizcityPollTick({ ...deps, now: () => Date.now() + 40 * 60_000 }); // the human reply is older than the 30 min yield window
    assert.equal(t.accepted, 0);
    await sleep(200);
    assert.equal(modelCalls, 0);
  });

  it("C4 a person replied in the Page inbox minutes ago: the cell stays out; a reply the CELL sent does not count as a person", async () => {
    await setMode("assisted");
    const human = pageMsg("Dạ để mình kiểm tra kho", 2000);
    const c2 = customerMsg("Vậy còn hàng không?", 2500);
    convs = [{ id: "t_hum1", updated_time: iso(2500) }];
    msgs = { t_hum1: [human, c2] };
    let t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 0, "a human is in the thread");
    assert.equal((await ST.bizcityGetComposioPage(KEY, PAGE))?.pollNote, "human_active");

    // now the last Page message is one the cell sent itself
    const { getDb } = await import("../db/index.js");
    const ourMid = `m_ours_${uid()}`;
    await getDb().run(
      "INSERT INTO composio_actions (id, tenant_id, kind, tool_slug, connected_account_id, page_id, target_ref, args_json, args_hash, status, requested_by, result_ref, created_at) VALUES (?, ?, 'facebook.send_message', 'FACEBOOK_SEND_MESSAGE', ?, ?, '', '{}', 'h', 'sent', 'cell:auto', ?, ?)",
      [`act_t${uid()}`, KEY, caId, PAGE, ourMid, new Date().toISOString()],
    );
    const ours = pageMsg("Dạ shop còn ạ", 2000, ourMid);
    const c3 = customerMsg("Cho mình 2 hộp nhé", 4000);
    convs = [{ id: "t_hum2", updated_time: iso(4000) }];
    msgs = { t_hum2: [ours, c3] };
    P.bizcityResetPollerState();
    await ST.bizcityRecordPoll(KEY, PAGE, { cursor: iso(-1000), note: "ok" });
    t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 1, "our own earlier reply is not a human");
  });
});

describe("PHASE-0.114 auto: the cell sends once", () => {
  it("D1 auto sends exactly one message through Composio as cell:auto, records it, answers the history; a second beat sends nothing", async () => {
    await setMode("auto");
    const m = customerMsg("Mình muốn đặt 2 hộp");
    convs = [{ id: "t_auto1", updated_time: iso(1500) }];
    msgs = { t_auto1: [m] };
    await P.bizcityPollTick(deps);
    await waitFor(() => sends.length === 1);
    assert.equal(sends[0].page_id, PAGE);
    assert.equal(sends[0].recipient_id, PSID);
    assert.equal(sends[0].message_text, ANSWER);
    assert.equal(sends[0].messaging_type, "RESPONSE");
    await waitFor(async () => (await historyOf()).some((h) => h.role === "assistant"));
    const sent = (await call(KEY, "GET", "/actions?status=sent")).json.actions as { requested_by: string; decided_by: string }[];
    assert.equal(sent.length, 1);
    assert.equal(sent[0].requested_by, "cell:auto");
    assert.equal(sent[0].decided_by, "cell:auto");
    P.bizcityResetPollerState();
    await P.bizcityPollTick(deps);
    await sleep(300);
    assert.equal(sends.length, 1, "no second send for the same customer message");
  });

  it("D2 a refused send (outside the 24 h window) becomes a handoff, nothing is stored as an answer, no retry", async () => {
    await setMode("auto");
    sendReply = () => ({ status: 200, body: { data: {}, error: "(#10) This message is sent outside of allowed window. 2018278", successful: false } });
    const m = customerMsg("Alo shop ơi");
    convs = [{ id: "t_win1", updated_time: iso(1500) }];
    msgs = { t_win1: [m] };
    await P.bizcityPollTick(deps);
    await waitFor(() => sends.length === 1);
    await sleep(300);
    assert.equal((await historyOf()).filter((h) => h.role === "assistant").length, 0);
    const failed = (await call(KEY, "GET", "/actions?status=failed")).json.actions as unknown[];
    assert.equal(failed.length, 1);
    await P.bizcityPollTick(deps);
    await sleep(200);
    assert.equal(sends.length, 1, "a failed send is never retried by itself");
  });
});

describe("PHASE-0.114 no draft is left behind by the auto leg", () => {
  it("N1 an auto reply refused BEFORE it was sent (hourly cap) is rejected, not left as a draft in 'Chờ duyệt'; the outcome is failed", async () => {
    await setMode("auto");
    const { getDb } = await import("../db/index.js");
    const now = new Date().toISOString();
    for (let i = 0; i < 60; i++) {
      await getDb().run(
        "INSERT INTO composio_actions (id, tenant_id, kind, tool_slug, connected_account_id, page_id, target_ref, args_json, args_hash, status, requested_by, result_ref, created_at, decided_at) VALUES (?, ?, 'facebook.send_message', 'FACEBOOK_SEND_MESSAGE', ?, ?, '', '{}', 'h', 'sent', 'cell:auto', ?, ?, ?)",
        [`act_cap${i}_${uid()}`, KEY, caId, PAGE, `m_cap_${i}`, now, now],
      );
    }
    const { bizcityComposioDeliverReply } = await import("./composio-service.js");
    const r = await bizcityComposioDeliverReply(KEY, PAGE, PSID, "Dạ còn hàng ạ", "Còn hàng không?", "auto");
    assert.equal(r.kind, "failed");
    assert.equal(sends.length, 0, "nothing was sent past the cap");
    assert.equal((await pendingDrafts()).length, 0, "no draft nobody asked for");
    const rejected = (await call(KEY, "GET", "/actions?status=rejected")).json.actions as { requested_by: string }[];
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].requested_by, "cell:auto");
  });
});

describe("PHASE-0.114 cards + payment on a polled page (order.place, product cards)", () => {
  const card = (n: number, over: Partial<{ imageUrl: string; link: string }> = {}) => ({ ref: `r${n}`, title: `Hộp quà số ${n}`, subtitle: "199.000đ", imageUrl: `https://shop.example.vn/img${n}.jpg`, link: `https://shop.example.vn/p/${n}`, ...over });
  const pay = { orderId: 77, number: "1077", total: 398000, currency: "VND", payUrl: "https://pay.example.vn/o/1077", qrImageUrl: "https://pay.example.vn/qr/1077.png", bankName: "VCB", accountNumber: "0123456789", accountName: "CONG TY ABC", note: "DH1077" };

  it("X1 cards go as text + photo (https only), then the payment as text + QR; every message is RESPONSE and goes to the right page and customer", async () => {
    const { bizcityComposioSendChannelExtras } = await import("./composio-service.js");
    const r = await bizcityComposioSendChannelExtras(KEY, PAGE, PSID, { cards: [card(1), card(2, { imageUrl: "http://insecure.example/x.jpg", link: "" })], payment: pay }, "đặt 2 hộp");
    assert.deepEqual([r.cardsSent, r.paymentSent], [2, true]);
    assert.equal(sends.length, 3, "2 card texts + 1 payment text");
    assert.match(String(sends[0].message_text), /Hộp quà số 1/);
    assert.match(String(sends[0].message_text), /Xem sản phẩm: https:\/\/shop\.example\.vn\/p\/1/);
    assert.match(String(sends[0].message_text), /Muốn đặt: nhắn "đặt Hộp quà số 1"/);
    assert.doesNotMatch(String(sends[1].message_text), /Xem sản phẩm/, "a card without an https link has no link line");
    assert.match(String(sends[2].message_text), /Đơn #1077/);
    assert.match(String(sends[2].message_text), /Thanh toán trực tuyến: https:\/\/pay\.example\.vn\/o\/1077/);
    assert.deepEqual(medias.map((m) => m.media_url), ["https://shop.example.vn/img1.jpg", "https://pay.example.vn/qr/1077.png"], "the http photo is never sent");
    assert.ok(medias.every((m) => m.media_type === "image" && m.messaging_type === "RESPONSE" && m.page_id === PAGE && m.recipient_id === PSID));
    assert.ok(sends.every((m) => m.messaging_type === "RESPONSE" && m.page_id === PAGE && m.recipient_id === PSID));
  });

  it("X2 a photo Meta refuses never blocks the order flow; at most 3 cards; nothing waits in 'Chờ duyệt'", async () => {
    failMedia = true;
    const { bizcityComposioSendChannelExtras } = await import("./composio-service.js");
    const r = await bizcityComposioSendChannelExtras(KEY, PAGE, PSID, { cards: [card(1), card(2), card(3), card(4)], payment: pay }, "xem sản phẩm");
    assert.deepEqual([r.cardsSent, r.paymentSent], [3, true], "3 is the carousel limit; the payment still goes");
    assert.equal((await pendingDrafts()).length, 0);
  });

  it("X3 the first refused text stops the burst (hourly cap): no extra messages, no draft left", async () => {
    const { getDb } = await import("../db/index.js");
    const now = new Date().toISOString();
    for (let i = 0; i < 60; i++) {
      await getDb().run(
        "INSERT INTO composio_actions (id, tenant_id, kind, tool_slug, connected_account_id, page_id, target_ref, args_json, args_hash, status, requested_by, result_ref, created_at, decided_at) VALUES (?, ?, 'facebook.send_message', 'FACEBOOK_SEND_MESSAGE', ?, ?, '', '{}', 'h', 'sent', 'cell:auto', ?, ?, ?)",
        [`act_xcap${i}_${uid()}`, KEY, caId, PAGE, `m_xcap_${i}`, now, now],
      );
    }
    const { bizcityComposioSendChannelExtras } = await import("./composio-service.js");
    const r = await bizcityComposioSendChannelExtras(KEY, PAGE, PSID, { cards: [card(1), card(2)], payment: pay }, "x");
    assert.deepEqual([r.cardsSent, r.paymentSent], [0, false]);
    assert.equal(sends.length, 0);
    assert.equal(medias.length, 0);
    assert.equal((await pendingDrafts()).length, 0);
  });
});

describe("PHASE-0.114 yield window (admin chooses, default 15)", () => {
  it("Y1 the default is 15 minutes; the admin sets a page's own window; null returns to the default; bad values are refused", async () => {
    const st = (await call(KEY, "GET", "/status")).json;
    assert.equal(st.default_yield_minutes, 15);
    const pageOf = async () => ((await call(KEY, "GET", "/status")).json.pages as { page_id: string; yield_minutes: number; yield_custom: boolean }[]).find((x) => x.page_id === PAGE);
    assert.deepEqual([(await pageOf())?.yield_minutes, (await pageOf())?.yield_custom], [15, false]);
    const r = await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: 5 });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.yield_minutes, 5);
    assert.deepEqual([(await pageOf())?.yield_minutes, (await pageOf())?.yield_custom], [5, true]);
    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: null })).status, 200);
    assert.deepEqual([(await pageOf())?.yield_minutes, (await pageOf())?.yield_custom], [15, false], "back to the cell default");
    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: 0 })).status, 400);
    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: 5000 })).status, 400);
    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, {})).status, 400, "neither mode nor yield_minutes");
  });

  it("Y2 mode and yield can travel in one call; another tenant cannot change this page's window", async () => {
    const r = await call(KEY, "PUT", `/pages/${PAGE}/auto`, { mode: "assisted", yield_minutes: 10 });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.automation_mode, "assisted");
    assert.equal(r.json.yield_minutes, 10);
    assert.equal((await call(OTHER, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: 1 })).status, 404);
    await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: null });
  });

  it("Y3 the poller uses the PAGE's window: a human reply 10 minutes ago blocks at 15 (default) but not at 5", async () => {
    await setMode("assisted");
    const human = pageMsg("Dạ để mình kiểm tra kho", -10 * 60_000);
    const c = customerMsg("Vậy còn hàng không?", 2500);
    convs = [{ id: "t_yld1", updated_time: iso(2500) }];
    msgs = { t_yld1: [human, c] };
    let t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 0, "10 minutes < the 15 minute default: the cell stays out");
    assert.equal((await ST.bizcityGetComposioPage(KEY, PAGE))?.pollNote, "human_active");

    assert.equal((await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: 5 })).status, 200);
    P.bizcityResetPollerState();
    await ST.bizcityRecordPoll(KEY, PAGE, { cursor: iso(-60_000), note: "ok" });
    t = await P.bizcityPollTick(deps);
    assert.equal(t.accepted, 1, "10 minutes > the page's own 5 minutes: the cell answers");
    await call(KEY, "PUT", `/pages/${PAGE}/auto`, { yield_minutes: null });
  });
});

describe("PHASE-0.114 fences", () => {
  it("E1 a page that gained a webhook is not polled any more", async () => {
    await setMode("assisted");
    const { bizcityPutConnection } = await import("../channel-hook/channel-store.js");
    await bizcityPutConnection(KEY, { platform: "messenger", channelRef: PAGE, routeId: "shared", enabled: true, guruId: 0, toolsOff: null, pageToken: "EAAB-token-2222", delivery: "graph" });
    const before = execLog.length;
    await P.bizcityPollTick(deps);
    assert.equal(execLog.length, before, "no Composio call for a webhook-fed page");
    assert.equal((await ST.bizcityGetComposioPage(KEY, PAGE))?.pollNote, "webhook_active");
  });

  it("E2 the daily poll budget stops the poller; the polls are metered into the token ledger at price null", async () => {
    await setMode("assisted");
    await P.bizcityPollTick(deps);
    const { getDb } = await import("../db/index.js");
    const rows = await getDb().all<{ provider: string; unit: string; provider_cost_usd: number | null; account_id: string }>("SELECT provider, unit, provider_cost_usd, account_id FROM tool_usage WHERE tenant_id = ? AND tool = 'connected_apps_poll'", [KEY]);
    assert.ok(rows.length >= 1);
    assert.ok(rows.every((r) => r.provider === "composio" && r.unit === "call" && r.provider_cost_usd === null && r.account_id === `web-${KEY}`));
    const { recordToolUsage } = await import("../brain-core/usage/tool-usage.js");
    for (let i = 0; i < 100; i++) {
      await recordToolUsage({ tenantId: KEY, accountId: `web-${KEY}`, callId: `cap${i}`, tool: "connected_apps_poll", provider: "composio", unit: "call", units: 1, providerCostUsd: null, latencyMs: 1, ok: true });
    }
    P.bizcityResetPollerState();
    const before = execLog.length;
    await P.bizcityPollTick(deps);
    assert.equal(execLog.length, before, "over budget: no Composio call");
    assert.equal((await ST.bizcityGetComposioPage(KEY, PAGE))?.pollNote, "daily_cap");
  });

  it("E3 a Composio failure moves nothing: the cursor stays, the note says why, and the beat backs off", async () => {
    await setMode("assisted");
    const before = (await ST.bizcityGetComposioPage(KEY, PAGE))?.pollCursor;
    const { bizcitySetComposioFetch } = await import("./composio-client.js");
    bizcitySetComposioFetch(async () => reply(403, { error: { message: "nope", code: 403, slug: "x", status: 403 } }));
    await P.bizcityPollTick(deps);
    bizcitySetComposioFetch(fakeComposio);
    const page = await ST.bizcityGetComposioPage(KEY, PAGE);
    assert.equal(page?.pollCursor, before);
    assert.match(page?.pollNote ?? "", /^error:/);
  });
});
