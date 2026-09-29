import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { s81Body, s81Fixture } from "../s81-fixture.js";

/** A8.5 - `/wp/llm/v1/models`: map OpenRouter /models, cache 10 phút, bản cũ khi lỗi, `allowed` theo C-1, không lộ khoá. */
let dataDir: string;
let cat: typeof import("./models-catalog.js");
let calls = 0;
let down = false;
const OR_MODELS = {
  data: [
    { id: "openai/gpt-4o-mini", name: "OpenAI: GPT-4o-mini", context_length: 128000, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, pricing: { prompt: "0.00000015", completion: "0.0000006" }, supported_parameters: ["tools", "max_tokens"] },
    { id: "anthropic/claude-3-opus", name: "Anthropic: Claude 3 Opus", context_length: 200000, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, pricing: { prompt: "0.000015", completion: "0.000075" }, supported_parameters: ["tools"] },
    { name: "rác không id" },
  ],
};
const f = (async (u: string, init: RequestInit) => {
  calls++;
  if (down) throw new TypeError("offline");
  assert.equal(String(u), "https://openrouter.ai/api/v1/models");
  assert.equal(new Headers(init.headers).get("authorization"), "Bearer sk-or-v1-test");
  return Response.json(OR_MODELS);
}) as unknown as typeof fetch;

before(async () => {
  dataDir = setupTestEnv({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_API_KEY: "sk-or-v1-test", LLM_MODEL: "openai/gpt-4o-mini" });
  cat = await import("./models-catalog.js");
  const store = await import("../entitlement/store.js");
  const { tenantSnapshotSchema } = await import("../entitlement/schema.js");
  await store.putSnapshot(tenantSnapshotSchema.parse(s81Body<Record<string, unknown>>("tenant-snapshot.put")));
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  cat.resetModelsCatalog();
  calls = 0;
  down = false;
});

describe("models catalog (A8.5)", () => {
  it("khớp fixture llm-models.json (key_id ⇒ allowed theo deny_prefixes), bỏ phần tử thiếu id", async () => {
    const r = await cat.modelsCatalog({ keyId: 123, fetch: f });
    assert.ok(r.ok);
    const want = s81Fixture<{ response: { body: { data: Record<string, unknown>[] } } }>("llm-models").response.body.data;
    assert.deepEqual(r.models, want);
    assert.doesNotMatch(JSON.stringify(r), /sk-or/);
  });

  it("cache 10 phút; lỗi mạng ⇒ bản cũ stale; chưa có bản nào ⇒ 502; q lọc theo id/tên", async () => {
    let t = 1_000_000;
    await cat.modelsCatalog({ fetch: f, now: () => t });
    await cat.modelsCatalog({ fetch: f, now: () => t + 60_000 });
    assert.equal(calls, 1);
    down = true;
    t += cat.MODELS_CACHE_MS + 1;
    const stale = await cat.modelsCatalog({ fetch: f, now: () => t, q: "opus" });
    assert.ok(stale.ok && stale.stale && stale.models.length === 1 && stale.models[0]!.id === "anthropic/claude-3-opus");
    cat.resetModelsCatalog();
    const none = await cat.modelsCatalog({ fetch: f });
    assert.deepEqual(none.ok ? null : [none.status, none.code], [502, "provider_unreachable"]);
  });
});
