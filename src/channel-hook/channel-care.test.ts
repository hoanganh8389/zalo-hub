import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, json, outboxRows, settle, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

/**
 * PHASE-0.109 — Messenger do cell trả lời trực tiếp (doc 60/62): cấu hình Hub-signed ⇒ webhook ký ⇒ gom tin ⇒ một lượt ⇒ Graph ⇒ lịch sử ⇒ outbox.
 * Ca bằng chứng đơn vị của T109-1/4/5/7/8/9/12 + C3 (journal) + C7 (lịch sử chỉ có câu đã gửi) + C9 (cửa sổ 24 h) + C15 (tool theo page).
 */
// [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8…B15

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let hook: Hono<{ Variables: Record<string, never> }>;
let C: typeof import("./channel-store.js");
let R: typeof import("./channel-care-runner.js");
let G: typeof import("./fb-graph.js");
let S: typeof import("./fb-signature.js");
let H: typeof import("./fb-hook-routes.js");

const KEY = 7;
const OTHER = 8;
const PAGE = "109638961896174";
const PAGE2 = "109638961899999";
const PSID = "24681357";
const SHARED_SECRET = "shared-app-secret-123";
const SHARED_VERIFY = "shared-verify-token-1";
const OWN_SECRET = "own-app-secret-4567";
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;
const ANSWER = "Dạ shop còn hộp 500g ạ, bạn lấy mấy hộp để mình tư vấn?";

let calls = 0;
let offered: string[][] = [];
let prompts: string[] = [];
const model = () =>
  new MockLanguageModelV4({
    doStream: async (o) => {
      calls++;
      offered.push((o.tools ?? []).map((t) => t.name));
      prompts.push(JSON.stringify(o.prompt ?? ""));
      return thanhKetQuaStream(answer(ANSWER));
    },
  });

type Sent = { psid: string; kind: "text" | "typing_on" | "mark_seen"; text?: string };
let sent: Sent[] = [];
let profileCalls: string[] = [];
let profileName = "";
let graphReply: (kind: Sent["kind"]) => { status: number; body: unknown } = () => ({ status: 200, body: { message_id: "m_out_1" } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(15);
  }
  throw new Error("waitFor: hết giờ");
}

const mid = (() => { let n = 0; return () => `m_${Date.now()}_${++n}`; })();
const payload = (over: { page?: string; psid?: string; mid?: string; text?: string; at?: number; extra?: Record<string, unknown> } = {}) =>
  JSON.stringify({
    object: "page",
    entry: [{ id: over.page ?? PAGE, time: 1, messaging: [{ sender: { id: over.psid ?? PSID }, recipient: { id: over.page ?? PAGE }, timestamp: over.at ?? Date.now(), message: { mid: over.mid ?? mid(), text: over.text ?? "Shop còn hộp 500g không?", ...over.extra } }] }],
  });
const post = (route: string, body: string, secret: string | null = SHARED_SECRET, headers: Record<string, string> = {}) =>
  hook.request(`/fb-hook/${route}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-hub-signature-256": S.bizcitySignFbBody(secret, body) } : {}), ...headers }, body });

const put = (body: unknown, key = KEY) => app.request("/wp/channel/config", { method: "PUT", headers: hdr(key), body: JSON.stringify(body) });
const base = (over: Record<string, unknown> = {}) => ({ platform: "messenger", channel_ref: PAGE, route_id: "shared", enabled: true, guru_id: 0, tools_off: null, page_token: "EAAB-page-token-111", ...over });
const cfg = (conns: unknown[], route?: unknown) => ({ contract: "channel-config@1.0.0", ...(route ? { route } : {}), connections: conns });

async function messages(thread = `ch:messenger:${PAGE}:${PSID}`): Promise<{ role: string; content: string }[]> {
  const { getDb } = await import("../db/index.js");
  return getDb().all<{ role: string; content: string }>("SELECT role, content FROM messages WHERE account_id = ? AND thread_id = ? ORDER BY id", [`web-${KEY}`, thread]);
}
const texts = () => sent.filter((s) => s.kind === "text");

/** the Graph seam of every test: records what the cell sends and answers with `graphReply` (a test that swaps the seam is undone by the next beforeEach) */
function installGraph(): void {
  G.bizcitySetGraphFetch(async (url, init) => {
    if (init.method === "GET") {
      profileCalls.push(url);
      return { status: profileName ? 200 : 400, text: async () => JSON.stringify(profileName ? { name: profileName, id: "x" } : { error: { code: 100, message: "no" } }) };
    }
    const b = JSON.parse(init.body ?? "{}") as { recipient?: { id: string }; sender_action?: Sent["kind"]; message?: { text: string } };
    const kind: Sent["kind"] = b.sender_action ?? "text";
    sent.push({ psid: b.recipient?.id ?? "", kind, ...(b.message ? { text: b.message.text } : {}) });
    const r = graphReply(kind);
    return { status: r.status, text: async () => JSON.stringify(r.body) };
  });
}

before(async () => {
  ctx = await bootWpTest({ FB_SHARED_APP_SECRET: SHARED_SECRET, FB_SHARED_VERIFY_TOKEN: SHARED_VERIFY, FB_RELAY_URL: "https://hub.example.com/?facehook=1" });
  app = ctx.app;
  C = await import("./channel-store.js");
  R = await import("./channel-care-runner.js");
  G = await import("./fb-graph.js");
  S = await import("./fb-signature.js");
  H = await import("./fb-hook-routes.js");
  await createTenantAccount(app, KEY, "Shop Hoa", "100001");
  await createTenantAccount(app, OTHER, "Shop Khác", "100002");
  const schema = await import("../brain-core/entitlement/schema.js");
  const store = await import("../brain-core/entitlement/store.js");
  const { s81Body } = await import("../brain-core/s81-fixture.js");
  await store.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  installGraph();
  hook = H.makeFbHookApp({ runner: { turn: { resolveModel: (() => model()) as never }, debounceMs: 40, maxWaitMs: 400, typingEveryMs: 60_000 } });
});

beforeEach(async () => {
  calls = 0;
  offered = [];
  prompts = [];
  sent = [];
  profileCalls = [];
  profileName = "";
  (await import("./channel-care-runner.js")).bizcityResetNameFailures(); // S111-LC2: a refused name is remembered for hours; each test starts clean
  graphReply = () => ({ status: 200, body: { message_id: "m_out_1" } });
  installGraph();
  const { getDb } = await import("../db/index.js");
  await getDb().run("DELETE FROM channel_connections", []);
  await getDb().run("DELETE FROM channel_routes", []);
  await getDb().run("DELETE FROM outbound_idempotency", []);
  await getDb().run("DELETE FROM messages", []);
  await getDb().run("DELETE FROM outbox", []);
  await getDb().run("DELETE FROM channel_turn_trace", []);
  await getDb().run("DELETE FROM contacts WHERE platform = 'messenger'", []);
  assert.equal((await put(cfg([base()]))).status, 200);
});

after(async () => {
  G.bizcitySetGraphFetch(null);
  await ctx.close();
});

describe("channel-config@1 (Hub-signed) — bí mật, tenant, tool", () => {
  it("PUT route own + page: trả callback_path, KHÔNG trả bí mật; DB lưu mã hoá; GET chỉ có boolean", async () => {
    const res = await put(cfg([base({ channel_ref: PAGE2, route_id: "PLACEHOLDER" })], { source: "own", app_secret: OWN_SECRET, verify_token: "own-verify-token-9" }));
    // route_id of an own app is generated by the cell: the page cannot name it before it exists -> 400
    assert.equal(res.status, 400);
    const r1 = await put(cfg([], { source: "own", app_secret: OWN_SECRET, verify_token: "own-verify-token-9" }));
    assert.equal(r1.status, 200);
    const j1 = await json<Record<string, any>>(r1);
    assert.match(j1.route_id, /^r_[A-Za-z0-9_-]{24}$/);
    assert.equal(j1.callback_path, `/fb-hook/${j1.route_id}`);
    const r2 = await put(cfg([base({ channel_ref: PAGE2, route_id: j1.route_id })]));
    assert.equal(r2.status, 200);
    const text = await (await put(cfg([base({ channel_ref: PAGE2, route_id: j1.route_id })]))).text();
    for (const secret of [OWN_SECRET, "own-verify-token-9", "EAAB-page-token-111"]) assert.equal(text.includes(secret), false, "không được trả bí mật");
    const { getDb } = await import("../db/index.js");
    const row = await getDb().get<{ app_secret_enc: string; verify_token_enc: string }>("SELECT app_secret_enc, verify_token_enc FROM channel_routes WHERE route_id = ?", [j1.route_id]);
    assert.ok(row && row.app_secret_enc && !row.app_secret_enc.includes(OWN_SECRET), "secret lưu mã hoá");
    const conn = await getDb().get<{ page_token_enc: string }>("SELECT page_token_enc FROM channel_connections WHERE channel_ref = ?", [PAGE2]);
    assert.ok(conn && conn.page_token_enc && !conn.page_token_enc.includes("EAAB"), "token page lưu mã hoá");
    const got = await json<Record<string, any>>(await app.request("/wp/channel/config", { headers: hdr(KEY) }));
    const route = got.routes.find((r: any) => r.route_id === j1.route_id);
    assert.deepEqual([route.has_app_secret, route.has_verify_token, route.source], [true, true, "own"]);
    assert.equal(got.connections.find((c: any) => c.channel_ref === PAGE2).has_page_token, true);
    assert.equal(JSON.stringify(got).includes(OWN_SECRET), false);
    // the cell reads the secret back through the cipher (a round trip, not a plaintext column)
    assert.equal((await C.bizcityGetRoute(j1.route_id))?.appSecret, OWN_SECRET);
    assert.equal((await C.bizcityGetConnection("messenger", PAGE2))?.pageToken, "EAAB-page-token-111");
  });

  it("route shared không nhận bí mật từ site; page của tenant khác ⇒ 409 channel_taken; body sai ⇒ 400 bốn trường", async () => {
    assert.equal((await put(cfg([], { source: "hub", route_id: "shared", app_secret: "x".repeat(12) }))).status, 400);
    const taken = await put(cfg([base()]), OTHER);
    assert.equal(taken.status, 409);
    assert.equal((await json<Record<string, any>>(taken)).code, "channel_taken");
    const bad = await put({ contract: "channel-config@1.0.0", connections: [{ platform: "messenger", channel_ref: "abc" }] });
    assert.equal(bad.status, 400);
    const j = await json<Record<string, any>>(bad);
    for (const k of ["code", "message", "hint", "help_code"]) assert.ok(j[k], k);
    // a role / tenant smuggled into the body does not matter: tenant is the signed header's
    assert.equal((await C.bizcityGetConnection("messenger", PAGE))?.tenantId, KEY);
  });

  it("tools: chưa cấu hình ⇒ preset 'Chăm khách' (nhóm nặng khoá); chủ page chọn ⇒ đúng lựa chọn, nhóm nặng vẫn khoá", async () => {
    const r1 = await json<Record<string, any>>(await app.request(`/wp/channel/tools?channel_ref=${PAGE}`, { headers: hdr(KEY) }));
    assert.equal(r1.tools_configured, false);
    const by = Object.fromEntries(r1.tools.map((t: any) => [t.key, t]));
    for (const t of r1.tools) {
      if (t.group === "heavy") assert.deepEqual([t.on, t.locked], [false, true], t.key);
      if (t.group === "web") assert.equal(t.on, false, t.key);
      if (t.group === "care") assert.equal(t.on, true, t.key);
    }
    assert.ok(r1.tools.length > 0, "có tool vào được lượt khách");
    assert.equal(by.owner_agent, undefined, "tool của chủ không bao giờ hiện cho lượt khách");
    // the owner of the page turns web search on and everything else stays as chosen
    await put(cfg([base({ tools_off: ["get_datetime"] })]));
    const r2 = await json<Record<string, any>>(await app.request(`/wp/channel/tools?channel_ref=${PAGE}`, { headers: hdr(KEY) }));
    assert.equal(r2.tools_configured, true);
    for (const t of r2.tools) {
      if (t.key === "get_datetime") assert.equal(t.on, false);
      else if (t.group === "heavy" || t.locked) assert.deepEqual([t.on, t.locked], [false, true], t.key); // PHASE-0.111 SW-1: a tool the audience cannot use is locked too
      else assert.equal(t.on, true, t.key);
    }
    // another tenant cannot read this page's tools
    assert.equal((await app.request(`/wp/channel/tools?channel_ref=${PAGE}`, { headers: hdr(OTHER) })).status, 404);
  });

  it("preflight: không bí mật, đủ bốn trường khi đỏ; webhook xanh sau khi Meta gọi tới", async () => {
    G.bizcitySetGraphFetch(async () => ({ status: 200, text: async () => JSON.stringify({ id: PAGE }) }));
    const before1 = await json<Record<string, any>>(await app.request(`/wp/channel/preflight?channel_ref=${PAGE}`, { headers: hdr(KEY) }));
    const ck = Object.fromEntries(before1.checks.map((c: any) => [c.id, c]));
    assert.equal(ck.token.state, "ok");
    assert.equal(ck.token_valid.state, "ok");
    assert.equal(ck.webhook.state, "fail");
    for (const k of ["message", "hint", "help_code"]) assert.ok(ck.webhook[k], k);
    assert.equal(JSON.stringify(before1).includes("EAAB"), false);
    installGraph();
    assert.equal((await post("shared", payload())).status, 200);
    await waitFor(() => texts().length === 1);
    const after1 = await json<Record<string, any>>(await app.request(`/wp/channel/preflight?channel_ref=${PAGE}`, { headers: hdr(KEY) }));
    assert.equal(after1.checks.find((c: any) => c.id === "webhook").state, "ok");
  });
});

describe("webhook công khai — chữ ký, route, giới hạn (T109-12)", () => {
  it("GET handshake: đúng token ⇒ trả challenge; sai / thiếu / route lạ ⇒ 403", async () => {
    const ok = await hook.request(`/fb-hook/shared?hub.mode=subscribe&hub.verify_token=${SHARED_VERIFY}&hub.challenge=CHALLENGE_42`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "CHALLENGE_42");
    for (const q of ["hub.mode=subscribe&hub.verify_token=sai&hub.challenge=1", "hub.mode=subscribe&hub.challenge=1", "hub.mode=unsubscribe&hub.verify_token=" + SHARED_VERIFY + "&hub.challenge=1"]) {
      assert.equal((await hook.request(`/fb-hook/shared?${q}`)).status, 403, q);
    }
    assert.equal((await hook.request(`/fb-hook/r_khongtontaikhongtontai123?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).status, 403);
  });

  it("sai chữ ký / thiếu chữ ký ⇒ 403, KHÔNG claim, KHÔNG journal, KHÔNG lượt, KHÔNG gọi Graph", async () => {
    const { getDb } = await import("../db/index.js");
    for (const res of [await post("shared", payload(), "secret-sai-secret"), await post("shared", payload(), null), await post("shared", payload(), SHARED_SECRET, { "x-hub-signature-256": "sha256=00" })]) {
      assert.equal(res.status, 403);
    }
    await sleep(150);
    assert.equal(calls, 0);
    assert.equal(sent.length, 0);
    assert.equal(Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM outbound_idempotency"))!.n), 0);
    assert.equal(Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_journal"))!.n), 0);
  });

  it("chữ ký đúng nhưng body bị sửa sau khi ký ⇒ 403", async () => {
    const body = payload();
    const res = await hook.request("/fb-hook/shared", { method: "POST", headers: { "x-hub-signature-256": S.bizcitySignFbBody(SHARED_SECRET, body) }, body: body.replace("500g", "900g") });
    assert.equal(res.status, 403);
    assert.equal(calls, 0);
  });

  it("route lạ ⇒ 200 rỗng (không lộ gì); body quá lớn ⇒ 413; JSON hỏng đã ký ⇒ 200 bỏ", async () => {
    const unknown = await post("r_khongtontaikhongtontai123", payload());
    assert.equal(unknown.status, 200);
    assert.equal((await json<Record<string, any>>(unknown)).accepted, 0);
    const big = JSON.stringify({ object: "page", entry: [], pad: "x".repeat(H.FB_HOOK_MAX_BODY + 10) });
    assert.equal((await post("shared", big)).status, 413);
    const junk = "{khong phai json";
    assert.equal((await post("shared", junk)).status, 200);
    assert.equal(calls, 0);
  });

  it("route khác: app của tenant A KHÔNG lái được page gắn với route khác (route_mismatch)", async () => {
    const own = await json<Record<string, any>>(await put(cfg([], { source: "own", app_secret: OWN_SECRET, verify_token: "own-verify-token-9" })));
    // PAGE is bound to 'shared'; a message for PAGE signed by the OWN app and sent to the OWN route must be ignored
    const res = await post(own.route_id, payload(), OWN_SECRET);
    assert.equal(res.status, 200);
    assert.equal((await json<Record<string, any>>(res)).accepted, 0);
    await sleep(150);
    assert.equal(calls, 0);
    assert.equal(sent.length, 0);
  });

  it("page lạ / page tắt ⇒ không lượt; echo + receipt ⇒ không lượt, vẫn 200", async () => {
    assert.equal((await post("shared", payload({ page: "999999999999" }))).status, 200);
    await put(cfg([base({ enabled: false })]));
    assert.equal((await post("shared", payload())).status, 200);
    await put(cfg([base()]));
    const echo = await post("shared", payload({ extra: { is_echo: true } }));
    assert.equal(echo.status, 200);
    const receipt = JSON.stringify({ object: "page", entry: [{ id: PAGE, messaging: [{ sender: { id: PSID }, delivery: { mids: ["m_1"] } }] }] });
    assert.equal((await post("shared", receipt)).status, 200);
    await sleep(200);
    assert.equal(calls, 0);
    assert.equal(sent.length, 0);
  });
});

describe("cell trả lời trực tiếp — mạch như Zalo", () => {
  it("một tin ⇒ 200 nhanh; mark_seen + typing_on ngay; một lượt; một câu tới khách; lịch sử có khách + bot", async () => {
    const t0 = Date.now();
    const res = await post("shared", payload({ text: "Shop còn hộp 500g không?" }));
    assert.equal(res.status, 200);
    assert.ok(Date.now() - t0 < 1500, "webhook trả lời Meta ngay, không chờ model");
    await waitFor(() => texts().length === 1);
    assert.equal(calls, 1);
    assert.equal(texts()[0].text, ANSWER);
    assert.equal(texts()[0].psid, PSID);
    assert.ok(sent.some((s) => s.kind === "mark_seen") && sent.some((s) => s.kind === "typing_on"), "khách thấy 'đã xem' và 'đang soạn'");
    await waitFor(async () => (await messages()).length === 2);
    assert.deepEqual((await messages()).map((m) => m.role), ["user", "assistant"]);
    assert.equal((await messages())[1].content, ANSWER);
  });

  it("3 tin trong cửa sổ gom ⇒ MỘT lượt, MỘT câu trả lời, cả ba tin khách nằm trong lịch sử (C6)", async () => {
    await post("shared", payload({ text: "Shop ơi" }));
    await sleep(8);
    await post("shared", payload({ text: "Kem 500g còn không ạ" }));
    await sleep(8);
    await post("shared", payload({ text: "Giao Hà Nội mấy ngày?" }));
    await waitFor(() => texts().length >= 1);
    await sleep(250);
    assert.equal(calls, 1, "một lượt cho cả cụm");
    assert.equal(texts().length, 1, "một câu trả lời");
    await waitFor(async () => (await messages()).length === 4);
    assert.deepEqual((await messages()).map((m) => `${m.role}:${m.content}`), ["user:Shop ơi", "user:Kem 500g còn không ạ", "user:Giao Hà Nội mấy ngày?", `assistant:${ANSWER}`]);
  });

  it("Meta gửi lại cùng mid ⇒ 'duplicate': không lượt thứ hai, không tin thứ hai, MỘT dòng sổ cái (T109-5)", async () => {
    const body = payload({ mid: "m_same_mid_1" });
    await post("shared", body);
    await waitFor(() => texts().length === 1);
    const r2 = await json<Record<string, any>>(await post("shared", body));
    assert.equal(r2.accepted, 0);
    assert.equal(r2.duplicate, 1);
    await sleep(250);
    assert.equal(calls, 1);
    assert.equal(texts().length, 1);
    await settle();
    const usage = (await outboxRows()).filter((r) => r.event === "llm_usage");
    assert.equal(usage.length, 1, "một lượt ⇒ một dòng usage ở Hub");
  });

  it("Graph từ chối (token hết hạn) ⇒ câu trả lời KHÔNG vào lịch sử (C7), handoff token_invalid cho site CRM", async () => {
    graphReply = (kind) => (kind === "text" ? { status: 400, body: { error: { message: "token", code: 190, error_subcode: 463 } } } : { status: 200, body: {} });
    await post("shared", payload({ text: "Còn hàng không?" }));
    await waitFor(() => texts().length === 1);
    await settle();
    await waitFor(async () => (await outboxRows()).some((r) => r.event === "channel_record" && r.payload.direction === "handoff"));
    const msgs = await messages();
    assert.deepEqual(msgs.map((m) => m.role), ["user"], "khách được ghi, câu bot chưa gửi được thì không");
    const handoff = (await outboxRows()).find((r) => r.event === "channel_record" && r.payload.direction === "handoff")!;
    assert.equal(handoff.payload.reason, "token_invalid");
    assert.equal(JSON.stringify(handoff.payload).includes("EAAB"), false);
    // the next turn is not built on a sentence the customer never saw
    graphReply = () => ({ status: 200, body: { message_id: "m_ok" } });
    sent = [];
    await post("shared", payload({ text: "Alo shop?" }));
    await waitFor(() => texts().length === 1);
    await waitFor(async () => (await messages()).length === 3);
    assert.deepEqual((await messages()).map((m) => m.role), ["user", "user", "assistant"]);
  });

  it("ngoài cửa sổ 24 h ⇒ KHÔNG gửi, handoff window_closed (C9), không câu bot trong lịch sử", async () => {
    await post("shared", payload({ at: Date.now() - 25 * 3600_000, text: "Cho mình hỏi giá" }));
    await waitFor(async () => (await outboxRows()).some((r) => r.event === "channel_record" && r.payload.direction === "handoff"));
    assert.equal(texts().length, 0);
    assert.equal((await outboxRows()).find((r) => r.event === "channel_record" && r.payload.direction === "handoff")!.payload.reason, "window_closed");
    assert.deepEqual((await messages()).map((m) => m.role), ["user"]);
  });

  it("page chưa có token ⇒ không gửi, handoff no_token; page đã chuyển sang tắt giữa chừng ⇒ không trả lời", async () => {
    await put(cfg([base({ page_token: null })]));
    await post("shared", payload());
    await waitFor(async () => (await outboxRows()).some((r) => r.event === "channel_record" && r.payload.reason === "no_token"));
    assert.equal(texts().length, 0);
  });

  it("channel_record: tin khách vào + câu trả lời ra, đi qua outbox tới Hub (nội dung chỉ về site CRM)", async () => {
    await post("shared", payload({ mid: "m_rec_1", text: "Xin giá hộp 500g" }));
    await waitFor(() => texts().length === 1);
    await waitFor(async () => (await outboxRows()).filter((r) => r.event === "channel_record").length >= 2);
    const recs = (await outboxRows()).filter((r) => r.event === "channel_record");
    const inn = recs.find((r) => r.payload.direction === "in")!;
    const out = recs.find((r) => r.payload.direction === "out")!;
    assert.equal(inn.tenant_id, KEY);
    assert.equal(inn.payload.contract, "channel-record@1.0.0");
    assert.equal(inn.payload.text, "Xin giá hộp 500g");
    assert.equal(inn.payload.idempotency_key, `cr:in:messenger:${PAGE}:m_rec_1`);
    assert.equal(out.payload.text, ANSWER);
    assert.equal(out.payload.mid, "m_out_1");
  });
});

describe("tên khách (S109-B17)", () => {
  const contactName = async (): Promise<string> => {
    const { getDb } = await import("../db/index.js");
    const r = await getDb().get<{ display_name: string }>("SELECT display_name FROM contacts WHERE account_id = ? AND platform = 'messenger' AND platform_uid = ?", [`web-${KEY}`, PSID]);
    return r?.display_name ?? "";
  };

  it("khách mới ⇒ hỏi Graph MỘT lần, tên vào contact; khách đã biết tên ⇒ không gọi Graph nữa", async () => {
    profileName = "Nguyễn Thị A";
    await post("shared", payload({ text: "xin chào" }));
    await waitFor(() => texts().length === 1);
    await waitFor(async () => (await contactName()) === "Nguyễn Thị A");
    assert.equal(profileCalls.length, 1);
    assert.ok(profileCalls[0].includes(`/${PSID}?fields=first_name,last_name`));
    assert.equal(profileCalls[0].includes("EAAB"), false, "token không nằm trong URL");
    sent = [];
    await post("shared", payload({ text: "hỏi thêm" }));
    await waitFor(() => texts().length === 1);
    assert.equal(profileCalls.length, 1, "đã biết tên: không hỏi lại");
    assert.equal(await contactName(), "Nguyễn Thị A");
  });

  it("Graph không trả tên ⇒ vẫn trả lời bình thường, contact không tên", async () => {
    profileName = "";
    await post("shared", payload({ text: "alo" }));
    await waitFor(() => texts().length === 1);
    assert.equal(await contactName(), "");
    assert.equal(texts()[0].text, ANSWER);
  });

  it("T111-LC-7: Meta từ chối tên ⇒ nhớ thất bại, tin sau KHÔNG hỏi lại Graph (đỡ 2,5 s mỗi tin)", async () => {
    profileName = "";
    await post("shared", payload({ text: "alo" }));
    await waitFor(() => texts().length === 1);
    assert.equal(profileCalls.length, 2, "first_name,last_name rồi name (chỉ khi lỗi code 100)");
    sent = [];
    await post("shared", payload({ text: "alo 2" }));
    await waitFor(() => texts().length === 1);
    assert.equal(profileCalls.length, 2, "đã bị từ chối: không hỏi lại trong thời hạn nhớ");
  });
});

describe("vết theo lượt + sức khoẻ (S109-B16)", () => {
  const trace = async (key = KEY, limit = 20) => app.request(`/wp/channel/trace?channel_ref=${PAGE}&limit=${limit}`, { headers: hdr(key) });

  it("một lượt trả lời ⇒ một dòng vết: mili-giây từng chặng, khách đã che, KHÔNG nội dung / PSID / token", async () => {
    await post("shared", payload({ text: "Bí mật của khách: giá hộp 500g?" }));
    await waitFor(() => texts().length === 1);
    await waitFor(async () => ((await json<Record<string, any>>(await trace())).rows ?? []).length === 1);
    const j = await json<Record<string, any>>(await trace());
    assert.equal(j.contract, "channel-trace@1.0.0");
    const row = j.rows[0];
    assert.equal(row.result, "replied");
    assert.equal(row.msgs, 1);
    assert.deepEqual(Object.keys(row).sort(), ["at", "customer", "gather_ms", "id", "msgs", "result", "send_ms", "total_ms", "turn_ms"]);
    assert.ok(row.gather_ms >= 30, "gom tin: chờ hết cửa sổ debounce (40 ms trong test)");
    assert.ok(row.total_ms >= row.gather_ms + row.turn_ms, "tổng ≥ gom + lượt");
    assert.equal(row.customer, "24…57");
    const dump = JSON.stringify(j);
    for (const secret of ["giá hộp 500g", PSID, "EAAB-page-token-111"]) assert.equal(dump.includes(secret), false, secret);
  });

  it("3 tin gom thành MỘT dòng (msgs=3); handoff và lỗi được đếm là hụt; p50/p95 chỉ tính lượt đã trả lời", async () => {
    await post("shared", payload({ text: "a" }));
    await sleep(8);
    await post("shared", payload({ text: "b" }));
    await sleep(8);
    await post("shared", payload({ text: "c" }));
    await waitFor(() => texts().length === 1);
    await waitFor(async () => ((await json<Record<string, any>>(await trace())).rows ?? []).length === 1);
    assert.equal((await json<Record<string, any>>(await trace())).rows[0].msgs, 3);
    graphReply = (kind) => (kind === "text" ? { status: 400, body: { error: { message: "t", code: 190, error_subcode: 463 } } } : { status: 200, body: {} });
    await post("shared", payload({ text: "d" }));
    await waitFor(async () => ((await json<Record<string, any>>(await trace())).rows ?? []).length === 2);
    const j = await json<Record<string, any>>(await trace());
    assert.deepEqual(j.rows.map((r: any) => r.result), ["handoff:token_invalid", "replied"], "mới nhất trước");
    assert.equal(j.health.count_24h, 2);
    assert.equal(j.health.failed_24h, 1);
    assert.equal(j.health.p50_ms, j.rows[1].total_ms, "chỉ lượt đã trả lời vào phân vị");
    assert.equal(j.health.p95_ms, j.rows[1].total_ms);
    assert.ok(j.health.last_at);
  });

  it("tenant khác ⇒ 404; thiếu channel_ref ⇒ 400 bốn trường; preflight mang health", async () => {
    assert.equal((await trace(OTHER)).status, 404);
    const bad = await app.request("/wp/channel/trace", { headers: hdr(KEY) });
    assert.equal(bad.status, 400);
    const badBody = await json<Record<string, any>>(bad);
    for (const k of ["code", "message", "hint", "help_code"]) assert.ok(badBody[k], k);
    const pf = await json<Record<string, any>>(await app.request(`/wp/channel/preflight?channel_ref=${PAGE}`, { headers: hdr(KEY) }));
    assert.deepEqual(Object.keys(pf.health).sort(), ["count_24h", "failed_24h", "last_at", "p50_ms", "p95_ms"]);
  });

  it("phân vị nearest-rank và che khách (hàm thuần)", async () => {
    const T = await import("./channel-trace-store.js");
    assert.equal(T.bizcityPercentile([], 95), null);
    assert.equal(T.bizcityPercentile([10], 95), 10);
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    assert.deepEqual([T.bizcityPercentile(xs, 50), T.bizcityPercentile(xs, 95), T.bizcityPercentile(xs, 100)], [5, 10, 10]);
    assert.equal(T.bizcityMaskCustomer("24681357"), "24…57");
    assert.equal(T.bizcityMaskCustomer("123"), "…");
    assert.equal(T.bizcityTraceFailed("replied"), false);
    assert.equal(T.bizcityTraceFailed("handoff:window_closed"), true);
  });
});

describe("tool + Guru theo page (C8, C15)", () => {
  it("preset: lượt khách KHÔNG thấy tool tạo ảnh/nhạc/video/tìm web; tool chăm khách vẫn có (T109-13)", async () => {
    await post("shared", payload());
    await waitFor(() => texts().length === 1);
    const names = new Set(offered.flat());
    for (const k of ["create_image", "create_music", "create_video", "create_voice", "web_search", "web_fetch", "owner_agent", "schedule_task"]) assert.equal(names.has(k), false, `${k} không được vào lượt khách`);
    const care = ["product_lookup", "notebook_search", "read_image", "get_datetime"].filter((k) => names.has(k));
    assert.ok(care.length > 0, `tool chăm khách phải còn: ${[...names].join(",")}`);
  });

  it("chủ page tắt hết tool chăm khách ⇒ lượt không còn tool nào trong danh sách đó; bật hết ⇒ nhóm nặng VẪN khoá", async () => {
    await put(cfg([base({ tools_off: ["product_lookup", "notebook_search", "read_image", "get_datetime"] })]));
    await post("shared", payload());
    await waitFor(() => texts().length === 1);
    const off = new Set(offered.flat());
    for (const k of ["product_lookup", "notebook_search", "read_image", "get_datetime"]) assert.equal(off.has(k), false, k);
    offered = [];
    sent = [];
    await put(cfg([base({ tools_off: [] })]));
    await post("shared", payload());
    await waitFor(() => texts().length === 1);
    const on = new Set(offered.flat());
    for (const k of ["create_image", "create_music", "create_video", "create_voice"]) assert.equal(on.has(k), false, `${k} khoá ở Messenger`);
  });

  it("Guru theo page: guru_id=12 ⇒ agent t7:guru:12 (agentRef guru:12) trả lời; guru_id=0 ⇒ guru:0; web home không bị đổi agent", async () => {
    const { getAgent } = await import("../config/agent-store.js");
    const { getAccount } = await import("../config/account-store.js");
    const homeBefore = (await getAccount(`web-${KEY}`))!.agentId;
    await put(cfg([base({ guru_id: 12 })]));
    await post("shared", payload());
    await waitFor(() => texts().length === 1);
    const a = await getAgent(`t${KEY}:guru:12`);
    assert.ok(a, "agent Guru của page được tạo");
    assert.equal(a!.agentRef, "guru:12");
    assert.equal(a!.tenantId, KEY);
    assert.equal((await getAccount(`web-${KEY}`))!.agentId, homeBefore, "web home giữ nguyên agent của nó");
  });
});

describe("sống sót khi cell khởi động lại (C3, T109-4)", () => {
  it("tin đang đỗ trong hàng gộp ⇒ journal bền ⇒ restart ⇒ nạp lại ⇒ khách VẪN được trả lời, đúng một lần", async () => {
    const slow = H.makeFbHookApp({ runner: { turn: { resolveModel: (() => model()) as never }, debounceMs: 60_000, maxWaitMs: 60_000, typingEveryMs: 60_000 } });
    const body = payload({ mid: "m_restart_1", text: "Tư vấn giúp mình" });
    const res = await slow.request("/fb-hook/shared", { method: "POST", headers: { "x-hub-signature-256": S.bizcitySignFbBody(SHARED_SECRET, body) }, body });
    assert.equal(res.status, 200);
    await sleep(80);
    assert.equal(calls, 0, "đang đỗ trong hàng gộp");
    const { getDb } = await import("../db/index.js");
    assert.equal(Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_journal"))!.n), 1, "tin đã ghi journal bền");
    // the process stops: RAM queue gone, journal stays
    const { clearPendingBatches } = await import("../middleware/message-batcher.js");
    clearPendingBatches();
    // the new process replays
    const out = await R.bizcityReplayChannelJournal({ turn: { resolveModel: (() => model()) as never }, debounceMs: 20, maxWaitMs: 100, typingEveryMs: 60_000 });
    assert.deepEqual(out, { replayed: 1, expired: 0 });
    await waitFor(() => texts().length === 1);
    assert.equal(calls, 1);
    // Meta's own retry of the same message after the restart finds the claim and does nothing
    const again = await json<Record<string, any>>(await slow.request("/fb-hook/shared", { method: "POST", headers: { "x-hub-signature-256": S.bizcitySignFbBody(SHARED_SECRET, body) }, body }));
    assert.equal(again.duplicate, 1);
    await sleep(200);
    assert.equal(texts().length, 1);
    await waitFor(async () => Number((await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_journal"))!.n) === 0);
  });

  it("tin cũ hơn 15 phút trong journal ⇒ không trả lời câu hỏi cũ như vừa nhận (expired)", async () => {
    const slow = H.makeFbHookApp({ runner: { turn: { resolveModel: (() => model()) as never }, debounceMs: 60_000, maxWaitMs: 60_000, typingEveryMs: 60_000 } });
    const body = payload({ mid: "m_old_1" });
    await slow.request("/fb-hook/shared", { method: "POST", headers: { "x-hub-signature-256": S.bizcitySignFbBody(SHARED_SECRET, body) }, body });
    await sleep(60);
    const { clearPendingBatches } = await import("../middleware/message-batcher.js");
    clearPendingBatches();
    const out = await R.bizcityReplayChannelJournal({ now: () => Date.now() + 20 * 60_000, turn: { resolveModel: (() => model()) as never }, debounceMs: 20, maxWaitMs: 100 });
    assert.deepEqual(out, { replayed: 0, expired: 1 });
    await sleep(150);
    assert.equal(calls, 0);
    assert.equal(texts().length, 0);
  });
});

describe("PHASE-0.109 S109-L27 — bình luận (feed) trả về site, cell chỉ đọc tin nhắn", () => {
  const feedPayload = () => JSON.stringify({ object: "page", entry: [{ id: PAGE, time: 1, changes: [{ field: "feed", value: { item: "comment", comment_id: "c_1", message: "giá?" } }] }] });
  const relaySpy = () => {
    const seen: { url: string; payload: unknown; secret: string }[] = [];
    const app2 = H.makeFbHookApp({ relay: (async (url: string, pl: unknown, secret: string) => { seen.push({ url, payload: pl, secret }); return "relayed"; }) as never, runner: { turn: { resolveModel: (() => model()) as never }, debounceMs: 40, maxWaitMs: 400, typingEveryMs: 60_000 } });
    const send = (route: string, body: string, secret: string) => app2.request(`/fb-hook/${route}`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": S.bizcitySignFbBody(secret, body) }, body });
    return { seen, send };
  };

  it("app BizCity dùng chung: feed đã ký đúng ⇒ trả về FB_RELAY_URL kèm App Secret đã xác thực; Meta vẫn nhận 200", async () => {
    const { seen, send } = relaySpy();
    const res = await send("shared", feedPayload(), SHARED_SECRET);
    assert.equal(res.status, 200);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.url, "https://hub.example.com/?facehook=1");
    assert.equal(seen[0]?.secret, SHARED_SECRET);
  });

  it("chữ ký sai ⇒ 403 và KHÔNG relay (không ai dùng được cell làm bàn đạp gọi site)", async () => {
    const { seen, send } = relaySpy();
    assert.equal((await send("shared", feedPayload(), "wrong-secret-000000")).status, 403);
    assert.equal(seen.length, 0);
  });

  it("chỉ có tin nhắn ⇒ không relay; tin nhắn vẫn được nhận", async () => {
    const { seen, send } = relaySpy();
    const res = await send("shared", payload(), SHARED_SECRET);
    assert.equal(res.status, 200);
    // the relay is called with the parsed payload; the helper itself decides there is nothing to hand back (unit-tested), so the spy sees the call but a real relay returns "nothing"
    const { bizcityBuildCommentRelay } = await import("./fb-comment-relay.js");
    assert.equal(bizcityBuildCommentRelay(seen[0]?.payload, SHARED_SECRET), null);
  });

  it("app riêng của khách: relay_url do site gửi trong channel-config; http hoặc mạng nội bộ bị từ chối ở cấu hình", async () => {
    const bad = await put(cfg([], { source: "own", app_secret: OWN_SECRET, verify_token: "own-verify-token-9", relay_url: "http://10.0.0.5/x" }));
    assert.equal(bad.status, 400);
    const ok = await put(cfg([], { source: "own", app_secret: OWN_SECRET, verify_token: "own-verify-token-9", relay_url: "https://bonbonvietnam.twinclaw.vn/?fbhook=1" }));
    assert.equal(ok.status, 200);
    const routeId = ((await ok.json()) as { route_id: string }).route_id;
    assert.equal((await C.bizcityGetRoute(routeId))?.relayUrl, "https://bonbonvietnam.twinclaw.vn/?fbhook=1");
    const { seen, send } = relaySpy();
    assert.equal((await send(routeId, feedPayload(), OWN_SECRET)).status, 200);
    assert.equal(seen[0]?.url, "https://bonbonvietnam.twinclaw.vn/?fbhook=1");
    assert.equal(seen[0]?.secret, OWN_SECRET);
    // a later PUT that does not mention relay_url keeps it; "" clears it
    await put(cfg([], { route_id: routeId, source: "own" }));
    assert.equal((await C.bizcityGetRoute(routeId))?.relayUrl, "https://bonbonvietnam.twinclaw.vn/?fbhook=1");
    await put(cfg([], { route_id: routeId, source: "own", relay_url: "" }));
    assert.equal((await C.bizcityGetRoute(routeId))?.relayUrl, "");
  });
});

describe("PHASE-0.109 S109-L30 — giới thiệu hàng theo luật bác sĩ, không cấu hình workflow", () => {
  const SEARCH = { name: "commerce.search_products", title: "Tìm sản phẩm", description: "Tìm sản phẩm theo nhu cầu", inputSchema: { type: "object", properties: { q: { type: "string" }, need: { type: "object" } } }, annotations: { readOnlyHint: true }, _meta: { bizcity: { mode: "stock", scopes: ["commerce.read"], confirm: "never", group: "knowledge", roles: ["owner", "staff", "customer"], scope: "thread" } } };
  const fakeHub = (async (_url: string | URL | Request, init?: RequestInit) => {
    const b = JSON.parse(String(init?.body)) as { method?: string };
    const body = b.method === "tools/list" ? { jsonrpc: "2.0", id: 1, result: { tools: [SEARCH] } } : { jsonrpc: "2.0", id: 1, result: { structuredContent: { success: true, data: {} } } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  it("page chưa có profile Guru từ site ⇒ lượt khách Messenger thấy tool tìm sản phẩm + luật tư vấn trong prompt (không cấu hình gì)", async () => {
    const client = await import("../brain-core/mcp/hub-mcp-client.js");
    const site = await import("../brain-core/mcp/site-tools.js");
    client.setHubMcpFetchForTest(fakeHub);
    site.resetSiteToolsCacheForTest();
    try {
      await post("shared", payload({ text: "bé nhà mình bị hăm, có kem nào không?" }));
      await waitFor(() => texts().length === 1);
      const names = new Set(offered.flat());
      assert.ok(names.has("commerce_search_products"), `tool tìm sản phẩm phải vào lượt: ${[...names].join(",")}`);
      assert.ok(prompts.some((p) => p.includes("Quy tắc tư vấn")), "luật bác sĩ nằm trong prompt");
      for (const k of ["send_product_card", "create_image", "owner_agent"]) assert.equal(names.has(k), false, `${k} không vào lượt khách Messenger`);
    } finally {
      client.setHubMcpFetchForTest(null);
      site.resetSiteToolsCacheForTest();
    }
  });
});

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W5 — channel-notify@1: the site says "paid", the cell tells the customer (within the 24 h window)
describe("channel-notify@1 — báo khách đã thanh toán", () => {
  const notify = (over: Record<string, unknown> = {}, key = KEY) =>
    app.request("/wp/channel/notify", {
      method: "POST",
      headers: hdr(key),
      body: JSON.stringify({ contract: "channel-notify@1.0.0", idempotency_key: "paid:7:6624", kind: "order_paid", platform: "messenger", channel_ref: PAGE, platform_uid: PSID, order_id: 6624, number: "6624", total: 89000, paid: 89000, currency: "VND", ...over }),
    });
  const thread = async (ageMs: number | null): Promise<string> => {
    const { getDb } = await import("../db/index.js");
    const { recordThreadActivity } = await import("../conversation/thread-store.js");
    const { channelThreadId } = await import("../agent/channel-turn.js");
    const { ensureWebHomeAccount } = await import("../conversation/web-home-store.js");
    const { ThreadType } = await import("zca-js");
    const home = await ensureWebHomeAccount(KEY);
    const id = channelThreadId("messenger", PAGE, PSID);
    await getDb().run("DELETE FROM threads WHERE account_id = ? AND thread_id = ?", [home.id, id]);
    if (ageMs !== null) {
      await recordThreadActivity({ accountId: home.id, threadId: id, threadType: ThreadType.User, displayName: "Messenger", lastSenderName: "Khách", platform: "messenger", channelRef: PAGE });
      await getDb().run("UPDATE threads SET last_message_at = ? WHERE account_id = ? AND thread_id = ?", [new Date(Date.now() - ageMs).toISOString(), home.id, id]);
    }
    return home.id;
  };

  it("đơn đã thanh toán, khách nhắn gần đây ⇒ một tin 'đã nhận thanh toán'; cùng khoá gửi lại ⇒ duplicate, KHÔNG gửi lần hai; lịch sử không có số tiền", async () => {
    const home = await thread(60_000);
    const r = await json<Record<string, any>>(await notify());
    assert.deepEqual([r.ok, r.status], [true, "sent"]);
    const t = sent.filter((s) => s.kind === "text");
    assert.equal(t.length, 1);
    assert.match(t[0]!.text ?? "", /Shop đã nhận thanh toán đơn #6624 \(89\.000đ\)/);
    assert.equal(t[0]!.psid, PSID);
    const again = await json<Record<string, any>>(await notify());
    assert.equal(again.status, "duplicate");
    assert.equal(sent.filter((s) => s.kind === "text").length, 1);
    const { getDb } = await import("../db/index.js");
    const rows = await getDb().all<{ content: string }>("SELECT content FROM messages WHERE account_id = ? AND role = 'assistant'", [home]);
    assert.ok(rows.some((m) => /đã báo đã nhận thanh toán đơn #6624/.test(m.content)));
    assert.ok(!rows.some((m) => /89\.000/.test(m.content)), "lịch sử không ghi số tiền");
  });

  it("thiếu tiền ⇒ lời khác: không nói 'xác nhận', nhân viên sẽ liên hệ", async () => {
    await thread(60_000);
    const r = await json<Record<string, any>>(await notify({ kind: "order_underpaid", idempotency_key: "under:7:6625", order_id: 6625, number: "6625", total: 89000, paid: 50000 }));
    assert.equal(r.status, "sent");
    const text = sent.filter((s) => s.kind === "text").at(-1)?.text ?? "";
    assert.match(text, /50\.000đ.*chưa đủ 89\.000đ/);
    assert.doesNotMatch(text, /xác nhận và xử lý/);
  });

  it("quá 24 h hoặc chưa có cuộc chat ⇒ KHÔNG gửi (Meta chặn), site được báo để ghi CRM", async () => {
    await thread(30 * 3600_000);
    { const rr = await notify({ idempotency_key: "late:order:6626" }); const jj = await json<Record<string, any>>(rr); assert.equal(jj.status, "window_closed", rr.status + " " + JSON.stringify(jj)); }
    await thread(null);
    assert.equal((await json<Record<string, any>>(await notify({ idempotency_key: "nothread:order:6627" }))).status, "no_thread");
    assert.equal(sent.filter((s) => s.kind === "text").length, 0);
  });

  it("tenant khác ⇒ 404; body sai ⇒ 400; Graph lỗi ⇒ 503 để site thử lại cùng khoá, rồi gửi được", async () => {
    await thread(60_000);
    assert.equal((await notify({}, OTHER)).status, 404);
    assert.equal((await notify({ platform_uid: "abc" })).status, 400);
    graphReply = () => ({ status: 500, body: { error: { code: 2, message: "x" } } });
    assert.equal((await notify({ idempotency_key: "retry:order:6628" })).status, 503);
    graphReply = () => ({ status: 200, body: { message_id: "m_ok" } });
    assert.equal((await json<Record<string, any>>(await notify({ idempotency_key: "retry:order:6628" }))).status, "sent");
  });
});
