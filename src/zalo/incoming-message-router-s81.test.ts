import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.81 ở cửa vào tin nhắn:
 *   A2.6 - số tenant bị cổng quyền chặn (`ai_denied:*`) ⇒ tin vẫn forward CRM kèm lý do VÀ có một lượt im lặng trên Trace (E6/S-5);
 *   A5.4 - tenant chưa cấu hình: Hub trả cấu hình chậm 3 s ⇒ tin vẫn được xử lý sau ≈ 2 s (không treo đường tin đến).
 * Hub giả bằng `globalThis.fetch` (config-pull) và `configureHubSink` (outbox không gửi mạng).
 */
let dataDir: string;
let router: typeof import("./incoming-message-router.js");
let batcher: typeof import("../middleware/message-batcher.js");
let db: typeof import("../db/index.js");
const realFetch = globalThis.fetch;
let pullDelayMs = 0;
let pullCalls = 0;

const KEY = 321;
const ACC = "100321";

const apiGia = {
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
  sendDeliveredEvent: async () => ({}),
  sendTypingEvent: async () => ({}),
  getGroupInfo: async () => ({}),
} as unknown as API;

const tin = (threadId: string, text: string, msgId: string) => ({
  threadId,
  type: ThreadType.User,
  isSelf: false,
  data: { content: text, uidFrom: "8123456789", dName: "Lan", msgId, cliMsgId: `c-${msgId}` },
});

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    if (String(input).endsWith("/zalo-hub/config-pull")) {
      pullCalls++;
      await new Promise((r) => setTimeout(r, pullDelayMs));
      return Response.json({ ok: true, code: "unchanged", version: 0 });
    }
    throw new TypeError("offline");
  }) as typeof fetch;
  router = await import("./incoming-message-router.js");
  batcher = await import("../middleware/message-batcher.js");
  db = await import("../db/index.js");
  const { configureHubSink } = await import("../hub-sink/hub-sink.js");
  configureHubSink({ post: async () => ({ status: 200, body: { ok: true } }), clientOptions: { cellSecret: "s", fetchImpl: (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch } });
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(KEY, "b2i_test");
  const accounts = await import("../config/account-store.js");
  await accounts.createAccount({ id: ACC, label: "Tenant", tenantId: KEY });
});

after(async () => {
  globalThis.fetch = realFetch;
  batcher.clearPendingBatches();
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("router + brain-core (PHASE-0.81)", () => {
  it("A5.4: Hub trả cấu hình chậm 3 s ⇒ tin đầu vẫn xử lý xong trong ≈ 2 s", async () => {
    pullDelayMs = 3_000;
    const t0 = Date.now();
    await router.routeIncomingMessage(ACC, apiGia, "self-1", tin("8123456789", "chào shop", "m-1"));
    const took = Date.now() - t0;
    assert.equal(pullCalls, 1, "kéo cấu hình đúng một lần");
    assert.ok(took >= router.FIRST_PULL_WAIT_MS - 50 && took < router.FIRST_PULL_WAIT_MS + 800, `mất ${took} ms`);
  });

  it("A2.6: không có snapshot ⇒ CRM nhận lý do ai_denied VÀ Trace có lượt im lặng (meta silent, step blocked:ai_denied)", async () => {
    pullDelayMs = 0;
    const before = Number((await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))?.n ?? 0);
    await router.routeIncomingMessage(ACC, apiGia, "self-1", tin("8123456789", "shop ơi", "m-2"));
    await new Promise((r) => setTimeout(r, 50));
    const fw = await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'inbound_forward' ORDER BY id");
    const last = JSON.parse(fw.at(-1)!.payload) as Record<string, unknown>;
    assert.equal(last.bot_skipped_reason, "ai_denied:snapshot_missing");
    const turns = await db.getDb().all<{ id: number; meta: string | null }>("SELECT id, meta FROM agent_turns ORDER BY id");
    assert.equal(turns.length, before + 1, "đúng một lượt im lặng");
    const meta = JSON.parse(turns.at(-1)!.meta!) as Record<string, unknown>;
    assert.equal(meta.reply_kind, "silent");
    assert.equal(meta.denied, "ai_denied:snapshot_missing");
    const step = await db.getDb().get<{ finish_reason: string; text: string }>("SELECT finish_reason, text FROM agent_steps WHERE turn_id = ?", [turns.at(-1)!.id]);
    assert.equal(step?.finish_reason, "blocked:ai_denied");
    assert.match(step!.text, /quyền AI/);
  });

  it("lý do chủ ý (mode manual) KHÔNG ghi lượt Trace - bảng lượt không phình", async () => {
    const accounts = await import("../config/account-store.js");
    await accounts.updateAccount(ACC, { mode: "manual" });
    const before = Number((await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))?.n ?? 0);
    await router.routeIncomingMessage(ACC, apiGia, "self-1", tin("8123456789", "alo", "m-3"));
    await new Promise((r) => setTimeout(r, 50));
    const after = Number((await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))?.n ?? 0);
    assert.equal(after, before);
  });
});
