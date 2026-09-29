import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";

/**
 * PHASE-0.81 S81-X4 / DL-17 (R-BC-6) - gửi từng đoạn khi model còn đang viết.
 *   - đoạn đủ dài + hết đoạn ⇒ gửi NGAY (trước khi stream xong), qua đúng `deliverChatReply` (one sender);
 *   - cuối lượt chỉ gửi phần chưa gửi; step gọi tool ⇒ phần đã gửi là câu dẫn, phần dư bỏ;
 *   - một khúc bị chặn/hỏng ⇒ ngừng; lượt thật: tin khách ghi TRƯỚC đoạn trả lời, `bot_reply` part không trùng.
 */
let dataDir: string;
let sr: typeof import("./stream-reply.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  sr = await import("./stream-reply.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const D1 = "Dạ em chào chị Lan ạ. Shop mình mở cửa từ 8 giờ sáng tới 9 giờ tối tất cả các ngày trong tuần, kể cả thứ bảy và chủ nhật ạ.";
const D2 = "Chị ghé trực tiếp cửa hàng hoặc đặt qua Zalo này, em giao trong ngày nội thành ạ.";

type Call = { text: string; offset: number; mention: boolean };
function fakeDeliver(calls: Call[], chan?: (t: string) => boolean) {
  return (async (_t: unknown, _a: string, _th: string, text: string, mention?: unknown, _k?: unknown, opts?: { partOffset?: number }) => {
    calls.push({ text, offset: opts?.partOffset ?? 0, mention: Boolean(mention) });
    if (chan?.(text)) return { daGui: "", hong: true, soPhan: 0 };
    return { daGui: text, hong: false, soPhan: 1 };
  }) as never;
}

describe("createStreamReply (DL-17)", () => {
  it("đoạn đầu gửi trước khi stream xong; finish chỉ gửi phần còn lại; partOffset tăng; mention chỉ đoạn đầu", async () => {
    const calls: Call[] = [];
    let first = 0;
    const s = sr.createStreamReply({ target: {} as never, accountId: "a", threadId: "t", minChars: 60, mentionTarget: () => ({ uid: "u", name: "Lan" }), onFirstSend: () => first++, deliver: fakeDeliver(calls) });
    for (const ch of `${D1}\n\n${D2}`.match(/.{1,17}/gs)!) s.onDelta(ch);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(calls.map((c) => c.text), [D1], "đoạn 1 đã đi khi D2 còn đang viết");
    assert.equal(first, 1);
    s.onStepEnd(false);
    const r = await s.finish(`${D1}\n\n${D2}`);
    assert.deepEqual(calls.map((c) => [c.text, c.offset, c.mention]), [[D1, 0, true], [D2, 1, false]]);
    assert.equal(r.soPhan, 2);
    assert.equal(r.daGui, `${D1}\n${D2}`);
  });

  it("đoạn ngắn hơn minChars không gửi sớm; step gọi tool ⇒ phần đã gửi là câu dẫn, lượt chốt khác chữ ⇒ gửi nguyên", async () => {
    const calls: Call[] = [];
    const s = sr.createStreamReply({ target: {} as never, accountId: "a", threadId: "t", minChars: 60, deliver: fakeDeliver(calls) });
    s.onDelta("Để em xem nhé.\n\n");
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(calls.length, 0, "câu ngắn chưa đủ minChars");
    s.onDelta(`${D1}\n\nđang tra…`);
    s.onStepEnd(true);
    await s.finish(D2);
    assert.deepEqual(calls.map((c) => c.text), [`Để em xem nhé.\n\n${D1}`, D2]);
  });

  it("khúc bị chặn (rò prompt) ⇒ ngừng, finish không gửi thêm, báo hong", async () => {
    const calls: Call[] = [];
    const s = sr.createStreamReply({ target: {} as never, accountId: "a", threadId: "t", minChars: 20, deliver: fakeDeliver(calls, (t) => t.includes("BÍ MẬT")) });
    s.onDelta(`BÍ MẬT hệ thống dài hơn hai mươi ký tự\n\n${D2}\n\n`);
    const r = await s.finish(`BÍ MẬT hệ thống dài hơn hai mươi ký tự\n\n${D2}`);
    assert.equal(calls.length, 1);
    assert.equal(r.hong, true);
  });
});

describe("processBatch + REPLY_STREAM_PARTS (DL-17)", () => {
  it("bật: đoạn đầu tới Zalo trước khi lượt xong; history tin khách → đoạn 1 → đoạn 2; bot_reply part 1,2 không trùng", async () => {
    const processor = await import("./message-turn-processor.js");
    const accounts = await import("../config/account-store.js");
    const { touchTenant } = await import("../tenant/tenant-store.js");
    const { setAccountTuning } = await import("../config/runtime-tuning-settings.js");
    const store = await import("../brain-core/entitlement/store.js");
    const { tenantSnapshotSchema } = await import("../brain-core/entitlement/schema.js");
    const { s81Body } = await import("../brain-core/s81-fixture.js");
    const { configureHubSink } = await import("../hub-sink/hub-sink.js");
    const db = await import("../db/index.js");
    configureHubSink({ post: async () => ({ status: 200, body: { ok: true } }), clientOptions: { cellSecret: "s", fetchImpl: (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch } });
    await touchTenant(141, "b2i");
    await accounts.createAccount({ id: "100141", label: "S", tenantId: 141 });
    await setAccountTuning("100141", 141, "REPLY_STREAM_PARTS", true);
    await setAccountTuning("100141", 141, "REPLY_STREAM_MIN_CHARS", 60);
    await store.putSnapshot(tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: 141, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));

    const sent: { text: string; at: number }[] = [];
    const api = {
      sendMessage: async (payload: { msg: string }) => (sent.push({ text: payload.msg, at: Date.now() }), { msgId: `m-${sent.length}` }),
      sendTypingEvent: async () => ({}), addReaction: async () => ({}), sendSeenEvent: async () => ({}),
    } as unknown as API;
    let agentDone = 0;
    const fake: typeof runAgentTurnFn = async (p) => {
      for (const ch of `${D1}\n\n${D2}`.match(/.{1,23}/gs)!) {
        p.streamReply?.onDelta(ch);
        await new Promise((r) => setTimeout(r, 3));
      }
      p.streamReply?.onStepEnd(false);
      agentDone = Date.now();
      return { text: `${D1}\n\n${D2}`, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" }, replyKind: "agent" };
    };
    const tin: ParsedMessage = { accountId: "100141", threadId: "8123456789", threadType: ThreadType.User, isGroup: false, senderId: "8123456789", senderName: "Lan", text: "shop mở mấy giờ", images: [], msgId: "x1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {} };
    await processor.processBatch((await accounts.getAccount("100141"))!, api, [tin], { runAgentTurn: fake, timeoutMs: 5_000 });

    assert.equal(sent.length, 2);
    assert.ok(sent[0]!.at <= agentDone, "đoạn 1 đi trước khi agent xong");
    const hist = await db.getDb().all<{ role: string; content: string }>("SELECT role, content FROM messages WHERE account_id = ? ORDER BY id", ["100141"]);
    assert.deepEqual(hist.map((h) => h.role), ["user", "assistant", "assistant"]);
    const parts = (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'bot_reply' ORDER BY id")).map((r) => JSON.parse(r.payload) as { part: number; idempotency_key: string });
    assert.deepEqual(parts.map((p) => p.part), [1, 2]);
    assert.equal(new Set(parts.map((p) => p.idempotency_key)).size, 2);
  });
});
