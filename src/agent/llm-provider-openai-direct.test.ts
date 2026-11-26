import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { s81Body } from "../brain-core/s81-fixture.js";

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Cell trỏ thẳng OpenAI (Base URL https://api.openai.com/v1, model trần `gpt-4.1-mini`).
 * Ca thật 2026-11-25: OpenRouter lỗi 400 ⇒ chuyển sang OpenAI; nút Test xanh nhưng lượt thật vẫn lỗi vì
 *   (a) gpt-5.x từ chối `max_tokens`, (b) `reasoning_effort` làm gpt-4.1 trả 400, (c) lượt tenant chọn model theo mục đích (id OpenRouter).
 * Fetch giả ghi lại request đúng như `llm-provider-tenant.test.ts`.
 */

const OAI_BASE = "https://api.openai.com/v1";
const KEY_ID = 123;

let dataDir: string;
let provider: typeof import("./llm-provider.js");
let ai: typeof import("ai");
let store: typeof import("../brain-core/entitlement/store.js");
let schema: typeof import("../brain-core/entitlement/schema.js");
let platform: typeof import("../brain-core/platform/config-store.js");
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

const fakeOpenAi = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  sent.push({ url: String(input), headers: new Headers(init?.headers), body });
  // tài khoản OpenAI chưa có quyền gpt-6-luna-pro: lỗi tới ngay dạng JSON (kể cả khi yêu cầu là stream)
  if (body.model === "gpt-6-luna-pro") return Response.json({ error: { message: "The model `gpt-6-luna-pro` does not exist or you do not have access to it.", type: "invalid_request_error", code: "model_not_found" } }, { status: 404 });
  const base = { id: "chatcmpl-1", object: "chat.completion.chunk", created: 1790000000, model: String(body.model) };
  if (body.stream) {
    return new Response(
      sse([
        { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Dạ " }, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] },
        { ...base, choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
        "[DONE]",
      ]),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }
  return Response.json({
    id: "chatcmpl-1", object: "chat.completion", created: 1790000000, model: body.model,
    choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  });
}) as typeof fetch;

before(async () => {
  dataDir = setupTestEnv({
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: OAI_BASE,
    LLM_API_KEY: "sk-proj-test",
    LLM_MODEL: "gpt-4.1-mini",
    CELL_SECRET: "s",
    HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1",
    CELL_ID: "zh-test-1",
  });
  globalThis.fetch = fakeOpenAi;
  provider = await import("./llm-provider.js");
  ai = await import("ai");
  store = await import("../brain-core/entitlement/store.js");
  schema = await import("../brain-core/entitlement/schema.js");
  platform = await import("../brain-core/platform/config-store.js");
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

describe("llm-provider · OpenAI trực tiếp", () => {
  it("cell-local: id trần, max_tokens ⇒ max_completion_tokens, đúng URL OpenAI, Bearer là khoá của Providers", async () => {
    const model = provider.resolveLanguageModel();
    await ai.generateText({ model, prompt: "hi", maxOutputTokens: 200 });
    const req = sent[0]!;
    assert.equal(req.url, `${OAI_BASE}/chat/completions`);
    assert.equal(req.headers.get("authorization"), "Bearer sk-proj-test");
    assert.equal(req.body.model, "gpt-4.1-mini");
    assert.equal(req.body.max_completion_tokens, 200);
    assert.ok(!("max_tokens" in req.body), "OpenAI mới từ chối max_tokens");
  });

  it("stream cũng được đổi tham số (đường bot thật dùng stream)", async () => {
    const model = provider.resolveLanguageModel();
    const result = ai.streamText({ model, prompt: "hi", maxOutputTokens: 300 });
    assert.equal(await result.text, "Dạ ok");
    const body = sent[0]!.body;
    assert.equal(body.max_completion_tokens, 300);
    assert.ok(!("max_tokens" in body));
    assert.deepEqual(body.stream_options, { include_usage: true });
  });

  it("id có tiền tố openai/ (agent / bundle cũ) vẫn ra id trần", async () => {
    const model = provider.resolveLanguageModel({ modelName: "openai/gpt-4o-mini" });
    await ai.generateText({ model, prompt: "hi" });
    assert.equal(sent[0]!.body.model, "gpt-4o-mini");
  });

  it("reasoning: model thường KHÔNG gửi reasoning_effort (gpt-4.1 trả 400 với tham số này)", async () => {
    const opts = provider.resolveReasoningOptions({ tenantId: 0, reasoningEffort: "high" });
    assert.equal(opts, undefined);
    const model = provider.resolveLanguageModel();
    await ai.generateText({ model, prompt: "hi", providerOptions: opts });
    assert.ok(!("reasoning_effort" in sent[0]!.body));
  });

  it("reasoning: model suy nghĩ (gpt-5.x) có reasoning_effort, xhigh hạ về high", async () => {
    const opts = provider.resolveReasoningOptions({ tenantId: 0, reasoningEffort: "xhigh", modelName: "gpt-5.4-mini" });
    assert.deepEqual(opts, { llmRouter: { reasoningEffort: "high" } });
    const model = provider.resolveLanguageModel({ modelName: "gpt-5.4-mini" });
    await ai.generateText({ model, prompt: "hi", maxOutputTokens: 50, providerOptions: opts });
    const body = sent[0]!.body;
    assert.equal(body.model, "gpt-5.4-mini");
    assert.equal(body.reasoning_effort, "high");
    assert.equal(body.max_completion_tokens, 50);
    assert.ok(!("max_tokens" in body));
  });

  it("explainReasoningEffort: lượt web chọn mức nhưng model thường ⇒ off + effort_model_unsupported (không dựa danh mục OpenRouter)", () => {
    const d = provider.explainReasoningEffort({ tenantId: 0, reasoningEffort: "high", requestedEffort: "high" });
    assert.equal(d.effective, "off");
    assert.equal(d.limit, "effort_model_unsupported");
  });

  it("tenant: theo MỤC ĐÍCH nhưng chỉ id OpenAI (bot_zalo.primary openai/gpt-4o-mini ⇒ gpt-4o-mini); agent hãng khác bị bỏ qua; không có dự phòng / provider.sort / usage.include của OpenRouter", async () => {
    const model = provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: "deepseek/deepseek-chat", purpose: "bot_zalo" }, { accountId: "100123", threadId: "t1" });
    const opts = provider.resolveReasoningOptions({ tenantId: KEY_ID, purpose: "bot_zalo" });
    const result = ai.streamText({ model, prompt: "hi", maxOutputTokens: 400, providerOptions: opts });
    assert.equal(await result.text, "Dạ ok");
    const req = sent[0]!;
    assert.equal(req.url, `${OAI_BASE}/chat/completions`);
    assert.equal(req.body.model, "gpt-4o-mini", "primary của mục đích, đã bỏ openai/");
    assert.equal(req.body.max_completion_tokens, 400);
    assert.ok(!("max_tokens" in req.body));
    for (const k of ["provider", "models", "usage", "reasoning_effort"]) assert.ok(!(k in req.body), `không gửi ${k} cho OpenAI`);
    assert.deepEqual(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "bot_zalo" }), { provider: "openai-compatible", model: "gpt-4o-mini" });
  });

  it("tenant: model mục đích mà tài khoản OpenAI chưa có (404 model_not_found) ⇒ gọi lại ngay bằng model của Providers, lượt vẫn trả lời", async () => {
    const model = provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: "openai/gpt-6-luna-pro", purpose: "bot_zalo" }, { accountId: "100123", threadId: "t1" });
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, modelName: "openai/gpt-6-luna-pro" }).model, "gpt-6-luna-pro");
    const result = ai.streamText({ model, prompt: "hi", maxOutputTokens: 100 });
    assert.equal(await result.text, "Dạ ok");
    assert.deepEqual(sent.map((s) => s.body.model), ["gpt-6-luna-pro", "gpt-4.1-mini"], "lần 1 model mục đích, lần 2 model của Providers");
    assert.equal(sent[1]!.body.max_completion_tokens, 100);
  });

  it("tenant: model của Providers bị model_policy chặn ⇒ BrainDeniedError model_not_allowed (không gọi OpenAI)", async () => {
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), model_policy: { mode: "allow_list", models: ["deepseek/deepseek-chat"] }, updated_at: "2026-09-27T12:30:00Z" }),
    );
    const { brainDenyReason } = await import("../brain-core/llm/errors.js");
    assert.throws(
      () => provider.resolveLanguageModel({ tenantId: KEY_ID, modelName: null }, { accountId: "100123", threadId: "t1" }),
      (err: unknown) => brainDenyReason(err) === "model_not_allowed",
    );
    assert.equal(sent.length, 0);
  });
});
