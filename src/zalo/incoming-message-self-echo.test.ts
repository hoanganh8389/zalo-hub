import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * [2026-09-28 Claude Opus 5.5] PHASE-0.81 P0-6 - tiếng vọng (selfListen) của tin CHÍNH NICK gửi, ở cửa vào router.
 *
 * Canary 2026-09-28: echo của câu bot về TRƯỚC khi `deliverChatReply` ghi `bot` cho msgId ⇒ bị forward
 * `inbound_forward origin=native_zalo` ⇒ WP lưu như chủ nick gõ và bỏ `bot_reply` cùng msgId (CRM không
 * có dòng `agent_bot`). Router giờ đợi lần gửi đang chạy trên thread xong rồi mới phân loại.
 *
 * Đọc thẳng bảng outbox (event đã ghi) - `post` giả không chạm mạng.
 */

let dataDir: string;
let router: typeof import("./incoming-message-router.js");
let origin: typeof import("../hub-sink/outbound-origin-registry.js");
let db: typeof import("../db/index.js");

const ACC = "acc-self-echo";
const SELF = "self-777";
const TENANT = 321;
const apiGia = {} as unknown as API;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function echoRaw(threadId: string, msgId: string) {
  return {
    threadId,
    type: ThreadType.User,
    isSelf: true,
    data: { content: "câu vừa gửi", uidFrom: SELF, dName: "Shop", msgId, cliMsgId: `c-${msgId}` },
  };
}

async function forwards(): Promise<Array<{ message_id: string; origin: string }>> {
  const rows = await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'inbound_forward' ORDER BY id ASC");
  return rows.map((r) => JSON.parse(r.payload) as { message_id: string; origin: string });
}

async function waitFor(pred: () => Promise<boolean>, maxMs = 2000): Promise<void> {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    if (await pred()) return;
    await sleep(5);
  }
  assert.fail("waitFor: hết giờ");
}

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  router = await import("./incoming-message-router.js");
  origin = await import("../hub-sink/outbound-origin-registry.js");
  db = await import("../db/index.js");
  const sink = await import("../hub-sink/hub-sink.js");
  sink.configureHubSink({ post: async () => ({ status: 503, body: { ok: false } }) }); // giữ event ở outbox, không mạng
  await (await import("../config/account-store.js")).createAccount({ id: ACC, label: "Self echo" });
  (await import("../tenant/tenant-registry.js")).setTenantOf(ACC, TENANT);
});

after(async () => {
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  origin.resetOutboundOriginRegistry();
  await db.getDb().run("DELETE FROM outbox", []);
});

describe("router: tiếng vọng tin của chính nick", () => {
  it("echo câu bot về TRƯỚC khi ghi `bot`: không forward (bot_reply lo phần CRM)", async () => {
    const xong = origin.beginOwnSend(ACC, "peer-1");
    await router.routeIncomingMessage(ACC, apiGia, SELF, echoRaw("peer-1", "m-bot-1"));
    assert.deepEqual(await forwards(), [], "chưa quyết khi bot còn gửi");
    origin.recordOutboundOrigin(ACC, "m-bot-1", "bot"); // deliverChatReply ghi sau khi gửi xong
    xong();
    await sleep(30);
    assert.deepEqual(await forwards(), [], "echo của bot không thành tin chủ nick gõ");
  });

  it("echo tin nhân viên CRM về sớm: đợi rồi forward đúng `origin=crm` (không phải native_zalo)", async () => {
    const xong = origin.beginOwnSend(ACC, "peer-2");
    await router.routeIncomingMessage(ACC, apiGia, SELF, echoRaw("peer-2", "m-crm-1"));
    assert.deepEqual(await forwards(), []);
    origin.recordOutboundOrigin(ACC, "m-crm-1", "crm"); // /wp/outbound ghi sau khi gửi
    xong();
    await waitFor(async () => (await forwards()).length === 1);
    const [f] = await forwards();
    assert.equal(f.message_id, "m-crm-1");
    assert.equal(f.origin, "crm");
  });

  it("chủ nick gõ trên điện thoại (không có lần gửi nào của cell): forward ngay `native_zalo` như trước", async () => {
    await router.routeIncomingMessage(ACC, apiGia, SELF, echoRaw("peer-3", "m-phone-1"));
    const f = await forwards();
    assert.equal(f.length, 1);
    assert.equal(f[0].origin, "native_zalo");
  });

  it("thread khác đang có bot gửi không giữ echo của thread này", async () => {
    const xong = origin.beginOwnSend(ACC, "peer-busy");
    await router.routeIncomingMessage(ACC, apiGia, SELF, echoRaw("peer-4", "m-phone-2"));
    assert.equal((await forwards()).length, 1);
    xong();
  });

  it("bot đã ghi `bot` trước khi echo về (đường bình thường): không forward, không đợi", async () => {
    origin.recordOutboundOrigin(ACC, "m-bot-2", "bot");
    await router.routeIncomingMessage(ACC, apiGia, SELF, echoRaw("peer-5", "m-bot-2"));
    await sleep(20);
    assert.deepEqual(await forwards(), []);
  });
});
