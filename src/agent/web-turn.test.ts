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

let ownerBlock: import("../config/owner-agent-block.js").OwnerAgentBlock;
const envelope = (over: Json = {}) => ({ ...structuredClone(fx("turn.twinchat").request.body), tenant: { key_id: 7 }, ...over });

before(async () => {
  dataDir = setupTestEnv();
  loop = await import("./agent-loop.js");
  web = await import("./web-turn.js");
  store = await import("../brain-core/packs/store.js");
  const oab = await import("../config/owner-agent-block.js");
  ownerBlock = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent").account.owner_agent)).block!;
  account.ownerAgent = ownerBlock;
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
    assert.deepEqual(web.webAxisOf(tc, 7, ownerBlock).modes, ["notebook", "sales"]);
    const gpt = web.webTurnEnvelopeSchema.parse(fx("turn.gpt").request.body);
    const ax = web.webAxisOf(gpt, 7);
    assert.deepEqual({ role: ax.role, modes: ax.modes, blocks: ax.blocks }, fx("turn.gpt").expect);
    assert.deepEqual(web.webAxisOf({ ...tc, modes: ["sales", "hack"] }, 7, ownerBlock).modes, ["sales"]);
    assert.equal(web.webAxisOf(tc, 7, ownerBlock).capture.remember, false, "không ghi nhớ vào sổ từ web");
    // S90-A5: role=owner + hash hợp lệ nhưng KHÔNG phải principal của số ⇒ khách; không có khối chủ ⇒ khách
    const other = { ...tc, principal: { ...tc.principal, user_hash: "ab".repeat(32) } };
    assert.equal(web.webAxisOf(other, 7, ownerBlock).role, "customer", "hash lạ tự xưng owner ⇒ khách");
    assert.equal(web.webAxisOf(tc, 7).role, "customer", "không có khối chủ ⇒ khách");
    assert.equal(web.webAxisOf(tc, 7, { ...ownerBlock, enabled: false }).role, "customer", "khối chủ tắt ⇒ khách");
    assert.equal(web.webTurnEnvelopeSchema.safeParse({ ...fx("turn.twinchat").request.body, surface: "zalo_personal" }).success, false);
  });

  it("S89-B5: focus.notebook_id chỉ thành focusNotebookId cho chủ/nhân sự có mode notebook; dòng nhắc vào prompt", async () => {
    const tc = web.webTurnEnvelopeSchema.parse({ ...fx("turn.twinchat").request.body, focus: { notebook_id: 77 } });
    assert.equal(web.webAxisOf(tc, 7, ownerBlock).focusNotebookId, 77);
    assert.equal(web.webAxisOf({ ...tc, modes: ["sales"] }, 7, ownerBlock).focusNotebookId, undefined, "không có mode notebook ⇒ bỏ focus");
    assert.equal(web.webAxisOf(tc, 7).focusNotebookId, undefined, "khách ⇒ bỏ focus");
    assert.equal(web.webAxisOf({ ...tc, focus: { notebook_id: 0 } }, 7, ownerBlock).focusNotebookId, undefined);
    const prompt = await import("./owner-agent-prompt.js");
    const owner = prompt.axisPersonaSections(web.webAxisOf(tc, 7, ownerBlock));
    assert.ok(owner.includes(prompt.focusNoteLine(77)));
    assert.ok(!prompt.axisPersonaSections(web.webAxisOf({ ...tc, focus: undefined }, 7, ownerBlock)).some((s) => s.includes("sổ tri thức đã chọn")));
  });

  it("W-T3: vai owner với hash sai ⇒ khách + sự kiện role_downgraded owner_hash_mismatch (không lộ hash); hash đúng ⇒ không có sự kiện", async () => {
    const wrong = web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_downgrade_00001", principal: { ...envelope().principal, user_hash: "ab".repeat(32) } }));
    const frames: Json[] = [];
    const out = await web.runWebTurn(wrong, account, (f) => frames.push(f), { resolveModel: () => scripted([]), probe: async () => [] });
    assert.equal(out.axis.role, "customer");
    const ev = frames.find((f) => f.type === "twin_event" && f.event === "role_downgraded");
    assert.ok(ev, "có sự kiện hạ vai");
    assert.deepEqual(ev!.data, { requested: "owner", effective: "customer", reason: "owner_hash_mismatch" });
    assert.ok(!JSON.stringify(frames).includes("ab".repeat(32)), "không lộ hash trong khung nào");
    const right = web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_downgrade_00002" }));
    const ok: Json[] = [];
    const out2 = await web.runWebTurn(right, account, (f) => ok.push(f), { resolveModel: () => scripted([]), probe: async () => [] });
    assert.equal(out2.axis.role, "owner");
    assert.ok(!ok.some((f) => f.event === "role_downgraded"));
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

  it("twin-stream@1 (S89-S2): twin_event sống theo thứ tự - turn_started, context_ready, tool_started, tool_done - trước final_done; seq tăng; không UID thô", async () => {
    const frames: Json[] = [];
    const env = web.webTurnEnvelopeSchema.parse(envelope());
    const out = await web.runWebTurn(env, account, (f) => frames.push(f), { resolveModel: () => scripted([]) });
    assert.ok(out.ok);
    const ev = frames.filter((f) => f.type === "twin_event");
    assert.deepEqual(ev.map((e) => e.event), ["turn_started", "context_ready", "tool_started", "tool_done"]);
    assert.deepEqual(ev.map((e) => e.seq), [0, 1, 2, 3], "một seq tăng dần");
    for (let i = 1; i < ev.length; i++) assert.ok(ev[i]!.at_ms >= ev[i - 1]!.at_ms, "at_ms không lùi");
    for (const e of ev) assert.equal(e.event_type, e.event, "event_type phản chiếu event");
    // nests into the existing Twin Event Stream shape (TwinChat ingest + TwinEventTimeline)
    assert.equal(new Set(ev.map((e) => e.event_uuid)).size, ev.length, "event_uuid duy nhất");
    for (const e of ev) assert.deepEqual([e.event_source, typeof e.created_epoch_ms, e.payload.stage], ["cell", "number", e.event]);
    assert.equal(ev[3]!.payload.duration_ms, ev[3]!.data.ms);
    assert.equal(ev[2]!.data.tool, "biz_sales");
    assert.equal(ev[3]!.data.ok, true);
    assert.equal(typeof ev[3]!.data.ms, "number");
    assert.equal(ev[0]!.data.role, "owner");
    assert.ok(typeof ev[1]!.data.memory_facts === "number" && typeof ev[1]!.data.knowledge_hits === "number");
    const types = frames.map((f) => f.type);
    assert.ok(types.indexOf("twin_event") > types.indexOf("final_started"), "sau final_started");
    assert.ok(types.lastIndexOf("twin_event") < types.indexOf("final_done"), "trước final_done");
    assert.doesNotMatch(JSON.stringify(ev), /1234567890123456789/, "không UID thô trong sự kiện");
  });

  // [2026-10-08 02:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-6 — lượt web truyền meta vào runAgentTurn (scenario_hint ⇒ nhật ký nhận diện, như Zalo)
  it("G-6: lượt web đưa meta cho agent-loop để ghi nhật ký nhận diện + L4", async () => {
    let gotMeta: unknown = null;
    const run = (async (p: { meta?: unknown }) => {
      gotMeta = p.meta;
      return { text: "Xong.", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: "m", costUsd: 0 }, replyKind: "agent" };
    }) as never;
    const out = await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_meta_turn_000001" })), account, () => {}, { run });
    assert.ok(out.ok);
    assert.ok(gotMeta && typeof gotMeta === "object", "meta là object agent-loop điền vào");
  });

  it("twin-stream@1: final_keepalive khi lượt im lặng quá hạn; không có gì sau end", async () => {
    const frames: Json[] = [];
    const env = web.webTurnEnvelopeSchema.parse(envelope());
    const slow = (async () => {
      await new Promise((r) => setTimeout(r, 160));
      return { text: "Xong.", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: "m", costUsd: 0 }, replyKind: "agent" };
    }) as never;
    const out = await web.runWebTurn(env, account, (f) => frames.push(f), { run: slow, keepaliveMs: 40 });
    assert.ok(out.ok);
    const types = frames.map((f) => f.type);
    assert.ok(types.filter((t) => t === "final_keepalive").length >= 1, "có keepalive");
    assert.equal(types.at(-1), "end");
    assert.ok(types.lastIndexOf("final_keepalive") < types.indexOf("final_done"), "keepalive dừng trước final_done");
    const quick = [] as Json[];
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_quick_turn_00001" })), account, (f) => quick.push(f), { resolveModel: () => scripted([]) });
    assert.equal(quick.filter((f) => f.type === "final_keepalive").length, 0, "lượt nhanh không keepalive");
  });

  it("vertical (S89-B1): luật cho khách ⇒ chỉ tool web, thêm lời miễn trừ từ cell (cả trong token lẫn answer_md); id lạ / sai vai bị từ chối trước khi tốn lượt", async () => {
    const offered: string[][] = [];
    const base = fx("turn.gpt").request.body; // customer
    const frames: Json[] = [];
    const out = await web.runWebTurn(web.webTurnEnvelopeSchema.parse({ ...base, vertical: "law" }), account, (f) => frames.push(f), { resolveModel: () => scripted(offered) });
    assert.ok(out.ok);
    assert.deepEqual([...offered[0]!].sort(), ["get_datetime", "web_fetch", "web_search"], "đúng danh sách của recipe");
    const done = frames.find((f) => f.type === "final_done")!;
    assert.match(String(done.answer_md), /📜 \*Thông tin tham khảo/);
    assert.equal(frames.filter((f) => f.type === "final_token").map((f) => f.delta).join(""), done.answer_md, "token cộng lại = answer_md kể cả lời miễn trừ");
    assert.equal(out.axis.vertical?.id, "law");

    const unknown: Json[] = [];
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse({ ...base, vertical: "khong_co" }), account, (f) => unknown.push(f), { resolveModel: () => scripted([]) });
    assert.equal(unknown.find((f) => f.type === "error")!.code, "vertical_unknown");
    assert.equal(unknown.at(-1)!.type, "end");
    assert.ok(!unknown.some((f) => f.type === "final_token"), "không tốn lượt");

    const forbidden: Json[] = [];
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse({ ...base, vertical: "woo_bizops" }), account, (f) => forbidden.push(f), { resolveModel: () => scripted([]) });
    assert.equal(forbidden.find((f) => f.type === "error")!.code, "vertical_forbidden");
  });

  it("vertical (S89-B1): woo_bizops cho chủ ⇒ tool số liệu, không có web; recipe đi vào prompt", async () => {
    const offered: string[][] = [];
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        offered.push((o.tools ?? []).map((t) => t.name));
        prompts.push(JSON.stringify(o.prompt));
        return thanhKetQuaStream(answer("Doanh số tuần này 40 đơn."));
      },
    });
    const out = await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ vertical: "woo_bizops" })), account, () => {}, { resolveModel: () => model });
    assert.ok(out.ok);
    assert.ok(offered[0]!.includes("biz_sales") && !offered[0]!.includes("web_search") && !offered[0]!.includes("notebook_search"));
    assert.match(prompts[0]!, /SỐ LIỆU KINH DOANH/);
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

describe("web thread label (Sessions list)", () => {
  it("thread web đặt tên theo bề mặt, không để trống", () => {
    assert.equal(web.webThreadLabel("web:gpt:abc"), "Web · /gpt/");
    assert.equal(web.webThreadLabel("web:twinchat:xyz"), "Web · TwinChat");
    assert.equal(web.webThreadLabel("lạ"), "Web");
  });
});

describe("S89-Q2 - final_done mang gợi ý tra sổ", () => {
  it("có gợi ý ⇒ final_done.suggestions; không có ⇒ không có khoá; dò nhận đúng câu hỏi", async () => {
    const asked: string[] = [];
    const sug = [{ kind: "notebook" as const, scope: "mine" as const, notebook_id: 50, label: "Baby Coach", hits: 9, ask: "q" }];
    const frames: Json[] = [];
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_sugg_turn_000001" })), account, (f) => frames.push(f), {
      resolveModel: () => scripted([]),
      probe: async (_ax, q) => (asked.push(q), sug),
    });
    const done = frames.find((f) => f.type === "final_done")!;
    assert.deepEqual(done.suggestions, sug);
    assert.equal(asked.length, 1);
    assert.ok(asked[0]!.length > 0, "câu hỏi của lượt");
    const none: Json[] = [];
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_sugg_turn_000002" })), account, (f) => none.push(f), { resolveModel: () => scripted([]), probe: async () => [] });
    assert.ok(!("suggestions" in none.find((f) => f.type === "final_done")!));
  });
});
