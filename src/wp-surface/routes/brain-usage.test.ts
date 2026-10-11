import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * `/wp/brain/usage|uptime|alerts` (PHASE-0.85 §Z6, C85-5/C85-6). Scan JSON
 * không được lẫn text tin nhắn/prompt (R-BC-10) - `tool_calls`/`text`/`reasoning`
 * của agent_steps KHÔNG được select ở route này, chỉ kiểm bằng cách chuỗi thô
 * gửi trong test không xuất hiện lại trong response.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let A: string;
let turnId: number;
const SECRET_MESSAGE_TEXT = "noi-dung-tin-nhan-tuyet-mat-khong-duoc-lo";

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  A = await createTenantAccount(app, 111, "A", "acc-usage-a");
  await createTenantAccount(app, 222, "C", "acc-usage-c");

  const usage = await import("../../conversation/usage-store.js");
  const turnMeta = await import("../../brain-core/trace/turn-meta.js");
  const toolUsage = await import("../../brain-core/usage/tool-usage.js");
  const traces = await import("../../agent/agent-trace-store.js");

  turnId = await usage.openAgentTurn(A, "1001");
  await usage.finishAgentTurn(turnId, { inputTokens: 100, outputTokens: 20, totalTokens: 120, steps: 1, model: "m" });
  await turnMeta.saveTurnMeta(turnId, {
    reply_kind: "agent",
    guru: { source: "bundle", ref: "guru:1", etag: "e", instruction_chars: 10 },
    llm: { provider: "openrouter", model: "m", purpose: "bot_zalo", cost_usd: 0.01, http: 200 },
    spans: { t_ctx_ready: 1200, t_first_token: 2100 },
  });
  await traces.saveTurnTrace(turnId, [
    { stepNumber: 1, attempt: 1, text: SECRET_MESSAGE_TEXT, reasoning: "", toolCalls: [], toolResults: [], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 100, outputTokens: 20 } as never,
  ]);
  await toolUsage.recordToolUsage({
    tenantId: 111,
    accountId: A,
    threadId: "1001",
    turnId,
    callId: "1",
    tool: "create_image",
    provider: "image_gen",
    unit: "image",
    units: 1,
    providerCostUsd: 0.03,
    latencyMs: 5000,
    ok: true,
  });

  const accountStore = await import("../../config/account-store.js");
  await accountStore.setAccountStatus(A, "connected");
});

after(async () => {
  await ctx.close();
});

const get = (path: string, keyId = 111) => app.request(path, { headers: hdr(keyId) });

describe("GET /wp/brain/usage", () => {
  it("group=turn (mặc định): kèm tools[] từ tool_usage, KHÔNG lộ text step", async () => {
    const res = await get("/wp/brain/usage");
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(SECRET_MESSAGE_TEXT), "text step KHÔNG được lọt vào route usage");
    const body = JSON.parse(raw) as { ok: boolean; group: string; items: { turn_id: number; tools: { tool: string; ok: boolean }[]; reply_kind: string; guru_ref: string; spans: Record<string, number> | null }[] };
    assert.equal(body.group, "turn");
    const item = body.items.find((i) => i.turn_id === turnId);
    assert.ok(item, "phải thấy đúng lượt vừa tạo");
    assert.equal(item!.reply_kind, "agent");
    assert.equal(item!.guru_ref, "guru:1");
    assert.equal(item!.tools.length, 1);
    assert.equal(item!.tools[0]!.tool, "create_image");
    assert.equal(item!.tools[0]!.ok, true);
    assert.deepEqual(item!.spans, { t_ctx_ready: 1200, t_first_token: 2100 }, "TurnDetailSheet cần spans để vẽ dòng thời gian");
  });

  it("group=turn: lượt không có spans (meta cũ hoặc chưa từng ghi) -> spans null, không throw", async () => {
    const usage = await import("../../conversation/usage-store.js");
    const noSpansTurnId = await usage.openAgentTurn(A, "1002");
    await usage.finishAgentTurn(noSpansTurnId, { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" });
    // Không gọi saveTurnMeta() - mô phỏng lượt trước khi có trường spans, hoặc lượt hỏng trước khi ghi meta.
    const res = await get("/wp/brain/usage");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { items: { turn_id: number; spans: Record<string, number> | null }[] };
    const item = body.items.find((i) => i.turn_id === noSpansTurnId);
    assert.ok(item);
    assert.equal(item!.spans, null);
  });

  it("group=thread: gộp theo (account, thread), tools{} cộng dồn units", async () => {
    const res = await get("/wp/brain/usage?group=thread");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { items: { thread_id: string; tools: Record<string, number>; turns: number }[] };
    const row = body.items.find((i) => i.thread_id === "1001");
    assert.ok(row);
    assert.equal(row!.tools.create_image, 1);
    assert.equal(row!.turns, 1);
  });

  it("group=day: đếm reply_kind theo ngày", async () => {
    const res = await get("/wp/brain/usage?group=day");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { items: { day: string; agent: number }[] };
    assert.ok(body.items.some((d) => d.agent >= 1));
  });

  it("tenant khác không thấy lượt của tenant 111", async () => {
    const res = await get("/wp/brain/usage", 222);
    const body = (await res.json()) as { items: { turn_id: number }[] };
    assert.ok(!body.items.some((i) => i.turn_id === turnId));
  });
});

describe("GET /wp/brain/uptime", () => {
  it("trả uptime_pct + days[], account đã connected", async () => {
    const res = await get("/wp/brain/uptime");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accounts: { account_id: string; window: { uptime_pct: number }; days: unknown[] }[] };
    const row = body.accounts.find((a) => a.account_id === A);
    assert.ok(row);
    assert.ok(row!.window.uptime_pct >= 0);
    assert.ok(Array.isArray(row!.days));
  });
});

describe("GET /wp/brain/alerts", () => {
  it("chưa có cảnh báo nào -> mảng rỗng, không lỗi", async () => {
    const res = await get("/wp/brain/alerts");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; alerts: unknown[] };
    assert.equal(body.ok, true);
    assert.deepEqual(body.alerts, []);
  });
});
