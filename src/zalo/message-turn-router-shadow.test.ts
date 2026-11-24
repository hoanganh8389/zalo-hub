// @axis twin-agent-axis@1 surface zalo_personal
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { AgentTurnParams, runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";
import { s81Body } from "../brain-core/s81-fixture.js";

/**
 * PHASE-0.89 S89-R4: the Turn Router on a Zalo turn is SHADOW ONLY and only for owner/staff:
 *   - mode off ⇒ no side call, no `route` in the trace meta
 *   - mode shadow/on + owner turn ⇒ one classification beside the turn; the reply path is untouched (the agent gets NO `route` in its axis);
 *     the meta records what it said and how it compared with the tools the turn used (no text, no ids)
 *   - a customer turn is never classified
 *   - a failing classifier never breaks the turn
 */
let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accounts: typeof import("../config/account-store.js");
let db: typeof import("../db/index.js");

const KEY = 7;
const ACC = "100002";
const OWNER = "1234567890123456789";
const HASH = "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a00";

const api = {
  getOwnId: () => "self-1",
  sendMessage: async () => ({ msgId: "m-out" }),
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;
const noop = async () => {};
const seams = { persistImages: noop, transcribeVoice: noop, readDocuments: noop, resolveStickers: noop } as unknown as Record<string, never>;

const tin = (over: Partial<ParsedMessage>): ParsedMessage => ({
  accountId: ACC, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Chủ",
  text: "", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {}, ...over,
});

let last: AgentTurnParams | undefined;
const fakeAgent: typeof runAgentTurnFn = async (p) => {
  last = p;
  return { text: "Dạ.", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" }, replyKind: "agent" };
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  processor = await import("./message-turn-processor.js");
  accounts = await import("../config/account-store.js");
  db = await import("../db/index.js");
  const sink = await import("../hub-sink/hub-sink.js");
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(KEY, "b2i_test");
  const schema = await import("../brain-core/entitlement/schema.js");
  const ent = await import("../brain-core/entitlement/store.js");
  await ent.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  await accounts.createAccount({ id: ACC, label: "Shop Hoa", tenantId: KEY });
  await accounts.updateAccount(ACC, {
    ownerUserId: OWNER,
    ownerAgent: { enabled: true, principal: { userHash: HASH, modes: ["notebook"], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "" },
  });
  sink.configureHubSink({ post: async () => { throw new Error("offline"); }, clientOptions: { cellSecret: "s", fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch } });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  last = undefined;
});

const ROUTE = JSON.stringify({ needs: ["notebook"], action: false, confidence: 0.9, reason_code: "asks_notes" });
let calls = 0;
const gen = (text: string) => async () => {
  calls++;
  return text;
};
const metaOfLastTurn = async () => JSON.parse((await db.getDb().get<{ meta: string }>("SELECT meta FROM agent_turns ORDER BY id DESC LIMIT 1"))!.meta) as Record<string, any>;
const run = async (batch: ParsedMessage[], opts: Record<string, unknown>) => processor.processBatch((await accounts.getAccount(ACC))!, api, batch, { runAgentTurn: fakeAgent, timeoutMs: 5_000, ...seams, ...opts } as never);

describe("Zalo Turn Router · shadow (S89-R4)", () => {
  it("off ⇒ no classification, no route in meta", async () => {
    calls = 0;
    await run([tin({ msgId: "r1", text: "Tìm giúp mình hợp đồng ABC trong sổ ghi chú" })], { routerMode: "off", routeGenerate: gen(ROUTE) });
    assert.equal(calls, 0);
    assert.equal((await metaOfLastTurn()).route, undefined);
  });

  it("shadow + owner ⇒ one classification beside the turn; recorded, never applied (axis.route stays unset)", async () => {
    calls = 0;
    await run([tin({ msgId: "r2", text: "Tìm giúp mình hợp đồng ABC trong sổ ghi chú" })], { routerMode: "shadow", routeGenerate: gen(ROUTE) });
    assert.equal(calls, 1);
    assert.equal(last?.axis?.route, undefined, "the reply path is untouched");
    const r = (await metaOfLastTurn()).route;
    assert.equal(r.mode, "shadow");
    assert.deepEqual(r.needs, ["notebook"]);
    assert.equal(r.reason_code, "asks_notes");
    assert.deepEqual([r.missed, r.unused], [[], ["notebook"]], "the fake turn used no tool: the route asked for the notebook and the turn skipped it");
    assert.ok(!JSON.stringify(r).includes("hợp đồng"), "no message text in the trace");
  });

  it("mode on is still shadow on Zalo", async () => {
    calls = 0;
    await run([tin({ msgId: "r3", text: "Tìm giúp mình hợp đồng ABC trong sổ ghi chú" })], { routerMode: "on", routeGenerate: gen(ROUTE) });
    assert.equal(calls, 1);
    assert.equal(last?.axis?.route, undefined);
    assert.equal((await metaOfLastTurn()).route.mode, "shadow");
  });

  it("a customer turn is never classified", async () => {
    calls = 0;
    await run([tin({ senderId: "8123456789", threadId: "8123456789", msgId: "r4", text: "Shop còn hoa hồng không?" })], { routerMode: "shadow", routeGenerate: gen(ROUTE) });
    assert.equal(calls, 0);
    assert.equal(last?.axis?.role, "customer");
    assert.equal((await metaOfLastTurn()).route, undefined);
  });

  it("a failing or garbage classifier never breaks the turn; the skip is recorded", async () => {
    await run([tin({ msgId: "r5", text: "Tìm giúp mình hợp đồng ABC trong sổ ghi chú" })], {
      routerMode: "shadow",
      routeGenerate: async () => {
        throw new Error("router model down");
      },
    });
    assert.equal(last?.batch.length, 1, "the agent still ran");
    assert.equal((await metaOfLastTurn()).route.skipped, "error");
    await run([tin({ msgId: "r6", text: "Tìm giúp mình hợp đồng ABC trong sổ ghi chú" })], { routerMode: "shadow", routeGenerate: gen("không phải JSON") });
    assert.equal((await metaOfLastTurn()).route.skipped, "error");
  });
});
