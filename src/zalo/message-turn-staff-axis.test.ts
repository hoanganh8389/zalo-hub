// @axis twin-agent-axis@1 surface zalo_personal
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { AgentTurnParams, runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";
import { s81Body } from "../brain-core/s81-fixture.js";
import { ownerAgentBundleSchema, ownerAgentFromBundle } from "../config/owner-agent-block.js";

/**
 * PHASE-0.87 wave 2 W2-10 at the `processBatch` level (fake agent, no provider), bundle `taa/bundle.owner_agent.staff.json`:
 *   - staff A (editor, notebook) 1-1 sends 2 files ⇒ 2 `owner_capture {file}` rows with A's user_hash, `role:"staff"`,
 *     contract owner-capture@1.1.0 (same keys as `taa/owner-capture.staff.json`), idempotency key shape unchanged;
 *   - "ghi nhớ" from A ⇒ `notebook_remember` queues {kind:remember} under A; staff B (remember off) has no such tool;
 *   - staff C (no mode) and A inside a group ⇒ customer, no capture, no owner tools;
 *   - turn-complete of A's turn: role staff + user_hash, contract 1.1.0; meta never carries UID/hash;
 *   - request_deep_analysis never in a staff schema.
 */
type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accounts: typeof import("../config/account-store.js");
let db: typeof import("../db/index.js");
let registry: typeof import("../agent/tools/tool-registry.js");

const KEY = 7;
const ACC = "100001";
const BUNDLE = fx("bundle.owner_agent.staff").account;
const OWNER = BUNDLE.policy.owner_uid as string;
const [SA, SB, SC] = (BUNDLE.owner_agent.staff as { uid: string; user_hash: string }[]);

const api = {
  getOwnId: () => "self-1",
  sendMessage: async () => ({ msgId: "m-out" }),
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;

const noop = async () => {};
const seams = { persistImages: noop, transcribeVoice: noop, readDocuments: noop, resolveStickers: noop } as unknown as Record<string, never>;

function tin(sender: string, over: Partial<ParsedMessage>): ParsedMessage {
  return {
    accountId: ACC, threadId: sender, threadType: ThreadType.User, isGroup: false, senderId: sender, senderName: "Lan",
    text: "", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {}, ...over,
  };
}

let last: AgentTurnParams | undefined;
let toolKeys: string[] = [];
let remember: unknown;
const fakeAgent: typeof runAgentTurnFn = async (p) => {
  last = p;
  const tools = registry.buildAgentTools({ port: { surface: "zalo_personal", zalo: api }, account: p.account, agent: { disabledTools: [] } as never, message: p.batch.at(-1)!, batch: p.batch, axis: p.axis });
  toolKeys = Object.keys(tools);
  if (tools.notebook_remember && /ghi nhớ/.test(p.batch.at(-1)!.text)) {
    remember = await (tools.notebook_remember as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute({ text: "Báo giá chị Lan 20 hộp", title: "Báo giá" }, {});
  }
  return { text: "Dạ đã lưu.", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" }, replyKind: "agent" };
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  processor = await import("./message-turn-processor.js");
  accounts = await import("../config/account-store.js");
  db = await import("../db/index.js");
  registry = await import("../agent/tools/tool-registry.js");
  const sink = await import("../hub-sink/hub-sink.js");
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(KEY, "b2i_test");
  const schema = await import("../brain-core/entitlement/schema.js");
  const ent = await import("../brain-core/entitlement/store.js");
  await ent.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  await accounts.createAccount({ id: ACC, label: "Shop Hoa", tenantId: KEY });
  const { block } = ownerAgentFromBundle(ownerAgentBundleSchema.parse(BUNDLE.owner_agent));
  // deep_analysis cấp cho A để chứng minh tool chỉ-chủ vẫn vắng
  block.staff![0]!.modes.push("deep_analysis");
  await accounts.updateAccount(ACC, { ownerUserId: OWNER, ownerAgent: block });
  sink.configureHubSink({ post: async () => { throw new Error("offline"); }, clientOptions: { cellSecret: "s", fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch } });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  last = undefined;
  toolKeys = [];
  remember = undefined;
  await db.getDb().run("DELETE FROM outbox");
});

const rows = async (event: string) =>
  (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = ? ORDER BY id", [event])).map((r) => JSON.parse(r.payload) as Json);

const run = async (batch: ParsedMessage[]) => processor.processBatch((await accounts.getAccount(ACC))!, api, batch, { runAgentTurn: fakeAgent, timeoutMs: 5_000, ...seams });

describe("processBatch · nhân sự dùng Agent (W2-10)", () => {
  it("A gửi 1 ảnh + 1 PDF ⇒ 2 owner-capture {file} mang hash + role của A, contract 1.1.0, đúng bộ khoá fixture; chạy lại không nhân đôi", async () => {
    const batch = () => [
      tin(SA.uid, { msgId: "msg-a1", images: [{ url: "https://cdn.test/a.jpg" }] }),
      tin(SA.uid, { msgId: "msg-a2", documentUrl: "https://cdn.test/bao-gia-lan.pdf", documentFileName: "bao-gia-lan.pdf" }),
    ];
    await run(batch());
    // [2026-10-27 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 — ONE batch event items[2]; the fixture key set stays, plus ONLY the four additive batch keys (doc 20 §1)
    const caps = (await rows("owner_capture")).filter((c) => c.kind === "file");
    assert.equal(caps.length, 1);
    assert.deepEqual((caps[0]!.items as Record<string, any>[]).map((it) => it.key), [`oc:${KEY}:${ACC}:msg-a1:0`, `oc:${KEY}:${ACC}:msg-a2:0`]);
    const want = fx("owner-capture.staff").request.body as Json;
    const BATCH_KEYS = ["batch_ref", "batch_total", "origin", "overflow"];
    for (const c of caps) {
      assert.equal(c.user_hash, SA.user_hash);
      assert.equal(c.role, "staff");
      assert.equal(c.contract, want.contract);
      const { event: _e, ...wire } = c;
      assert.deepEqual(Object.keys(wire).filter((k) => !BATCH_KEYS.includes(k)).sort(), Object.keys(want).sort());
    }
    assert.equal(last?.axis?.role, "staff");
    assert.match(last?.axis?.captureNote ?? "", /của riêng họ/);
    assert.ok(!toolKeys.includes("request_deep_analysis"), "tool chỉ-chủ vắng dù A có mode deep_analysis");
    await run(batch());
    assert.equal((await rows("owner_capture")).filter((c) => c.kind === "file").length, 1, "replay ⇒ no second batch event");
  });

  it("A nói 'ghi nhớ' ⇒ notebook_remember ghi {kind:remember} dưới hash của A; turn-complete role staff + user_hash 1.1.0", async () => {
    await run([tin(SA.uid, { msgId: "msg-a9", text: "ghi nhớ giúp: báo giá chị Lan" })]);
    assert.ok(toolKeys.includes("notebook_remember") && toolKeys.includes("notebook_search"));
    assert.match(String(remember), /^Đã ghi vào sổ ghi chú ngày \d{2}\/\d{2}\. Trả lời đúng một câu: "✅ Đã ghi vào sổ ghi chú ngày \d{2}\/\d{2} \(Bộ não thứ hai\): “.+”\. Anh nhắn 'mở bản đồ não' để xem lại\." KHÔNG thêm mã sổ tự bịa\.$/);
    const rem = (await rows("owner_capture")).filter((c) => c.kind === "remember");
    assert.equal(rem.length, 1);
    assert.equal(rem[0]!.user_hash, SA.user_hash);
    assert.equal(rem[0]!.role, "staff");
    assert.equal(rem[0]!.idempotency_key, `oc:${KEY}:${ACC}:msg-a9:0:r`);

    const tc = await rows("twin_agent_turn_complete");
    assert.equal(tc.length, 1);
    assert.equal(tc[0]!.role, "staff");
    assert.equal(tc[0]!.user_hash, SA.user_hash);
    assert.equal(tc[0]!.contract, "twin-agent-turn-complete@1.1.0");
    const t = (await db.getDb().get<{ meta: string }>("SELECT meta FROM agent_turns ORDER BY id DESC LIMIT 1"))!;
    assert.equal((JSON.parse(t.meta) as Json).role, "staff");
    assert.ok(!t.meta.includes(SA.uid) && !t.meta.includes(SA.user_hash), "meta không UID/hash");
  });

  it("B (ghi nhớ tắt) ⇒ không có notebook_remember, có biz_sales; file vẫn lưu dưới hash của B", async () => {
    await run([tin(SB.uid, { msgId: "msg-b1", text: "ghi nhớ giúp", documentUrl: "https://cdn.test/b.pdf", documentFileName: "b.pdf" })]);
    assert.ok(!toolKeys.includes("notebook_remember"));
    assert.ok(toolKeys.includes("biz_sales"));
    const caps = await rows("owner_capture");
    assert.deepEqual(caps.map((c) => [c.kind, c.user_hash]), [["file", SB.user_hash]]);
  });

  it("C (không mode) và A trong NHÓM ⇒ khách: không capture, không tool của khối Owner Agent", async () => {
    await run([tin(SC.uid, { msgId: "msg-c1", text: "ghi nhớ giúp", documentUrl: "https://cdn.test/c.pdf", documentFileName: "c.pdf" })]);
    assert.equal(last?.axis?.role, "customer");
    assert.ok(!toolKeys.includes("notebook_remember") && !toolKeys.includes("notebook_search"));
    await run([tin(SA.uid, { isGroup: true, threadType: ThreadType.Group, threadId: "g1", msgId: "g-1", images: [{ url: "https://cdn.test/g.jpg" }] })]);
    assert.equal(last?.axis?.role, "customer");
    assert.equal((await rows("owner_capture")).length, 0);
    const tc = await rows("twin_agent_turn_complete");
    assert.ok(tc.every((t) => t.role === "customer" && !("user_hash" in t) && t.contract === "twin-agent-turn-complete@1.0.0"));
  });

  it("chủ vẫn như đợt 1: capture 1.0.0 không có role", async () => {
    await run([tin(OWNER, { msgId: "msg-o1", documentUrl: "https://cdn.test/o.pdf", documentFileName: "o.pdf" })]);
    const caps = await rows("owner_capture");
    assert.equal(caps.length, 1);
    assert.equal(caps[0]!.contract, "owner-capture@1.0.0");
    assert.equal("role" in caps[0]!, false);
    assert.equal(caps[0]!.user_hash, BUNDLE.owner_agent.principal.user_hash);
  });
});
