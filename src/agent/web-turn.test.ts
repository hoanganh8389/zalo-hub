// @axis twin-agent-axis@1 surface twinchat,gpt
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { ThreadType, type API } from "zca-js";
import { taaDir } from "../../contracts/checksum.js";
import type { AccountConfig } from "../config/account-store.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { StepTrace } from "./agent-step-trace.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "./streaming-model-test-helper.js";
import type { TurnAxis } from "./turn-axis.js";

/**
 * PHASE-0.87 BC-8 - TwinChat / Twin GPT run the SAME `runAgentTurn` as Zalo (web ChannelPort): same principal + same
 * question ⇒ same `packs_read` on both surfaces; web never gets Zalo tools; the envelope fails closed to customer; the
 * frames come in contract order and `final_done` carries `answer_md` + `packs_read`.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let loop: typeof import("./agent-loop.js");
let web: typeof import("./web-turn.js");
let store: typeof import("../brain-core/packs/store.js");

const HASH = "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a00";
const account: AccountConfig = {
  id: "100001", label: "Shop Hoa", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "1234567890123456789", autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};

const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const callSales = (): KetQuaGenerate =>
  ({ content: [{ type: "tool-call", toolCallId: "c1", toolName: "biz_sales", input: JSON.stringify({ range: "this_month" }) }], finishReason: "tool-calls", usage: USAGE, warnings: [] }) as never;
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

/** Model that calls biz_sales once then answers; records the tool names it was offered */
function scripted(offered: string[][]) {
  let n = 0;
  return new MockLanguageModelV4({
    doStream: async (o) => {
      offered.push((o.tools ?? []).map((t) => t.name));
      return thanhKetQuaStream(n++ === 0 && offered.at(-1)!.includes("biz_sales") ? callSales() : answer("Tháng này **40 đơn**.\n\nThực thu 3.900.000 đ."));
    },
  });
}

const envelope = (over: Json = {}) => ({ ...structuredClone(fx("turn.twinchat").request.body), tenant: { key_id: 7 }, ...over });

before(async () => {
  dataDir = setupTestEnv();
  loop = await import("./agent-loop.js");
  web = await import("./web-turn.js");
  store = await import("../brain-core/packs/store.js");
  const items = await import("../brain-core/packs/pack-items.js");
  const sales = fx("packs.business.pages").pages.sales;
  await store.replacePack(0, account.id, { kind: "sales", userHash: HASH, version: sales.version, asOf: sales.as_of, items: items.cleanPackItems("sales", sales.items) });
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("web turn (BC-8)", () => {
  it("envelope fixtures parse; owner thiếu user_hash ⇒ customer (fail closed), mode lạ bị bỏ", () => {
    const tc = web.webTurnEnvelopeSchema.parse(fx("turn.twinchat").request.body);
    assert.deepEqual(web.webAxisOf(tc, 7).modes, ["notebook", "sales"]);
    const gpt = web.webTurnEnvelopeSchema.parse(fx("turn.gpt").request.body);
    const ax = web.webAxisOf(gpt, 7);
    assert.deepEqual({ role: ax.role, modes: ax.modes, blocks: ax.blocks }, fx("turn.gpt").expect);
    assert.deepEqual(web.webAxisOf({ ...tc, modes: ["sales", "hack"] }, 7).modes, ["sales"]);
    assert.equal(web.webAxisOf(tc, 7).capture.remember, false, "không ghi nhớ vào sổ từ web");
    assert.equal(web.webTurnEnvelopeSchema.safeParse({ ...fx("turn.twinchat").request.body, surface: "zalo_personal" }).success, false);
  });

  it("PARITY: cùng principal + cùng câu ⇒ lượt Zalo 1-1 và lượt TwinChat cùng packs_read; web không có tool Zalo", async () => {
    const offeredZalo: string[][] = [];
    const zaloAxis: TurnAxis = {
      surface: "zalo_personal", role: "owner", modes: ["notebook", "sales"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "z-1",
      tenantId: 0, accountId: account.id, capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0,
    };
    const msg: ParsedMessage = {
      accountId: account.id, threadId: "1234567890123456789", threadType: ThreadType.User, isGroup: false, senderId: "1234567890123456789",
      senderName: "Chủ", text: "doanh số tháng này thế nào?", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {},
    };
    const trace: StepTrace[] = [];
    await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg], trace, resolveModel: () => scripted(offeredZalo), axis: zaloAxis });

    const offeredWeb: string[][] = [];
    const frames: Json[] = [];
    const env = web.webTurnEnvelopeSchema.parse(envelope());
    const out = await web.runWebTurn(env, account, (f) => frames.push(f), { resolveModel: () => scripted(offeredWeb) });

    assert.ok(out.ok);
    assert.deepEqual(out.axis.packsRead, zaloAxis.packsRead, "cùng packs_read");
    assert.deepEqual(zaloAxis.packsRead.map((p) => p.kind), ["sales"]);
    assert.ok(offeredZalo[0]!.includes("biz_sales") && offeredWeb[0]!.includes("biz_sales"));
    assert.ok(offeredZalo[0]!.includes("send_file") && !offeredWeb[0]!.includes("send_file"), "web không có tool Zalo");
    const types = frames.map((f) => f.type);
    assert.equal(types[0], "final_started");
    assert.deepEqual(types.slice(-2), ["final_done", "end"]);
    assert.ok(types.includes("tool_done"));
    const done = frames.find((f) => f.type === "final_done")!;
    for (const k of fx("turn.twinchat").final_done_keys) assert.ok(k in done, k);
    assert.match(String(done.answer_md), /40 đơn/);
    assert.deepEqual(done.packs_read, zaloAxis.packsRead);
    const tokens = frames.filter((f) => f.type === "final_token").map((f) => f.delta).join("");
    assert.equal(tokens, done.answer_md, "token cộng lại đúng bằng answer_md");
  });

  it("lượt web khách (gpt): không tool chủ, packs_read rỗng", async () => {
    const offered: string[][] = [];
    const env = web.webTurnEnvelopeSchema.parse(fx("turn.gpt").request.body);
    const out = await web.runWebTurn(env, account, () => {}, { resolveModel: () => scripted(offered) });
    assert.ok(out.ok);
    assert.equal(out.axis.role, "customer");
    assert.ok(!offered[0]!.includes("biz_sales") && !offered[0]!.includes("notebook_search"));
    assert.deepEqual(out.axis.packsRead, []);
  });

  it("token stream: đoạn của step gọi tool chưa gửi thì bỏ; đoạn đã xong gửi ngay", () => {
    const frames: Json[] = [];
    const s = web.createWebTokenStream("t", (f) => frames.push(f));
    s.onDelta("Để em xem doanh số");
    s.onStepEnd(true);
    s.onDelta("Tháng này 40 đơn.\n\nThực");
    assert.deepEqual(frames.map((f) => f.delta), ["Tháng này 40 đơn.\n\n"]);
    s.onDelta(" thu 3,9 triệu.");
    s.finish();
    assert.deepEqual(frames.map((f) => f.delta), ["Tháng này 40 đơn.\n\n", "Thực thu 3,9 triệu."]);
    assert.deepEqual(frames.map((f) => f.seq), [0, 1]);
  });

  it("model lỗi ⇒ khung error đủ trường rồi end, không ném", async () => {
    const frames: Json[] = [];
    const env = web.webTurnEnvelopeSchema.parse(envelope());
    const boom = new MockLanguageModelV4({ doStream: async () => { throw new Error("provider down"); } });
    const out = await web.runWebTurn(env, account, (f) => frames.push(f), { resolveModel: () => boom });
    assert.equal(out.ok, false);
    const err = frames.find((f) => f.type === "error")!;
    for (const k of fx("turn.twinchat").error_frame_keys) assert.ok(k in err, k);
    assert.equal(frames.at(-1)!.type, "end");
  });
});

describe("web turn · staff (W2-8 trên web, fixture turn.twinchat.staff)", () => {
  it("staff đúng bundle ⇒ vai staff, mode = gửi ∩ được cấp; hash lạ / hash chủ / không còn mode ⇒ khách", async () => {
    const { ownerAgentBundleSchema, ownerAgentFromBundle } = await import("../config/owner-agent-block.js");
    const block = ownerAgentFromBundle(ownerAgentBundleSchema.parse(fx("bundle.owner_agent.staff").account.owner_agent)).block;
    const f = fx("turn.twinchat.staff");
    const env = web.webTurnEnvelopeSchema.parse(f.request.body);
    const ax = web.webAxisOf(env, 7, block);
    assert.deepEqual({ role: ax.role, modes: ax.modes, blocks: ax.blocks }, f.expect);
    assert.equal(ax.capture.remember, false);
    for (const c of f.cases as Json[]) {
      const e = web.webTurnEnvelopeSchema.parse({ ...f.request.body, principal: { ...f.request.body.principal, user_hash: c.principal_user_hash }, ...(c.modes ? { modes: c.modes } : {}) });
      const a = web.webAxisOf(e, 7, block);
      assert.deepEqual({ role: a.role, modes: a.modes }, c.expect, c.name);
      assert.equal(a.userHash, "", c.name);
    }
    assert.equal(web.webAxisOf(env, 7, null).role, "customer", "số không có khối chủ ⇒ khách");
  });

  it("lượt staff: không có tool chỉ-chủ trong schema", async () => {
    const { ownerAgentBundleSchema, ownerAgentFromBundle } = await import("../config/owner-agent-block.js");
    const registry = await import("./tools/tool-registry.js");
    const block = ownerAgentFromBundle(ownerAgentBundleSchema.parse(fx("bundle.owner_agent.staff").account.owner_agent)).block;
    const ax = web.webAxisOf(web.webTurnEnvelopeSchema.parse(fx("turn.twinchat.staff").request.body), 7, block);
    const keys = registry.listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis: ax, noZalo: true }).map((t) => t.key);
    const ownerOnly = registry.TOOL_DEFINITIONS.filter((d) => d.ownerOnly).map((d) => d.key);
    assert.ok(keys.includes("biz_sales"));
    assert.deepEqual(keys.filter((k) => ownerOnly.includes(k)), []);
  });
});
