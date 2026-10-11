import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";

let dataDir: string;
let registry: typeof import("./registry.js");
let platform: typeof import("../../config/runtime-platform-media-settings.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({});
  registry = await import("./registry.js");
  platform = await import("../../config/runtime-platform-media-settings.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("providers/registry (Z1)", () => {
  it("tenant có khoá agent nhưng platform trống ⇒ provider_not_configured (không rơi về khoá agent)", () => {
    const agent = fakeAgentProfile({ ttsProvider: "openai-compatible", ttsModel: "tts-1", ttsApiKey: "sk-agent-tts" });
    const r = registry.resolveTts({ tenantId: 123, agent });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "provider_not_configured");
  });

  it("chủ cell (tenantId 0) có khoá agent ⇒ ok, dùng khoá agent", () => {
    const agent = fakeAgentProfile({ ttsProvider: "openai-compatible", ttsBaseUrl: "https://tts.test", ttsModel: "tts-1", ttsApiKey: "sk-agent-tts" });
    const r = registry.resolveTts({ tenantId: 0, agent });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.settings.apiKey, "sk-agent-tts");
  });

  it("tenant có platform_tts_* ⇒ ok, KHÔNG dùng khoá agent dù agent cũng có khoá", async () => {
    await platform.updatePlatformTtsSettings({ provider: "google-ai-studio", model: "gemini-2.5-flash-preview-tts", apiKey: "sk-platform-tts" });
    const agent = fakeAgentProfile({ ttsProvider: "openai-compatible", ttsModel: "tts-1", ttsApiKey: "sk-agent-tts-KHONG-DUNG" });
    const r = registry.resolveTts({ tenantId: 123, agent });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.settings.apiKey, "sk-platform-tts");
      assert.equal(r.providerId, "google-ai-studio");
    }
  });

  it("STT: tenant chưa có platform_stt_* ⇒ provider_not_configured; chủ cell dùng agent.sttBaseUrl/Model/ApiKey", () => {
    const agent = fakeAgentProfile({ sttBaseUrl: "https://stt.test", sttModel: "whisper-1", sttApiKey: "sk-agent-stt" });
    assert.equal(registry.resolveStt({ tenantId: 123, agent }).ok, false);
    assert.equal(registry.resolveStt({ tenantId: 0, agent }).ok, true);
    // `sttEnabled` là nút gạt riêng của caller (media-store.ts), KHÔNG thuộc registry -
    // registry chỉ trả lời "cấu hình xong chưa", không biết agent có đang tắt hay không.
  });

  it("Nhạc/Video/Apify: cùng luật tenant ⇒ chỉ platform_*, tenantId 0 ⇒ chỉ agent.*", () => {
    const agent = fakeAgentProfile({
      musicProvider: "openrouter", musicModel: "google/lyria-3-pro-preview", musicApiKey: "sk-agent-music",
      videoModel: "bytedance/seedance-2.0-mini", videoApiKey: "sk-agent-video",
      apifyToken: "apify-agent-token", apifyActorFacebook: "actor-fb",
    });
    assert.equal(registry.resolveMusic({ tenantId: 123, agent }).ok, false);
    assert.equal(registry.resolveMusic({ tenantId: 0, agent }).ok, true);
    assert.equal(registry.resolveVideo({ tenantId: 123, agent }).ok, false);
    assert.equal(registry.resolveVideo({ tenantId: 0, agent }).ok, true);
    assert.equal(registry.resolveApify({ tenantId: 123, agent }).ok, false);
    assert.equal(registry.resolveApify({ tenantId: 0, agent }).ok, true);
  });

  it("Nhạc chủ cell provider google-ai-studio DÙNG CHUNG khoá với TTS (không có cột khoá nhạc riêng)", () => {
    const agent = fakeAgentProfile({ musicProvider: "google-ai-studio", musicModel: "lyria-3.5", musicApiKey: null, ttsApiKey: "sk-agent-tts-shared" });
    const r = registry.resolveMusic({ tenantId: 0, agent });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.settings.apiKey, "sk-agent-tts-shared", "phải lấy ttsApiKey, không phải musicApiKey (đang null)");
  });

  it("Ảnh/search/sidecar đọc ảnh luôn cell-wide, không phân biệt tenant", () => {
    const agent = fakeAgentProfile();
    const image0 = registry.resolveImage({ tenantId: 0, agent });
    const image123 = registry.resolveImage({ tenantId: 123, agent });
    assert.deepEqual(image0, image123, "ảnh không đổi theo tenant - luôn cell-wide");

    const search = registry.resolveSearch({ tenantId: 123, agent });
    assert.equal(search.ok, true, "chuỗi search luôn còn DuckDuckGo ở bậc cuối - không bao giờ 'chưa cấu hình'");
  });
});
