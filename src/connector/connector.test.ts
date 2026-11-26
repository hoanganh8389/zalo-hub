import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — máy kết nối gọn cho Open CRM Tự cài:
 * tin Zalo vào ⇒ touch vào outbox ⇒ gửi thẳng Cake (Bearer khoá nối + HMAC, Idempotency-Key = docKey|version); Cake 5xx ⇒ thử lại, 4xx ⇒ dead;
 * HTTP chỉ nhận khoá nối + chữ ký đúng; lệnh gửi ⇒ Zalo đúng người nhận ⇒ delivery.updated; cùng khoá ⇒ không gửi lần hai; tin vọng của lệnh Cake không phát lại.
 */
let dataDir: string;
type Calls = { op: string; args: unknown[] }[];
const KEY = "ckn_khoa_noi_kiem_thu_0123456789";
const SECRET = "bi-mat-khoa-noi-kiem-thu-0123456789-abcdef";

let sink: typeof import("./cake-sink.js");
let accounts: typeof import("./accounts.js");
let server: typeof import("./server.js");
let ops: typeof import("../channel/command-ops.js");
let outbox: typeof import("../hub-sink/outbox-store.js");

const fakeApi = (calls: Calls, uid = "7350219485123001001") => ({
  getOwnId: () => uid,
  listener: { on: () => undefined, onConnected: () => undefined, onClosed: () => undefined, start: () => undefined, stop: () => undefined },
  sendMessage: async (...args: unknown[]) => { calls.push({ op: "sendMessage", args }); return { message: { msgId: "m-7" } }; },
  getAllGroups: async () => ({ gridVerMap: {} }),
});
const pending = async () => (await outbox.listDueOutbox(new Date(Date.now() + 3_600_000).toISOString(), 200, ["bizcity_touch"])).map((r) => r.payload as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any

before(async () => {
  dataDir = setupTestEnv({ CELL_ID: "zh-conn-1" });
  sink = await import("./cake-sink.js");
  accounts = await import("./accounts.js");
  server = await import("./server.js");
  ops = await import("../channel/command-ops.js");
  outbox = await import("../hub-sink/outbox-store.js");
});
after(async () => {
  accounts.stopAll();
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("cake-sink: gửi thẳng Cake", () => {
  it("ký đúng khuôn Cake; 2xx ⇒ sent; 503 ⇒ còn chờ thử lại; 400 ⇒ dead", async () => {
    const got: { url: string; headers: Record<string, string>; body: string }[] = [];
    let status = 200;
    const fetchImpl = (async (url: string, init: { headers: Record<string, string>; body: string }) => { got.push({ url, headers: init.headers, body: init.body }); return new Response("{}", { status }); }) as unknown as typeof fetch;
    const t = { url: "http://cake.test", key: KEY, secret: SECRET, fetchImpl };
    const acc = await accounts.addAccount("Shop");
    const { buildProfileTouch } = await import("../hub-sink/bizcity-touch.js");
    await sink.queueTouch(acc.id, buildProfileTouch("zalo_personal", { ownUid: "u1", label: "Shop" }, { uid: "800001", name: "Vy" }));
    assert.equal(await sink.drainToCake(t, new Date(Date.now() + 1000).toISOString()), 1);
    const g = got[0]!;
    assert.equal(g.url, "http://cake.test/ingress/v1/touch");
    assert.equal(g.headers.authorization, `Bearer ${KEY}`);
    assert.ok(server.verifySignature(SECRET, g.body, g.headers["x-bizcity-signature"]));
    assert.match(g.headers["idempotency-key"]!, /^zalo_personal\|u1\|800001\|profile\|\d+$/);
    assert.equal("event" in JSON.parse(g.body), false, "thân đúng bizcity_touch@1, không có trường event");
    status = 503;
    await sink.queueTouch(acc.id, buildProfileTouch("zalo_personal", { ownUid: "u1", label: "Shop" }, { uid: "800002", name: "Khoa" }));
    assert.equal(await sink.drainToCake(t, new Date(Date.now() + 1000).toISOString()), 0);
    assert.ok((await pending()).some((p) => p.sender?.externalId === "800002"), "5xx ⇒ còn trong hàng chờ");
    status = 400;
    assert.equal(await sink.drainToCake(t, new Date(Date.now() + 3_600_000).toISOString()), 0);
    assert.equal((await pending()).some((p) => p.sender?.externalId === "800002"), false, "4xx ⇒ dead, không gửi lại");
  });
});

describe("tin vào ⇒ touch; lệnh gửi ⇒ Zalo ⇒ delivery.updated", () => {
  it("khách nhắn ⇒ message.received vào hàng chờ; tin vọng của lệnh Cake ⇒ bỏ; chủ gõ trên máy ⇒ message.sent", async () => {
    const acc = await accounts.addAccount("Shop Hoa Mai");
    const cfg = { ...acc, zaloUid: "7350219485123001001" };
    const raw = (o: Record<string, unknown>) => ({ type: 0, threadId: "u_8812", isSelf: false, data: { msgId: "m_in_1", cliMsgId: "c1", uidFrom: "u_8812", dName: "Lan Hương", msgType: "webchat", content: "còn hàng không", ts: "1764144000000", ...o } });
    await accounts.onRawMessage(cfg, "7350219485123001001", raw({}));
    const { recordOutboundOrigin } = await import("../hub-sink/outbound-origin-registry.js");
    recordOutboundOrigin(acc.id, "m_out_9", "cake");
    await accounts.onRawMessage(cfg, "7350219485123001001", { ...raw({ msgId: "m_out_9", uidFrom: "0" }), isSelf: true });
    await accounts.onRawMessage(cfg, "7350219485123001001", { ...raw({ msgId: "m_out_10", uidFrom: "0", content: "chủ gõ" }), isSelf: true });
    const mine = (await pending()).filter((p) => p.channelAccount?.externalAccountId === "7350219485123001001" && p.thread?.externalThreadId === "u_8812");
    assert.deepEqual(mine.map((p) => [p.type, p.docKey.split("|")[3]]), [["message.received", "m_in_1"], ["message.sent", "m_out_10"]]);
  });

  it("sendLight: gửi đúng người nhận, ghi nguồn gốc cake, delivery.updated sent; cùng khoá ⇒ không gửi lần hai", async () => {
    const acc = { ...(await accounts.addAccount("Shop")), zaloUid: "7350219485123001001" };
    const calls: Calls = [];
    const emitted: Record<string, any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const cmd = { operation: "message.send", idempotencyKey: "cake:1:send:1", channel: "zalo_personal", target: { externalThreadId: "u_8812" }, content: { text: "Dạ còn ạ" }, options: {} };
    const emit = async (_a: string, t: Record<string, unknown>) => { emitted.push(t); };
    await ops.sendLight(fakeApi(calls) as never, 1, acc, cmd, emit);
    assert.deepEqual(calls.map((c) => c.args[1]), ["u_8812"]);
    assert.deepEqual([emitted[0]!.type, emitted[0]!.hints, emitted[0]!.delivery], ["delivery.updated", { commandKey: "cake:1:send:1" }, { status: "sent", externalMessageId: "m-7" }]);
    const { takeOutboundOrigin } = await import("../hub-sink/outbound-origin-registry.js");
    assert.equal(takeOutboundOrigin(acc.id, "m-7"), "cake");
    await ops.sendLight(fakeApi(calls) as never, 1, acc, cmd, emit);
    assert.equal(calls.length, 1, "cùng khoá ⇒ phát lại kết quả, không gửi Zalo");
    assert.equal(emitted.length, 2);
  });
});

describe("HTTP của máy kết nối", () => {
  const app = () => server.buildConnectorApp({ key: KEY, secret: SECRET });
  const post = (path: string, body: unknown, o: { key?: string; secret?: string } = {}) => {
    const raw = JSON.stringify(body);
    return app().request(path, { method: "POST", body: raw, headers: { "content-type": "application/json", authorization: `Bearer ${o.key ?? KEY}`, "x-bizcity-signature": sink.signBody(o.secret ?? SECRET, raw) } });
  };
  it("sai khoá / sai chữ ký ⇒ 401; thêm số; lệnh cho số chưa đăng nhập ⇒ 409; số đang chạy ⇒ 202 + Zalo nhận; thao tác lạ ⇒ 400", async () => {
    assert.equal((await app().request("/health")).status, 401);
    assert.equal((await post("/accounts", { label: "X" }, { key: "sai" })).status, 401);
    assert.equal((await post("/accounts", { label: "X" }, { secret: "bi-mat-sai-0123456789-0123456789-xx" })).status, 401);
    const made = await post("/accounts", { label: "Shop Q3" });
    const id = ((await made.json()) as { account: { id: string } }).account.id;
    const cmd = (o: Record<string, unknown>) => ({ contract: "bizcity_channel_command@1", operation: "message.send", idempotencyKey: "cake:2:send:1", channel: "zalo_personal", channelAccount: { cellRef: id, externalAccountId: "x" }, target: { externalThreadId: "u_1", anchor: null }, content: { type: "text", text: "Chào", attachments: [] }, options: {}, ...o });
    assert.equal((await post("/channel/v1/commands", cmd({}))).status, 409);
    const calls: Calls = [];
    const { getAccount } = await import("../config/account-store.js");
    await accounts.attach((await getAccount(id))!, fakeApi(calls, "7350219485000000001") as never);
    assert.equal((await post("/channel/v1/commands", cmd({}))).status, 202);
    for (let i = 0; i < 100 && !calls.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls[0]?.args[1], "u_1");
    assert.equal((await post("/channel/v1/commands", cmd({ operation: "history.sync" }))).status, 400);
    assert.equal(((await (await app().request("/health", { headers: { authorization: `Bearer ${KEY}` } })).json()) as { mode: string }).mode, "connector");
  });
});
