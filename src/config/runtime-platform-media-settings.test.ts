import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./runtime-platform-media-settings.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({});
  store = await import("./runtime-platform-media-settings.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("runtime-platform-media-settings (Z1)", () => {
  it("trống hết ⇒ chưa cấu hình cho cả 5 tool (không có fallback env - fail closed)", () => {
    assert.equal(store.isPlatformTtsConfigured(), false);
    assert.equal(store.isPlatformSttConfigured(), false);
    assert.equal(store.isPlatformMusicConfigured(), false);
    assert.equal(store.isPlatformVideoConfigured(), false);
    assert.equal(store.isPlatformApifyConfigured(), false);
  });

  it("TTS: đủ provider+baseUrl+model+key mới tính cấu hình (openai-compatible), key round-trip qua mã hoá", async () => {
    await store.updatePlatformTtsSettings({ provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1" });
    assert.equal(store.isPlatformTtsConfigured(), false, "thiếu key - chưa đủ");
    await store.updatePlatformTtsSettings({ apiKey: "sk-platform-tts" });
    const s = store.getPlatformTtsSettings();
    assert.equal(store.isPlatformTtsConfigured(s), true);
    assert.equal(s.apiKey, "sk-platform-tts", "giải mã lại đúng nguyên văn");
  });

  it("STT: đủ baseUrl+model+key mới cấu hình", async () => {
    await store.updatePlatformSttSettings({ baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-stt" });
    assert.equal(store.isPlatformSttConfigured(), true);
  });

  it("Nhạc: đủ provider+model+key mới cấu hình", async () => {
    await store.updatePlatformMusicSettings({ provider: "openrouter", model: "google/lyria-3-pro-preview", apiKey: "sk-music" });
    assert.equal(store.isPlatformMusicConfigured(), true);
  });

  it("Video: đủ model+key mới cấu hình", async () => {
    await store.updatePlatformVideoSettings({ model: "bytedance/seedance-2.0-mini", apiKey: "sk-video" });
    assert.equal(store.isPlatformVideoConfigured(), true);
  });

  it("Apify: cần token VÀ ít nhất 1 actor (cùng luật agentCoApify cũ)", async () => {
    await store.updatePlatformApifySettings({ token: "apify_token_x" });
    assert.equal(store.isPlatformApifyConfigured(), false, "có token nhưng chưa có actor nào - chưa đủ");
    await store.updatePlatformApifySettings({ actorFacebook: "actor-fb" });
    assert.equal(store.isPlatformApifyConfigured(), true);
  });

  it("API view mask key, không lộ plaintext", () => {
    const view = store.getPlatformMediaSettingsForApi();
    const raw = JSON.stringify(view);
    for (const secret of ["sk-platform-tts", "sk-stt", "sk-music", "sk-video", "apify_token_x"]) {
      assert.ok(!raw.includes(secret), `${secret} không được lộ trong view API`);
    }
    assert.equal(view.tts.hasApiKey, true);
    assert.equal(view.tts.configured, true);
    assert.equal(view.apify.hasToken, true);
  });

  it("chuỗi rỗng tường minh = xoá field", async () => {
    await store.updatePlatformVideoSettings({ apiKey: "" });
    assert.equal(store.isPlatformVideoConfigured(), false);
  });

  it("clearPlatform*Settings xoá sạch cả key - đường duy nhất gỡ key vì PATCH quy ước giữ key cũ", async () => {
    await store.updatePlatformTtsSettings({ provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-x", apiKey: "sk-clear-tts" });
    await store.clearPlatformTtsSettings();
    let s = store.getPlatformTtsSettings();
    assert.equal(s.apiKey, "");
    assert.equal(s.baseUrl, "");
    assert.equal(store.isPlatformTtsConfigured(s), false);

    await store.updatePlatformSttSettings({ baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-clear-stt" });
    await store.clearPlatformSttSettings();
    assert.equal(store.getPlatformSttSettings().apiKey, "");

    await store.updatePlatformMusicSettings({ provider: "openrouter", model: "m", apiKey: "sk-clear-music" });
    await store.clearPlatformMusicSettings();
    assert.equal(store.getPlatformMusicSettings().apiKey, "");

    await store.updatePlatformVideoSettings({ model: "m", apiKey: "sk-clear-video" });
    await store.clearPlatformVideoSettings();
    assert.equal(store.getPlatformVideoSettings().apiKey, "");

    await store.updatePlatformApifySettings({ token: "tok", actorFacebook: "a/b" });
    await store.clearPlatformApifySettings();
    assert.equal(store.getPlatformApifySettings().token, "");
    assert.equal(store.getPlatformApifySettings().actorFacebook, "");
  });
});
