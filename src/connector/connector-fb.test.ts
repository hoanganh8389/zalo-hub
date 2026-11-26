import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — Facebook cá nhân trong máy kết nối gọn (bridge giả, DB thật):
 * tin khách vào ⇒ message.received vào hàng chờ (một lần, phát lại ⇒ bỏ); tin vọng của lệnh Cake ⇒ bỏ; chủ gõ trên điện thoại ⇒ message.sent;
 * lệnh gửi ⇒ sendMessage tới đúng người (int64 nguyên vẹn) + origin cake + delivery.updated; cùng khoá ⇒ không gửi lần hai;
 * thao tác Zalo-only (thu hồi / danh bạ / tìm SĐT) ⇒ 400 operation_unsupported; đăng nhập qua HTTP (thân sai ⇒ 400, số Zalo ⇒ 409).
 */
let dataDir: string;
const KEY = "ckn_khoa_noi_kiem_thu_0123456789";
const SECRET = "bi-mat-khoa-noi-kiem-thu-0123456789-abcdef";
const FB_UID = "100089000000001";
const PEER = "100089000000777123"; // > 2^53: phải tới bridge nguyên vẹn
const sent: { method: string; params: unknown }[] = [];

let fb: typeof import("./fb.js");
let sink: typeof import("./cake-sink.js");
let accounts: typeof import("./accounts.js");
let server: typeof import("./server.js");
let outbox: typeof import("../hub-sink/outbox-store.js");
let fbId = "";
const pending = async () => (await outbox.listDueOutbox(new Date(Date.now() + 3_600_000).toISOString(), 200, ["bizcity_touch"])).map((r) => r.payload as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
const msg = (id: string, over: Record<string, unknown> = {}) => ({ type: "message", data: { id, threadId: PEER, threadType: 1, senderId: PEER, text: "Shop ơi còn size M?", timestampMs: Date.now(), ...over } });

before(async () => {
  dataDir = setupTestEnv({ CELL_ID: "zh-conn-fb", FB_PERSONAL_ENABLED: "true" });
  const { env } = await import("../config/env.js");
  env.FB_PERSONAL_ENABLED = true;
  fb = await import("./fb.js");
  sink = await import("./cake-sink.js");
  accounts = await import("./accounts.js");
  server = await import("./server.js");
  outbox = await import("../hub-sink/outbox-store.js");
  const acc = await accounts.addAccount("FB Shop", "facebook_personal");
  fbId = acc.id;
  const { updateAccount } = await import("../config/account-store.js");
  await updateAccount(fbId, { fbUid: FB_UID, enabled: true });
  const mgr = await import("../facebook/fb-account-manager.js");
  mgr.setFbManagerDeps({
    enabled: () => true,
    loadSession: () => ({ uid: FB_UID, cookies: { c_user: "1" }, savedAt: "" }),
    loadDevice: () => null,
    setStatus: async () => undefined,
    spawnBridge: () => ({
      pid: 1, start: async () => ({}), stop: async () => undefined, kill: () => undefined,
      call: async <T>(method: string, params?: unknown) => { if (method.startsWith("send")) { sent.push({ method, params }); return { messageId: `mid.${sent.length}`, deliveryStatus: "acknowledged" } as T; } return {} as T; },
    }),
  });
  await mgr.startFbAccount(fbId);
});
after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tin Facebook vào ⇒ touch", () => {
  it("khách nhắn ⇒ message.received một lần; bridge phát lại ⇒ bỏ; tin vọng của lệnh Cake ⇒ bỏ; chủ gõ trên điện thoại ⇒ message.sent", async () => {
    assert.equal(await fb.onFbEvent(fbId, msg("mid.in1")), "queued");
    assert.equal(await fb.onFbEvent(fbId, msg("mid.in1")), "duplicate");
    const { recordOutboundOrigin } = await import("../hub-sink/outbound-origin-registry.js");
    recordOutboundOrigin(fbId, "mid.out1", "cake");
    assert.equal(await fb.onFbEvent(fbId, msg("mid.out1", { senderId: FB_UID, text: "Dạ còn ạ" })), "skipped");
    assert.equal(await fb.onFbEvent(fbId, msg("mid.out2", { senderId: FB_UID, text: "chủ gõ" })), "queued");
    assert.equal(await fb.onFbEvent(fbId, { type: "reaction", data: {} }), "skipped");
    const mine = (await pending()).filter((p) => p.channel === "facebook_personal" && p.thread?.externalThreadId === PEER);
    assert.deepEqual(mine.map((p) => [p.type, p.docKey.split("|").pop()]), [["message.received", "mid.in1"], ["message.sent", "mid.out2"]]);
  });
});

describe("HTTP: Facebook trong máy kết nối", () => {
  const app = () => server.buildConnectorApp({ key: KEY, secret: SECRET });
  const post = (path: string, body: unknown) => {
    const raw = JSON.stringify(body);
    return app().request(path, { method: "POST", body: raw, headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, "x-bizcity-signature": sink.signBody(SECRET, raw) } });
  };
  const cmd = (o: Record<string, unknown>) => ({ contract: "bizcity_channel_command@1", operation: "message.send", idempotencyKey: "cake:9:send:1", channel: "facebook_personal", channelAccount: { cellRef: fbId, externalAccountId: FB_UID, kind: "personal" }, target: { externalThreadId: PEER }, content: { text: "Dạ còn ạ", attachments: [] }, options: {}, ...o });

  it("tạo nick Facebook; thân đăng nhập sai ⇒ 400 (không lộ issues); số Zalo gọi fb-login ⇒ 409", async () => {
    const made = (await (await post("/accounts", { label: "FB B", platform: "facebook_personal" })).json()) as { account: { id: string } };
    const list = (await (await app().request("/accounts", { headers: { authorization: `Bearer ${KEY}` } })).json()) as { accounts: { id: string; platform: string; running: boolean; fbUid: string | null }[] };
    assert.equal(list.accounts.find((a) => a.id === made.account.id)?.platform, "facebook_personal");
    assert.deepEqual(list.accounts.filter((a) => a.platform === "facebook_personal").map((a) => [a.id === fbId, a.running, a.fbUid]), [[true, true, FB_UID], [false, false, null]], "nick FB đang chạy ⇒ running (Cake connect_finish cần), nick mới ⇒ chưa");
    const bad = await post(`/accounts/${made.account.id}/fb-login`, { action: "start", identifier: "a@b.c" });
    assert.equal(bad.status, 400);
    assert.equal(JSON.stringify(await bad.json()).includes("a@b.c"), false);
    const zalo = await accounts.addAccount("Zalo");
    assert.equal((await post(`/accounts/${zalo.id}/fb-login`, { action: "cancel" })).status, 409);
    assert.equal((await post(`/accounts/nope/fb-login`, { action: "cancel" })).status, 404);
    assert.deepEqual(((await (await app().request(`/accounts/${made.account.id}/fb-login-status`, { headers: { authorization: `Bearer ${KEY}` } })).json()) as { login: unknown }).login, { status: "idle" });
  });

  it("lệnh gửi ⇒ 202, sendMessage đúng người (int64), origin cake, delivery.updated sent; cùng khoá ⇒ không gửi lần hai; tin vọng của chính lệnh ⇒ bỏ", async () => {
    sent.length = 0;
    assert.equal((await post("/channel/v1/commands", cmd({}))).status, 202);
    for (let i = 0; i < 100 && !sent.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.method, "sendMessage");
    assert.equal(typeof (sent[0]!.params as { threadId: unknown }).threadId, "bigint");
    for (let i = 0; i < 100 && !(await pending()).some((p) => p.type === "delivery.updated"); i++) await new Promise((r) => setTimeout(r, 10));
    const d = (await pending()).find((p) => p.type === "delivery.updated" && p.hints?.commandKey === "cake:9:send:1")!;
    assert.deepEqual(d.delivery, { status: "sent", externalMessageId: "mid.1" });
    const { takeOutboundOrigin } = await import("../hub-sink/outbound-origin-registry.js");
    assert.equal(takeOutboundOrigin(fbId, "mid.1"), "cake");
    assert.equal((await post("/channel/v1/commands", cmd({}))).status, 202);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(sent.length, 1, "cùng khoá ⇒ không gửi lại");
  });

  it("thao tác Zalo-only ⇒ 400 operation_unsupported; account.test ⇒ 202; nick chưa chạy ⇒ 409; thiếu thread ⇒ 400", async () => {
    for (const operation of ["message.revoke", "reaction.add", "directory.sync", "contact.find"]) {
      const r = await post("/channel/v1/commands", cmd({ operation, target: { externalThreadId: PEER, externalMessageId: "m1" }, options: { phone: "0909" } }));
      assert.equal(r.status, 400, operation);
      assert.equal(((await r.json()) as { error: { code: string } }).error.code, "operation_unsupported");
    }
    assert.equal((await post("/channel/v1/commands", cmd({ operation: "account.test" }))).status, 202);
    assert.equal((await post("/channel/v1/commands", cmd({ target: { externalThreadId: null } }))).status, 400);
    const other = (await accounts.addAccount("FB chưa đăng nhập", "facebook_personal")).id;
    assert.equal((await post("/channel/v1/commands", cmd({ channelAccount: { cellRef: other, externalAccountId: "x" } }))).status, 409);
  });
});
