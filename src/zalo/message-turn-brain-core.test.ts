import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { AgentTurnParams, runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";
import { s81Body, s81Fixture } from "../brain-core/s81-fixture.js";

/**
 * PHASE-0.81 ở tầng `processBatch` (agent giả, không gọi provider):
 *   A2.4 - snapshot thu hồi giữa lúc routing và lúc chạy ⇒ IM LẶNG (không nhắn câu lỗi), trace `ai_denied:*`, không lùi;
 *   A3.3 - lượt xong ⇒ `agent_turns.cost_usd` + đúng MỘT event `llm_usage` trong outbox, khớp khoá của `usage-batch.json`;
 *   A4.1/A4.2 - `agent_turns.meta` có reply_kind + spans tăng dần + llm.cost_usd;
 *   A3.4 - drain outbox gom `llm_usage` thành một POST `/zalo-hub/usage`; rejected ⇒ dead; 5xx ⇒ giữ.
 */
let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accounts: typeof import("../config/account-store.js");
let store: typeof import("../brain-core/entitlement/store.js");
let schema: typeof import("../brain-core/entitlement/schema.js");
let db: typeof import("../db/index.js");
let sink: typeof import("../hub-sink/hub-sink.js");

const KEY = 123;
const ACC = "100123";
const THREAD = "8123456789";
let sent: string[] = [];

const api = {
  getOwnId: () => "self-1",
  sendMessage: async (payload: { msg: string }) => {
    sent.push(payload.msg);
    return { msgId: `m-${sent.length}` };
  },
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;

const tin = (): ParsedMessage => ({
  accountId: ACC, threadId: THREAD, threadType: ThreadType.User, isGroup: false, senderId: "8123456789", senderName: "Lan",
  text: "shop mở cửa mấy giờ", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {},
});

let lastParams: AgentTurnParams | undefined;
const fakeAgent: typeof runAgentTurnFn = async (p) => {
  lastParams = p;
  p.spans?.mark("t_ctx_ready");
  p.spans?.mark("t_first_token");
  if (p.meta) p.meta.llm = { provider: "openrouter", model: "openai/gpt-4o-mini", purpose: "bot_zalo", cost_usd: null, http: null };
  return {
    text: "Dạ shop mở 8h - 21h ạ.",
    usage: { inputTokens: 1234, outputTokens: 210, totalTokens: 1444, steps: 1, model: "openai/gpt-4o-mini", costUsd: 0.00123, cachedTokens: 0, reasoningTokens: 0 },
    replyKind: "agent",
  };
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  processor = await import("./message-turn-processor.js");
  accounts = await import("../config/account-store.js");
  store = await import("../brain-core/entitlement/store.js");
  schema = await import("../brain-core/entitlement/schema.js");
  db = await import("../db/index.js");
  sink = await import("../hub-sink/hub-sink.js");
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(KEY, "b2i_test");
  await accounts.createAccount({ id: ACC, label: "Bot", tenantId: KEY });
  // Worker không tự gửi trong test: post giả, fetch giả cho lô usage
  sink.configureHubSink({ post: async () => ({ status: 200, body: { ok: true } }), clientOptions: { cellSecret: "s", fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch } });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  sent = [];
  lastParams = undefined;
  await db.getDb().run("DELETE FROM outbox");
});

const snap = (over: Record<string, unknown> = {}) =>
  schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), ...over });

async function lastTurn() {
  return (await db.getDb().get<{ id: number; cost_usd: number | null; meta: string | null }>("SELECT id, cost_usd, meta FROM agent_turns ORDER BY id DESC LIMIT 1"))!;
}

describe("processBatch + brain-core", () => {
  it("A3.3/A4: lượt thành công ⇒ cost_usd, meta (reply_kind, spans tăng dần, llm.cost_usd) và đúng một llm_usage khớp C-3", async () => {
    await store.putSnapshot(snap());
    const cfg = (await accounts.getAccount(ACC))!;
    await processor.processBatch(cfg, api, [tin()], { runAgentTurn: fakeAgent, timeoutMs: 5_000 });
    assert.deepEqual(sent, ["Dạ shop mở 8h - 21h ạ."]);
    assert.ok(lastParams?.meta && lastParams.spans, "processor truyền meta + spans cho agent-loop");
    const t = await lastTurn();
    assert.equal(Number(t.cost_usd), 0.00123);
    const meta = JSON.parse(t.meta!) as Record<string, any>;
    assert.equal(meta.reply_kind, "agent");
    assert.equal(meta.llm.cost_usd, 0.00123);
    assert.equal(meta.llm.http, 200);
    const spans = Object.values(meta.spans as Record<string, number>);
    assert.deepEqual(Object.keys(meta.spans), ["t_recv", "t_batch_close", "t_ctx_ready", "t_first_token", "t_first_send", "t_done"]);
    assert.deepEqual(spans, [...spans].sort((a, b) => a - b));
    const rows = await db.getDb().all<{ event: string; payload: string }>("SELECT event, payload FROM outbox WHERE event = 'llm_usage'");
    assert.equal(rows.length, 1);
    const ev = JSON.parse(rows[0]!.payload) as Record<string, unknown>;
    const want = (s81Body<{ events: Record<string, unknown>[] }>("usage-batch").events)[0]!;
    const { event: _e, ...wire } = ev;
    // [2026-10-13 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — 1.2 chỉ THÊM trường sổ cái vào C-3
    const v12 = ["billed_prompt_tokens", "billed_completion_tokens", "billed_tokens", "revenue_usd", "token_policy_id", "markup_pct", "ledger_seq", "ledger_row_hash", "platform", "channel_ref"]; // PHASE-0.111: + chiều số/kênh (additive)
    assert.deepEqual(Object.keys(wire).sort(), [...Object.keys(want), ...v12].sort());
    assert.equal(ev.request_id, `zh-${KEY}-${ACC}-${t.id}-0`);
    assert.equal(ev.account_id, 100123);
    assert.equal(ev.cost_usd, 0.00123);
    assert.equal(ev.purpose, "bot_zalo");
  });

  it("A2.4: snapshot bị thu hồi trước khi chạy ⇒ im lặng (không gửi gì), meta silent + ai_denied, không gọi agent", async () => {
    await store.putSnapshot(snap({ allowed: false, reason: "plan_expired", updated_at: new Date(Date.now() + 1000).toISOString() }));
    const cfg = (await accounts.getAccount(ACC))!;
    await processor.processBatch(cfg, api, [tin()], { runAgentTurn: fakeAgent, timeoutMs: 5_000 });
    assert.deepEqual(sent, [], "không nhắn câu lỗi cho khách");
    assert.equal(lastParams, undefined, "không gọi model");
    const meta = JSON.parse((await lastTurn()).meta!) as Record<string, unknown>;
    assert.equal(meta.reply_kind, "silent");
    assert.equal(meta.denied, "ai_denied:plan_expired");
    const { tenantDeniedReason } = await import("../tenant/on-behalf-backoff.js");
    assert.equal(tenantDeniedReason(ACC), null, "từ chối của snapshot không lùi theo account - snapshot mới là trả lời ngay");
  });

  it("A3.4: drain gom llm_usage thành MỘT lô; rejected ⇒ dead; 5xx ⇒ giữ pending", async () => {
    const { buildLlmUsageEvent } = await import("../brain-core/usage/usage-event.js");
    const { enqueueOutbox } = await import("../hub-sink/outbox-store.js");
    for (const turn of [1, 2, 3]) {
      await enqueueOutbox(KEY, ACC, buildLlmUsageEvent({ keyId: KEY, accountId: ACC, turnId: 900 + turn, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.001 }, latencyMs: 10 }));
    }
    const calls: { url: string; body: Record<string, any> }[] = [];
    const reply = s81Fixture<{ response: { body: Record<string, unknown> } }>("usage-batch.partial-reject").response.body;
    sink.configureHubSink({
      clientOptions: {
        cellSecret: "s",
        fetchImpl: (async (u: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body)) as Record<string, any>;
          calls.push({ url: String(u), body });
          return Response.json({ ...reply, rejected: [{ request_id: body.events[2].request_id, reason: "account_not_on_cell" }] });
        }) as unknown as typeof fetch,
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    await sink.drainOutbox(new Date(Date.now() + 60_000).toISOString());
    assert.equal(calls.length, 1, "3 event ⇒ 1 lời gọi");
    assert.equal(calls[0]!.url, "http://hub.test/wp-json/bizcity/v1/zalo-hub/usage");
    assert.equal(calls[0]!.body.contract, "bizcity-provider-plane/1.0");
    assert.equal(calls[0]!.body.cell_id, "zh-test-1");
    assert.equal(calls[0]!.body.events.length, 3);
    assert.equal("event" in calls[0]!.body.events[0], false, "thân C-3 không mang trường outbox");
    const st = await db.getDb().all<{ status: string }>("SELECT status FROM outbox WHERE event = 'llm_usage' ORDER BY id");
    assert.deepEqual(st.map((r) => r.status), ["sent", "sent", "dead"]);

    await enqueueOutbox(KEY, ACC, buildLlmUsageEvent({ keyId: KEY, accountId: ACC, turnId: 999, purpose: "summary", provider: "openrouter", model: "m", usage: null, latencyMs: 1 }));
    sink.configureHubSink({ clientOptions: { cellSecret: "s", fetchImpl: (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch } });
    await new Promise((r) => setTimeout(r, 20));
    await sink.drainOutbox(new Date(Date.now() + 60_000).toISOString());
    const last = await db.getDb().get<{ status: string; attempts: number }>("SELECT status, attempts FROM outbox WHERE event = 'llm_usage' ORDER BY id DESC LIMIT 1");
    assert.equal(last!.status, "pending");
    assert.equal(Number(last!.attempts), 1);
  });
});
