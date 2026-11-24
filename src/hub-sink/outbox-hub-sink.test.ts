import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildMockHub, type MockHub } from "../../contracts/mocks/mock-hub/index.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { HubEvent, InboundForwardEvent } from "./events.js";

/**
 * G-1a (40 §1 · 10 §8 "Outbox"): `mock-hub` 502 1% + tắt 2 phút ⇒ 0 mất event.
 *
 * Cách chạy không ngủ thật: `Date.now` được thay bằng đồng hồ giả (outbox dùng
 * `Date.now()` để đặt `next_attempt_at`), mock-hub nhận cùng `now()`, và mỗi
 * bước mô phỏng gọi `drainOutbox(nowUtc)` với mốc giả tăng dần. RNG của
 * mock-hub cố định (mulberry32) nên 1% 502 lặp lại y hệt mỗi lần chạy.
 *
 * `post` của hub-sink được trỏ vào `postHubEvent` với `fetchImpl` =
 * `hub.app.request` - tức đi qua ĐÚNG hub-client thật, chỉ không mở cổng.
 */

const HUB_BASE = "http://hub.test/wp-json/bizcity/v1";
const SECRET = "mock-cell-secret";
const KEY_ID = 123;
const ACC_A = "1711111111111";
const ACC_B = "1711111111112";

let dataDir: string;
let sink: typeof import("./hub-sink.js");
let outbox: typeof import("./outbox-store.js");
let hubClient: typeof import("./hub-client.js");
let tenantStore: typeof import("../tenant/tenant-store.js");
let accountStore: typeof import("../config/account-store.js");
let db: typeof import("../db/index.js");
let hub: MockHub;

const realDateNow = Date.now;
let fakeNow = 0;
let rngState = 0x9e3779b9;
function seededRandom(): number {
  // mulberry32
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const iso = () => new Date(fakeNow).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Đợi drain nền (emitHubEvent đánh thức worker) xong - poll điều kiện, không ngủ mù */
async function waitUntil(pred: () => Promise<boolean>, maxMs = 3000): Promise<void> {
  const deadline = realDateNow() + maxMs;
  while (realDateNow() < deadline) {
    if (await pred()) return;
    await sleep(5);
  }
  assert.fail("waitUntil: hết giờ");
}
/** Tiến đồng hồ giả từng `stepMs` và drain, tới khi tenant không còn pending hoặc hết `maxMs` giả */
async function simulate(tenantId: number, maxMs: number, stepMs = 1000): Promise<number> {
  const start = fakeNow;
  while (fakeNow - start < maxMs) {
    fakeNow += stepMs;
    await sink.drainOutbox(iso());
    await sleep(0);
    const s = await outbox.outboxStats(tenantId);
    if (s.pending === 0) return fakeNow - start;
  }
  return fakeNow - start;
}
function inbound(accountId: string, n: number): InboundForwardEvent {
  return {
    event: "inbound_forward",
    account_id: accountId,
    bridge_instance_id: "zh-test-1",
    bridge_region: "vn",
    account_name: "Bot",
    kind: "personal",
    thread_kind: "user",
    thread_id: "8123456789",
    is_group: false,
    from_user_id: "8123456789",
    from_user_name: "Khách A",
    conversation_id: "8123456789",
    message_id: `zm-${accountId}-${n}`,
    message_text: `tin ${n}`,
    message_type: "text",
    message_time: Math.floor(fakeNow / 1000),
    image_url: "",
    file_url: "",
    file_name: "",
    quote_msg_id: "",
    quote_src: null,
    is_self: 0,
    mentions: [],
    mentions_me: 0,
    origin: "customer",
    trace_id: `t${n}`,
    bot_skipped_reason: "",
  };
}
async function rowOf(id: number): Promise<{ status: string; attempts: number; next_attempt_at: string; last_error: string | null }> {
  const r = await db.getDb().get<{ status: string; attempts: number; next_attempt_at: string; last_error: string | null }>("SELECT status, attempts, next_attempt_at, last_error FROM outbox WHERE id = ?", [id]);
  assert.ok(r, `outbox #${id} không tồn tại`);
  return r;
}

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: SECRET, HUB_BASE_URL: HUB_BASE, CELL_ID: "zh-test-1" });
  sink = await import("./hub-sink.js");
  outbox = await import("./outbox-store.js");
  hubClient = await import("./hub-client.js");
  tenantStore = await import("../tenant/tenant-store.js");
  accountStore = await import("../config/account-store.js");
  db = await import("../db/index.js");

  fakeNow = realDateNow();
  Date.now = () => fakeNow;

  hub = buildMockHub({ cellSecret: SECRET, now: () => fakeNow, random: seededRandom });
  const fetchImpl: typeof fetch = (input, init) => Promise.resolve(hub.app.request(input, init));
  sink.configureHubSink({ post: (event, tenant, options) => hubClient.postHubEvent(event, tenant, { ...options, fetchImpl }) });

  await tenantStore.touchTenant(KEY_ID, "b2i_test");
  await accountStore.createAccount({ id: ACC_A, label: "Bot A", tenantId: KEY_ID });
  await accountStore.createAccount({ id: ACC_B, label: "Bot B", tenantId: KEY_ID });
  await accountStore.createAccount({ id: "local1", label: "Cell-local", tenantId: 0 });
});

after(async () => {
  Date.now = realDateNow;
  sink.stopHubSinkWorker();
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("hub-sink: bật/tắt + phạm vi", () => {
  it("account cell-local (tenant 0) ⇒ emitHubEvent trả null, không ghi outbox", async () => {
    const before = await outbox.outboxStats();
    assert.equal(sink.isHubAccount("local1"), false);
    assert.equal(await sink.emitHubEvent("local1", inbound("local1", 1)), null);
    assert.deepEqual(await outbox.outboxStats(), before);
  });

  it("CELL_SECRET rỗng ⇒ hub-sink tắt: emitHubEvent null, drain 0, isHubAccount false", async () => {
    sink.configureHubSink({ clientOptions: { cellSecret: "" } });
    try {
      assert.equal(sink.hubSinkEnabled(), false);
      assert.equal(sink.isHubAccount(ACC_A), false);
      assert.equal(await sink.emitHubEvent(ACC_A, inbound(ACC_A, 1)), null);
      assert.equal(await sink.drainOutbox(iso()), 0);
    } finally {
      sink.configureHubSink({ clientOptions: undefined });
    }
    assert.equal(sink.hubSinkEnabled(), true);
    assert.equal(sink.isHubAccount(ACC_A), true);
  });
});

describe("outbox: lịch thử lại + dead + requeue", () => {
  it("backoff 1s→2s→4s…≤300s theo backoffMs(); quá MAX_ATTEMPTS ⇒ dead; requeueDeadOutbox hồi sinh", async () => {
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(outbox.backoffMs),
      [1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000, 300000],
    );
    // Cửa sổ thử lại phải phủ đợt Hub tắc nhiều giờ (dữ liệu thật zca 2026-09-26), không chỉ "tắt 2 phút" của G-1a
    assert.ok(outbox.maxAttemptsFor(2) >= 25, "ít nhất bằng zca-bridge (25 lần)");
    assert.equal(outbox.maxAttemptsFor(48), 584); // 9 lần tăng dần (511 s) + ceil((172800-511)/300)=575 lần × 300 s
    assert.ok(outbox.MAX_ATTEMPTS * 300 >= 47 * 3600, "mặc định phủ ≈ 48 giờ");
    hub.reset();
    hub.setOptions({ outageUntil: fakeNow + 200 * 3_600_000 });
    const id = await sink.emitHubEvent(ACC_A, inbound(ACC_A, 100));
    assert.ok(id);
    await waitUntil(async () => (await rowOf(id)).attempts >= 1);
    for (let attempt = 1; attempt <= outbox.MAX_ATTEMPTS; attempt++) {
      const row = await rowOf(id);
      assert.equal(row.attempts, attempt, `lần ${attempt}`);
      if (attempt < outbox.MAX_ATTEMPTS) {
        assert.equal(row.status, "pending");
        assert.equal(Date.parse(row.next_attempt_at) - fakeNow, outbox.backoffMs(attempt), `next_attempt sau lần ${attempt}`);
        assert.match(row.last_error ?? "", /hub 503/);
        // Chưa tới hạn ⇒ drain không đụng; tới hạn ⇒ thử lại
        fakeNow = Date.parse(row.next_attempt_at) - 1;
        await sink.drainOutbox(iso());
        assert.equal((await rowOf(id)).attempts, attempt);
        fakeNow += 1;
        await sink.drainOutbox(iso());
      } else {
        assert.equal(row.status, "dead");
      }
    }
    assert.equal((await outbox.outboxStats(KEY_ID)).dead, 1);
    assert.equal(hub.stats().inbound_503, outbox.MAX_ATTEMPTS);
    assert.equal(hub.events().length, 0, "Hub chưa hề nhận");

    // Vận hành sửa Hub xong ⇒ requeue ⇒ gửi được, đúng một lần
    hub.setOptions({ outageUntil: undefined });
    assert.equal(await outbox.requeueDeadOutbox(KEY_ID), 1);
    const revived = await rowOf(id);
    assert.equal(revived.status, "pending");
    assert.equal(revived.attempts, 0);
    fakeNow += 1000;
    assert.equal(await sink.drainOutbox(iso()), 1);
    assert.equal((await rowOf(id)).status, "sent");
    assert.equal(hub.events().length, 1);
    assert.equal(hub.events()[0]!.body.message_id, `zm-${ACC_A}-100`);
  });

  it("Hub trả 4xx (rejectEvents) ⇒ dead ngay, không thử lại; requeue rồi Hub nhận lại ⇒ sent", async () => {
    hub.reset();
    hub.setOptions({ rejectEvents: ["bot_reply"] });
    const ev: HubEvent = {
      event: "bot_reply",
      account_id: ACC_A,
      bridge_instance_id: "zh-test-1",
      conversation_id: "8123456789",
      thread_kind: "user",
      message_id: "zm-r1",
      text: "hi",
      part: 1,
      parts: 1,
      attachments: [],
      trace_ref: "turn:1",
      idempotency_key: "zh:123:1711111111111:1:1",
      sent_at: iso(),
      reply_kind: "agent",
    };
    const id = await sink.emitHubEvent(ACC_A, ev);
    assert.ok(id);
    await waitUntil(async () => (await rowOf(id)).status === "dead");
    const row = await rowOf(id);
    assert.equal(row.attempts, outbox.NON_RETRYABLE_ATTEMPTS);
    assert.match(row.last_error ?? "", /hub 400 event_rejected/);
    assert.equal(hub.stats().inbound_400, 1);
    hub.setOptions({ rejectEvents: [] });
    assert.equal(await outbox.requeueDeadOutbox(KEY_ID), 1);
    fakeNow += 1000;
    await sink.drainOutbox(iso());
    assert.equal((await rowOf(id)).status, "sent");
    assert.equal(hub.events().filter((e) => e.event === "bot_reply").length, 1);
  });
});

describe("G-1a: mock-hub 502 1% + tắt 2 phút ⇒ 0 mất event", () => {
  it("1% 502 ngẫu nhiên (RNG cố định): mọi event tới Hub đúng một lần, dead = 0", async () => {
    hub.reset();
    hub.setOptions({ failRate: 0.01 });
    const N = 300;
    const ids: number[] = [];
    for (let i = 0; i < N; i++) {
      const id = await sink.emitHubEvent(i % 2 ? ACC_A : ACC_B, inbound(i % 2 ? ACC_A : ACC_B, 1000 + i));
      assert.ok(id);
      ids.push(id);
    }
    await simulate(KEY_ID, 10 * 60_000);
    const s = await outbox.outboxStats(KEY_ID);
    assert.equal(s.pending, 0, "còn pending");
    assert.equal(s.dead, 0, "có event chết");
    const received = hub.events().filter((e) => !e.duplicate && e.event === "inbound_forward");
    const msgIds = new Set(received.map((e) => String(e.body.message_id)));
    assert.equal(received.length, N, "Hub phải nhận đúng N event");
    assert.equal(msgIds.size, N, "mỗi message_id đúng một lần");
    assert.equal(hub.events().filter((e) => e.duplicate).length, 0, "không gửi trùng");
    for (const id of ids) assert.equal((await rowOf(id)).status, "sent");
    const st = hub.stats();
    assert.ok(st.inbound_502 > 0, `phải có lần 502 để test có nghĩa (seed): ${JSON.stringify(st)}`);
    assert.equal(st.inbound_ok, N);
    assert.equal(st.inbound_total, N + st.inbound_502);
  });

  it("Hub tắt 2 phút (503) rồi sống lại: mọi event chờ trong outbox rồi tới Hub đúng một lần, dead = 0", async () => {
    hub.reset();
    hub.setOptions({ failRate: 0.01, outageUntil: fakeNow + 120_000 });
    const N = 60;
    const ids: number[] = [];
    // Nửa đầu enqueue khi Hub vừa tắt, nửa sau rải trong lúc tắt
    for (let i = 0; i < N / 2; i++) ids.push((await sink.emitHubEvent(ACC_A, inbound(ACC_A, 5000 + i)))!);
    let elapsed = 0;
    for (let i = N / 2; i < N; i++) {
      fakeNow += 2000;
      elapsed += 2000;
      await sink.drainOutbox(iso());
      ids.push((await sink.emitHubEvent(ACC_B, inbound(ACC_B, 5000 + i)))!);
    }
    assert.ok(elapsed < 120_000);
    const mid = await outbox.outboxStats(KEY_ID);
    assert.equal(mid.sent, (await outbox.outboxStats(KEY_ID)).sent);
    assert.ok(hub.stats().inbound_503 > 0, "Hub đang tắt phải trả 503");
    assert.equal(hub.events().length, 0, "trong lúc tắt Hub không nhận gì");

    await simulate(KEY_ID, 10 * 60_000);
    const s = await outbox.outboxStats(KEY_ID);
    assert.equal(s.pending, 0);
    assert.equal(s.dead, 0, "tắt 2 phút không được làm event chết");
    const received = hub.events().filter((e) => !e.duplicate);
    assert.equal(received.length, N);
    assert.equal(new Set(received.map((e) => String(e.body.message_id))).size, N);
    assert.equal(hub.events().filter((e) => e.duplicate).length, 0);
    for (const id of ids) {
      const r = await rowOf(id);
      assert.equal(r.status, "sent", `#${id}`);
      assert.ok(r.attempts >= 1 && r.attempts < outbox.MAX_ATTEMPTS, `#${id} attempts=${r.attempts}`);
    }
    hub.setOptions({ failRate: 0, outageUntil: undefined });
  });

  it("outboxStats đếm theo tenant; pruneSentOutbox dọn sent, giữ dead", async () => {
    const all = await outbox.outboxStats();
    const t = await outbox.outboxStats(KEY_ID);
    assert.equal(t.pending, 0);
    assert.ok(t.sent >= 362, `sent=${t.sent}`);
    assert.equal(all.sent, t.sent);
    assert.equal(t.oldestPendingAt, null);
    const pruned = await outbox.pruneSentOutbox(0);
    assert.equal(pruned, t.sent);
    assert.equal((await outbox.outboxStats(KEY_ID)).sent, 0);
  });
});

describe("tenant đã xoá (1c-5)", () => {
  it("vẫn gửi được đúng `tenant_deleted` của chính nó; event khác của tenant đó ⇒ dead", async () => {
    hub.reset();
    const KEY_DEL = 124;
    const ACC_DEL = "1711111111124";
    await tenantStore.touchTenant(KEY_DEL, "b2i_del");
    await accountStore.createAccount({ id: ACC_DEL, label: "Sắp xoá", tenantId: KEY_DEL });
    await tenantStore.setTenantStatus(KEY_DEL, "deleted");
    const idDeleted = await sink.emitHubEvent(ACC_DEL, {
      event: "tenant_deleted",
      bridge_instance_id: "zh-test-1",
      account_id: ACC_DEL,
      key_id: KEY_DEL,
      deleted_accounts: [ACC_DEL],
      deleted_at: iso(),
    });
    assert.ok(idDeleted);
    await waitUntil(async () => (await rowOf(idDeleted)).status !== "pending");
    assert.equal((await rowOf(idDeleted)).status, "sent");
    assert.equal(hub.events()[0]!.event, "tenant_deleted");
    assert.equal(hub.events()[0]!.keyId, KEY_DEL);

    const idReply = await sink.emitHubEvent(ACC_DEL, {
      event: "bot_reply",
      account_id: ACC_DEL,
      bridge_instance_id: "zh-test-1",
      conversation_id: "8123456789",
      thread_kind: "user",
      message_id: "zm-del-1",
      text: "hi",
      part: 1,
      parts: 1,
      attachments: [],
      trace_ref: "turn:9",
      idempotency_key: "zh:124:1711111111124:9:1",
      sent_at: iso(),
      reply_kind: "agent",
    });
    assert.ok(idReply);
    await waitUntil(async () => (await rowOf(idReply)).status !== "pending");
    const r = await rowOf(idReply);
    assert.equal(r.status, "dead");
    assert.equal(r.attempts, outbox.NON_RETRYABLE_ATTEMPTS);
    assert.match(r.last_error ?? "", /đã xoá/);
    assert.equal(hub.events().length, 1, "bot_reply của tenant đã xoá không tới Hub");
  });

  // [2026-10-13 11:59 PM Johnny Chu - Chu Hoàng Anh] gửi song song có giới hạn
  it("chayDongThoi: không vượt giới hạn song song, đếm đúng số true, một việc ném lỗi không dừng các việc khác", async () => {
    let live = 0;
    let peak = 0;
    const items = Array.from({ length: 20 }, (_, i) => i);
    const n = await sink.chayDongThoi(items, 4, async (i) => {
      live++;
      peak = Math.max(peak, live);
      await sleep(2);
      live--;
      if (i === 7) throw new Error("boom");
      return i % 2 === 0;
    });
    assert.equal(peak, 4, "đúng 4 việc cùng lúc");
    assert.equal(n, 10, "0,2,…,18 trả true");
    assert.equal(await sink.chayDongThoi([], 4, async () => true), 0);
    assert.equal(await sink.chayDongThoi([1, 2, 3], 1, async () => true), 3, "limit 1 = tuần tự");
  });

  // [2026-10-13 11:25 PM Johnny Chu - Chu Hoàng Anh] owner_capture đi trước khi hàng đợi dài hơn một lượt quét (50 dòng)
  it("hàng đợi dài (60 inbound_forward cũ hơn) ⇒ owner_capture mới vẫn được gửi TRONG lượt đầu, và đứng trước", async () => {
    hub.reset();
    for (let n = 0; n < 60; n++) await outbox.enqueueOutbox(KEY_ID, ACC_A, inbound(ACC_A, 9000 + n));
    const idOwner = await outbox.enqueueOutbox(KEY_ID, ACC_A, {
      event: "owner_capture",
      contract: "owner-capture@1.0.0",
      idempotency_key: `oc:${KEY_ID}:${ACC_A}:urgent:0`,
      account_id: ACC_A,
      user_hash: "h",
      trace_id: "t-urgent",
      sent_at: iso(),
      kind: "remember",
      items: [{ kind: "text", title_hint: "", text: "ghi nhớ khẩn" }],
    } as HubEvent);
    const order: string[] = [];
    sink.configureHubSink({ post: async (p) => { order.push(p.event); return { status: 200, body: null }; } });
    try {
      fakeNow += 1000;
      const sent = await sink.drainOutbox(iso());
      assert.equal(sent, 50, "vẫn tối đa 50 dòng mỗi lượt");
      assert.equal(order[0], "owner_capture", "owner_capture đứng đầu lượt");
      assert.equal((await rowOf(idOwner)).status, "sent");
    } finally {
      sink.configureHubSink({ post: undefined });
      await db.getDb().run("DELETE FROM outbox WHERE tenant_id = ? AND status = 'pending'", [KEY_ID]);
    }
  });
});
