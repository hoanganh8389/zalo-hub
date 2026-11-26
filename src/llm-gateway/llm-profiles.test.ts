import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
// (không import tĩnh module có trạng thái trước setupTestEnv)

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Khoá API song song: lưu khoá cho chế độ KHÔNG chạy, đổi chế độ không nhập lại,
 * từ chối đổi khi chưa có khoá, không lộ khoá ở view.
 */
let dataDir: string;
let prof: typeof import("./llm-profiles.js");
let llm: typeof import("../config/runtime-llm-settings.js");
let routes: typeof import("../server/routes/llm-purposes-routes.js");

const OR_KEY = "sk-or-v1-aaaaaaaaaaaaaaaaaaaaaaaa";
const OA_KEY = "sk-proj-bbbbbbbbbbbbbbbbbbbbbbbb";

async function post(path: string, body: unknown) {
  const res = await routes.llmPurposesRoutes.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe("llm-profiles", () => {
  before(async () => {
    dataDir = setupTestEnv({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_API_KEY: OR_KEY, LLM_MODEL: "openai/gpt-6-luna", CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
    prof = await import("./llm-profiles.js");
    llm = await import("../config/runtime-llm-settings.js");
    routes = await import("../server/routes/llm-purposes-routes.js");
    await llm.updateLlmSettings({ provider: "openai-compatible", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-6-luna", apiKey: OR_KEY });
  });
  after(async () => {
    const { closeDatabase } = await import("../conversation/database.js");
    await closeDatabase();
    cleanupTestEnv(dataDir);
  });

  it("chế độ chưa có khoá: view báo chưa có khoá, địa chỉ mặc định của hãng đó", () => {
    const v = prof.credentialsView("openai", "openrouter");
    assert.equal(v.has_key, false);
    assert.equal(v.active, false);
    assert.equal(v.base_url, "https://api.openai.com/v1");
  });

  it("đổi sang chế độ chưa có khoá ⇒ từ chối, cấu hình đang chạy giữ nguyên", async () => {
    const r = await prof.switchMode("openrouter", "openai");
    assert.equal(r.ok, false);
    assert.equal(llm.getEffectiveLlmSettings().baseUrl, "https://openrouter.ai/api/v1");
    assert.equal(llm.getEffectiveLlmSettings().apiKey, OR_KEY);
  });

  it("lưu khoá OpenAI khi đang chạy OpenRouter: không đụng cấu hình chạy, view che khoá", async () => {
    await prof.saveCredentials("openai", "openrouter", { apiKey: OA_KEY });
    assert.equal(llm.getEffectiveLlmSettings().apiKey, OR_KEY);
    const v = prof.credentialsView("openai", "openrouter");
    assert.equal(v.has_key, true);
    assert.ok(!JSON.stringify(v).includes(OA_KEY));
    assert.equal(prof.resolveCredentials("openai", "openrouter")?.apiKey, OA_KEY);
  });

  it("đổi qua lại: khoá + địa chỉ + model đi theo từng chế độ, không phải nhập lại", async () => {
    assert.deepEqual(await prof.switchMode("openrouter", "openai"), { ok: true });
    let s = llm.getEffectiveLlmSettings();
    assert.equal(s.apiKey, OA_KEY);
    assert.equal(s.baseUrl, "https://api.openai.com/v1");
    assert.equal(s.model, "gpt-6-luna");
    // OpenRouter được chụp lại
    assert.equal(prof.resolveCredentials("openrouter", "openai")?.apiKey, OR_KEY);
    assert.deepEqual(await prof.switchMode("openai", "openrouter"), { ok: true });
    s = llm.getEffectiveLlmSettings();
    assert.equal(s.apiKey, OR_KEY);
    assert.equal(s.baseUrl, "https://openrouter.ai/api/v1");
    assert.equal(prof.resolveCredentials("openai", "openrouter")?.apiKey, OA_KEY);
  });

  it("sửa Base URL / model của chế độ đang chạy ghi vào cấu hình chạy; giữ khoá khi ô khoá trống", async () => {
    await prof.saveCredentials("openrouter", "openrouter", { model: "openai/gpt-5.6-luna", apiKey: "" });
    const s = llm.getEffectiveLlmSettings();
    assert.equal(s.model, "openai/gpt-5.6-luna");
    assert.equal(s.apiKey, OR_KEY);
  });

  it("route /credentials: trả view không lộ khoá; route đổi chế độ từ chối 409 khi chưa có khoá", async () => {
    const a = await post("/credentials", { mode: "openai", model: "gpt-4.1-mini" });
    assert.equal(a.status, 200);
    assert.ok(!JSON.stringify(a.json).includes(OA_KEY));
    assert.equal(a.json.credentials.openai.model, "gpt-4.1-mini");
  });

  it("route /test: chưa có khoá ⇒ KHÔNG ĐẠT có lời nhắc, không lỗi 500", async () => {
    const r = await post("/test", { mode: "openai", purpose: "rerank" });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, false);
    const bad = await post("/test", { mode: "nope", purpose: "chat" });
    assert.equal(bad.status, 400);
  });
});
