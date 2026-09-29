import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { MockLanguageModelV4 } from "ai/test";
import { bootWpTest, CELL_SECRET, createTenantAccount, expectJson, hdr, outboxRows, settle, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../../agent/streaming-model-test-helper.js";

/**
 * PHASE-0.80 doc 26 OB-7 — POST /wp/brain/test-turn ("Thử bot"): chạy VÒNG LẶP AGENT THẬT với model giả,
 * rồi chứng minh không có hệ quả: tool hành động (save_memory) chỉ được giả lập, không có dòng nào
 * vào messages/threads/agent_turns/agent_steps/memories, outbox rỗng, Hub không nhận event nào.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let A: string;
let modelCalls = 0;

const usage = { inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 12, text: 12, reasoning: 0 } };
const toolCall = () => ({
  content: [{ type: "tool-call" as const, toolCallId: "c1", toolName: "save_memory", input: JSON.stringify({ action: "them", about: "sender", content: "khách thích phở" }) }],
  finishReason: "tool-calls" as const,
  usage,
  warnings: [],
});
const answer = () => ({ content: [{ type: "text" as const, text: "Dạ shop mở cửa 8h–21h ạ." }], finishReason: "stop" as const, usage, warnings: [] });

function mockModel() {
  let n = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      modelCalls++;
      const r = n++ === 0 ? toolCall() : answer();
      return thanhKetQuaStream(r as unknown as KetQuaGenerate);
    },
  });
}

async function counts(): Promise<Record<string, number>> {
  const { getDb } = await import("../../db/index.js");
  const out: Record<string, number> = {};
  for (const t of ["messages", "threads", "agent_turns", "agent_steps", "memories", "scheduled_jobs"]) {
    const row = await getDb().get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`);
    out[t] = Number(row?.n ?? 0);
  }
  return out;
}

before(async () => {
  ctx = await bootWpTest();
  const { buildWpApp } = await import("../app.js");
  const { makeBrainTestTurnRoutes } = await import("./brain-test-turn.js");
  app = buildWpApp({
    cellSecret: () => CELL_SECRET,
    brainTestTurn: makeBrainTestTurnRoutes({ resolveModel: (() => mockModel()) as never }),
  });
  A = await createTenantAccount(app, 111, "CSKH", "acc-a");
  await createTenantAccount(app, 222, "Khác", "acc-z");
  // PHASE-0.81 A2.4: tenant cần snapshot C-1 còn hạn mới "sẽ trả lời"
  const { putSnapshot } = await import("../../brain-core/entitlement/store.js");
  const { tenantSnapshotSchema } = await import("../../brain-core/entitlement/schema.js");
  const { s81Body } = await import("../../brain-core/s81-fixture.js");
  await putSnapshot(tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: 111, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  ctx.fake.setApi(A, {});
});

after(async () => {
  await ctx.close();
});

const post = (keyId: number, query: string, body: unknown) =>
  app.request(`/wp/brain/test-turn${query}`, { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });

describe("POST /wp/brain/test-turn", () => {
  it("chạy lượt thật nhưng chỉ giả lập tool và không ghi hội thoại, outbox hay memory", async () => {
    const before = await counts();
    const outBefore = (await outboxRows()).length;
    const postsBefore = ctx.posts.length;
    const r = await expectJson<Record<string, any>>(await post(111, `?accountId=${A}`, { text: "shop mở cửa mấy giờ?" }), 200);
    assert.equal(r.ok, true);
    assert.equal(r.source, "test");
    assert.equal(r.engine, "zalo_hub");
    assert.equal(r.reply, "Dạ shop mở cửa 8h–21h ạ.");
    assert.deepEqual(r.meta.simulated_tools.map((s: { name: string }) => s.name), ["save_memory"]);
    assert.ok(r.meta.total_tokens > 0);
    await settle();
    assert.deepEqual(await counts(), before, "không dòng nào vào bảng hội thoại/trace/memory/lịch");
    // PHASE-0.81 A3.5b: chỉ event usage có chi phí (C-3 `purpose=test_turn`, không relay về CRM) - không bot_reply/usage cũ
    const moi = (await outboxRows()).slice(outBefore);
    assert.deepEqual(moi.map((r) => r.event), ["llm_usage"], "outbox chỉ có llm_usage của lượt thử");
    assert.equal(moi[0]!.payload.purpose, "test_turn");
    assert.equal(ctx.posts.length, postsBefore, "Hub không nhận event nào");
  });

  it("báo khách thật lúc này có nhận trả lời không, và vì sao", async () => {
    const ok = await expectJson<Record<string, any>>(await post(111, `?accountId=${A}`, { text: "chào" }), 200);
    assert.equal(ok.would_reply, true);
    const { getDb } = await import("../../db/index.js");
    await getDb().run("UPDATE accounts SET mode = 'manual' WHERE id = ?", [A]);
    ctx.fake.setApi(A, undefined as never);
    const silent = await expectJson<Record<string, any>>(await post(111, `?accountId=${A}`, { text: "chào" }), 200);
    assert.equal(silent.would_reply, false);
    const codes = silent.silence.map((s: { code: string }) => s.code);
    assert.ok(codes.includes("mode_manual"), JSON.stringify(codes));
    assert.ok(silent.silence.every((s: { message: string }) => s.message.length > 0));
    assert.ok(silent.reply.length > 0, "vẫn cho xem câu bot sẽ nói");
    await getDb().run("UPDATE accounts SET mode = 'auto' WHERE id = ?", [A]);
    ctx.fake.setApi(A, {});
  });

  it("số của tenant khác ⇒ 404; thiếu text ⇒ 400; account lấy được từ body khi không có query", async () => {
    const res = await post(222, `?accountId=${A}`, { text: "x" });
    assert.equal(res.status, 404);
    assert.equal((await post(111, `?accountId=${A}`, { text: "" })).status, 400);
    const r = await expectJson<Record<string, any>>(await post(111, "", { account_id: A, text: "chào" }), 200);
    assert.equal(r.ok, true);
  });

  it("chỉ một lượt thử cùng lúc mỗi tenant", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { buildWpApp } = await import("../app.js");
    const { makeBrainTestTurnRoutes } = await import("./brain-test-turn.js");
    const slow = buildWpApp({
      cellSecret: () => CELL_SECRET,
      brainTestTurn: makeBrainTestTurnRoutes({
        runAgentTurn: (async () => { await gate; return { text: "ok", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1 } }; }) as never,
      }),
    });
    const first = slow.request(`/wp/brain/test-turn?accountId=${A}`, { method: "POST", headers: hdr(111), body: JSON.stringify({ text: "a" }) });
    await new Promise((r) => setTimeout(r, 20));
    const second = await slow.request(`/wp/brain/test-turn?accountId=${A}`, { method: "POST", headers: hdr(111), body: JSON.stringify({ text: "b" }) });
    assert.equal(second.status, 409);
    release();
    assert.equal((await first).status, 200);
  });
});

void modelCalls;
