import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { s81Body } from "../brain-core/s81-fixture.js";

/**
 * PHASE-0.81 A1.3 (D-S81-1) - thay `llm-provider.test-on-behalf.test.ts`. Lượt của TENANT gọi thẳng OpenRouter bằng
 * khoá nền tảng của cell (cấu hình chung), KHÔNG qua Hub Branch 21: baseURL là của cấu hình chung, không có header
 * header on-behalf của Hub, model = model do `chooseModel` (C-1 + C-2) chọn.
 *
 * `globalThis.fetch` được thay TRƯỚC khi import `llm-provider.ts` (module đó chốt fetch lúc nạp, xem
 * llm-response-sanitizer.ts). Fetch giả ghi lại request và trả SSE kiểu OpenRouter (chunk cuối có `usage.cost`).
 */

const OR_BASE = "https://openrouter.ai/api/v1";
const HUB_BASE = "http://hub.test/wp-json/bizcity/v1";
const KEY_ID = 123;

let dataDir: string;
let provider: typeof import("./llm-provider.js");
let ai: typeof import("ai");
let store: typeof import("../brain-core/entitlement/store.js");
let schema: typeof import("../brain-core/entitlement/schema.js");
let platform: typeof import("../brain-core/platform/config-store.js");
let usage: typeof import("../brain-core/usage/read-usage.js");
const realFetch = globalThis.fetch;
const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];

function sse(chunks: unknown[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(`data: ${typeof ch === "string" ? ch : JSON.stringify(ch)}\n\n`));
      c.close();
    },
  });
}

const fakeOpenRouter = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  sent.push({ url: String(input), headers: new Headers(init?.headers), body });
  const base = { id: "gen-1", object: "chat.completion.chunk", created: 1790000000, model: String(body.model) };
  if (body.stream) {
    return new Response(
      sse([
        { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Dạ " }, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: { content: "em chào anh/chị" }, finish_reason: "stop" }] },
        {
          ...base,
          choices: [],
          usage: {
            prompt_tokens: 1234, completion_tokens: 210, total_tokens: 1444, cost: 0.00123,
            prompt_tokens_details: { cached_tokens: 512 }, completion_tokens_details: { reasoning_tokens: 7 },
          },
        },
        "[DONE]",
      ]),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }
  return Response.json({
    id: "gen-1", object: "chat.completion", created: 1790000000, model: body.model,
    choices: [{ index: 0, message: { role: "assistant", content: "Xin chào" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, cost: 0.0002 },
  });
}) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv({
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: OR_BASE,
    LLM_API_KEY: "sk-or-v1-test-platform-key",
    LLM_MODEL: "cell/providers-model",
    CELL_SECRET: "s",
    HUB_BASE_URL: HUB_BASE,
    CELL_ID: "zh-test-1",
  });
  globalThis.fetch = fakeOpenRouter;
  provider = await import("./llm-provider.js");
  ai = await import("ai");
  store = await import("../brain-core/entitlement/store.js");
  schema = await import("../brain-core/entitlement/schema.js");
  platform = await import("../brain-core/platform/config-store.js");
  usage = await import("../brain-core/usage/read-usage.js");
  await platform.putPlatformConfig(platform.platformConfigSchema.parse(s81Body("platform-config.put")));
});

after(async () => {
  globalThis.fetch = realFetch;
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  sent.length = 0;
  await store.deleteSnapshot(KEY_ID);
  await store.putSnapshot(schema.tenantSnapshotSchema.parse(s81Body<Record<string, unknown>>("tenant-snapshot.put")));
  await store.getSnapshot(KEY_ID);
});

describe("llm-provider tenant (A1.3): gọi thẳng OpenRouter bằng khoá nền tảng", () => {
  it("baseURL = cấu hình chung (không phải HUB/ai/openai), Bearer = khoá nền tảng, KHÔNG header on-behalf, có Referer/X-Title", async () => {
    const model = provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: null, purpose: "bot_zalo" }, { accountId: "100123", threadId: "t1" });
    const r = await ai.generateText({ model, prompt: "hi" });
    assert.equal(r.text, "Xin chào");
    assert.equal(sent.length, 1);
    const req = sent[0]!;
    assert.equal(req.url, `${OR_BASE}/chat/completions`);
    assert.ok(!req.url.startsWith(HUB_BASE), "không đi Branch 21");
    assert.equal(req.headers.get("authorization"), "Bearer sk-or-v1-test-platform-key");
    assert.equal(req.headers.get("x-bizcity-on-behalf-of"), null);
    assert.equal(req.headers.get("x-bizcity-account"), null);
    assert.equal(req.headers.get("http-referer"), "https://tenant.example");
    assert.equal(req.headers.get("x-title"), "BizCity zalo-hub");
    assert.equal(req.body.model, "openai/gpt-4o-mini", "model = purposes.bot_zalo.primary");
  });

  it("model agent được phép thắng; agent bị deny_prefixes ⇒ primary; modelHieuLuc khớp", () => {
    assert.deepEqual(provider.modelHieuLuc({ tenantId: KEY_ID, modelName: "deepseek/deepseek-chat" }), { provider: "openai-compatible", model: "deepseek/deepseek-chat" });
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, modelName: "openai/o1-preview" }).model, "openai/gpt-4o-mini");
    // khai anthropic vẫn là openai-compatible: tenant luôn đi cấu hình chung
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, modelProvider: "anthropic", modelName: "x" }).provider, "openai-compatible");
  });

  it("không model nào được phép ⇒ BrainDeniedError model_not_allowed (im lặng, không phải lỗi provider)", async () => {
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), model_policy: { mode: "allow_list", models: ["x/none"] }, updated_at: "2026-09-27T12:30:00Z" }),
    );
    const { brainDenyReason } = await import("../brain-core/llm/errors.js");
    assert.throws(
      () => provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: null }, { accountId: "100123", threadId: "t1" }),
      (err: unknown) => brainDenyReason(err) === "model_not_allowed",
    );
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID }).model, "");
  });

  it("stream: usage.cost/cached/reasoning đọc được qua providerMetadata (A3.1); body mang provider.sort + models + usage.include", async () => {
    const model = provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: null, purpose: "bot_zalo" }, { accountId: "100123", threadId: "t1" });
    const result = ai.streamText({ model, prompt: "hi", providerOptions: provider.resolveReasoningOptions({ tenantId: KEY_ID, purpose: "bot_zalo" }) });
    assert.equal(await result.text, "Dạ em chào anh/chị");
    const steps = await result.steps;
    const u = usage.sumUsage(steps);
    assert.equal(u.cost_usd, 0.00123);
    assert.equal(u.prompt_tokens, 1234);
    assert.equal(u.completion_tokens, 210);
    assert.equal(u.cached_tokens, 512);
    assert.equal(u.reasoning_tokens, 7);
    const body = sent[0]!.body;
    assert.deepEqual(body.provider, { sort: "latency" });
    assert.deepEqual(body.models, ["deepseek/deepseek-chat"]);
    assert.deepEqual(body.usage, { include: true });
    assert.equal(body.reasoning_effort, "low", "bot_zalo.reasoning = low (A1.4)");
    assert.deepEqual(body.stream_options, { include_usage: true });
  });

  it("A1.4: reasoning theo mục đích; summary = off ⇒ không gửi reasoning_effort", () => {
    assert.equal(provider.resolveReasoningEffort({ tenantId: KEY_ID, purpose: "bot_zalo", reasoningEffort: "high" }), "low");
    assert.equal(provider.resolveReasoningEffort({ tenantId: KEY_ID, purpose: "summary" }), "off");
    assert.equal(provider.resolveReasoningEffort({ tenantId: 0, reasoningEffort: "high" }), "high", "cell-local không đổi");
  });

  it("cell-local (tenant 0) không đổi: vẫn cấu hình chung + model của cell", () => {
    assert.deepEqual(provider.modelHieuLuc({ tenantId: 0 }), { provider: "openai-compatible", model: "cell/providers-model" });
  });
});
