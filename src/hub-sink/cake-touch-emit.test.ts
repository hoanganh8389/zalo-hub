import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { HubEvent } from "./events.js";

/**
 * [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-5/6 — phát bizcity_touch@1 song song inbound_forward, sau cờ `targets` theo tenant (D018-2):
 * mặc định (rỗng / ["wp"]) KHÔNG phát gì mới; bundle `targets: ["wp","cake"]` bật; tài khoản cell-local không phát; gửi Hub mang
 * X-BizCity-Account-Id + Idempotency-Key = docKey|version + traceparent ổn định; lỗi dựng không làm hỏng đường tin đến.
 */
const SECRET = "cell-secret-cake";
const KEY_ID = 777;
const ACC = "1711111111177";

let dataDir: string;
let sink: typeof import("./hub-sink.js");
let outbox: typeof import("./outbox-store.js");
let tenantStore: typeof import("../tenant/tenant-store.js");
let hubClient: typeof import("./hub-client.js");
const posted: { event: HubEvent; tenant: { keyId: number; clientInstanceId: string; accountId?: string } }[] = [];

const account = { id: ACC, label: "Shop Hoa Mai", zaloUid: "7350219485123001001" };
const msg = (id: string) => ({ accountId: ACC, threadId: "u_8812", threadType: 0, isGroup: false, senderId: "u_8812", senderName: "Lan Hương", text: "còn hàng không", images: [], msgId: id, cliMsgId: "c", isSelf: false, rawData: { ts: 1764144000000 } }) as never;
const touchesInOutbox = async () => (await outbox.outboxStats(KEY_ID));

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: SECRET, HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  sink = await import("./hub-sink.js");
  outbox = await import("./outbox-store.js");
  tenantStore = await import("../tenant/tenant-store.js");
  hubClient = await import("./hub-client.js");
  const accountStore = await import("../config/account-store.js");
  sink.configureHubSink({ post: async (event, tenant) => { posted.push({ event, tenant }); return { status: 202, body: { ok: true } }; } });
  await tenantStore.touchTenant(KEY_ID, "b2i_cake");
  await accountStore.createAccount({ id: ACC, label: "Shop Hoa Mai", tenantId: KEY_ID });
  await accountStore.createAccount({ id: "local9", label: "Cell-local", tenantId: 0 });
});

after(async () => {
  sink.stopHubSinkWorker();
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("emitCakeTouch + cờ targets", () => {
  it("mặc định (tenant chưa khai targets) ⇒ không phát gì; migration 066 cho cột rỗng", async () => {
    assert.deepEqual((await tenantStore.getTenant(KEY_ID))?.deliveryTargets, []);
    const before = await touchesInOutbox();
    assert.equal(await sink.emitCakeTouch(account, msg("m_1"), "customer"), null);
    assert.deepEqual(await touchesInOutbox(), before);
  });

  it("config_bundle targets [wp, cake, lạ] ⇒ lưu [cake], báo ignored; vắng targets ⇒ giữ nguyên; [wp] ⇒ tắt", async () => {
    const { applyConfigBundle, configBundleSchema } = await import("../wp-surface/config-bundle.js");
    const b = (version: number, extra: Record<string, unknown>) => configBundleSchema.parse({ contract: "zalo-hub-bridge/1.3", version, key_id: KEY_ID, ...extra });
    const r = await applyConfigBundle(KEY_ID, b(1, { targets: ["wp", "cake", "telegram"] }));
    assert.equal(r.ok, true);
    assert.ok(r.ignored.includes("targets:telegram"));
    assert.deepEqual((await tenantStore.getTenant(KEY_ID))?.deliveryTargets, ["cake"]);
    await applyConfigBundle(KEY_ID, b(2, {}));
    assert.equal(await tenantStore.tenantTargetsCake(KEY_ID), true, "vắng targets ⇒ giữ lần khai trước");
    await applyConfigBundle(KEY_ID, b(3, { targets: ["wp"] }));
    assert.equal(await tenantStore.tenantTargetsCake(KEY_ID), false);
    await applyConfigBundle(KEY_ID, b(4, { targets: ["cake"] }));
    assert.equal(await tenantStore.tenantTargetsCake(KEY_ID), true);
  });

  it("bật cake ⇒ xếp outbox + gửi Hub đúng thân hợp đồng, kèm id tài khoản để Hub tra số", async () => {
    posted.length = 0;
    const id = await sink.emitCakeTouch(account, msg("m_2"), "customer");
    assert.ok(id, "phải xếp outbox");
    // emitHubEvent tự đánh thức worker (có khoá) ⇒ chờ lượt nền gửi xong thay vì gọi drain chồng
    for (let i = 0; i < 300 && !posted.some((p) => p.event.event === "bizcity_touch"); i++) {
      await sink.drainOutbox(new Date(Date.now() + 60_000).toISOString());
      await new Promise((r) => setTimeout(r, 10));
    }
    const sent = posted.find((p) => p.event.event === "bizcity_touch");
    assert.ok(sent, "worker phải gửi bizcity_touch");
    assert.equal(sent.tenant.accountId, ACC);
    const ev = sent.event as Extract<HubEvent, { event: "bizcity_touch" }>;
    assert.equal(ev.docKey, "zalo_personal|7350219485123001001|u_8812|m_2");
    assert.equal(ev.type, "message.received");
    const body = hubClient.wireBody(ev) as Record<string, unknown>;
    assert.equal("event" in body, false);
  });

  it("header gửi Hub: account id, Idempotency-Key = docKey|version, traceparent W3C ổn định theo eventId", () => {
    const ev = { event: "bizcity_touch" as const, eventId: "01JDAB0000000000000000Z001", docKey: "zalo_personal|u|t|m", version: 1 } as never;
    const h = hubClient.touchHeaders(ev, ACC);
    assert.equal(h["x-bizcity-account-id"], ACC);
    assert.equal(h["idempotency-key"], "zalo_personal|u|t|m|1");
    assert.equal(h["x-bizcity-contract"], "bizcity_touch@1");
    assert.match(h.traceparent!, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    assert.equal(hubClient.touchHeaders(ev, ACC).traceparent, h.traceparent);
  });

  it("tài khoản cell-local (tenant 0) ⇒ không phát; lỗi dựng ⇒ trả null, không ném", async () => {
    assert.equal(await sink.emitCakeTouch({ id: "local9", label: "x", zaloUid: "" }, msg("m_3"), "customer"), null);
    const broken = { accountId: ACC, threadId: "u", images: null } as never; // images null ⇒ builder ném
    assert.equal(await sink.emitCakeTouch(account, broken, "customer"), null);
  });
});
