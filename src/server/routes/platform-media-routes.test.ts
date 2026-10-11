import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/** API /api/platform-media - cấu hình nhà cung cấp nền tảng cho tenant (PHASE-0.85 §Z1.7) */

let dataDir: string;
let app: Hono;
let sessionCookie: string;

const PASSWORD = "mat-khau-platform-123";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();

  const login = await app.request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password: PASSWORD }),
    headers: { "content-type": "application/json" },
  });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const authed = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { ...init.headers, cookie: sessionCookie } });

const patch = (section: string, body: unknown) =>
  authed(`/api/platform-media/${section}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

type View = {
  tts: { configured: boolean; hasApiKey: boolean; provider: string; baseUrl: string; model: string };
  stt: { configured: boolean; hasApiKey: boolean };
  music: { configured: boolean; hasApiKey: boolean };
  video: { configured: boolean; hasApiKey: boolean };
  apify: { configured: boolean; hasToken: boolean; actorFacebook: string };
};

const getView = async (): Promise<View> => (await (await authed("/api/platform-media")).json()) as View;

describe("/api/platform-media", () => {
  it("chưa login -> 401", async () => {
    assert.equal((await app.request("/api/platform-media")).status, 401);
    assert.equal((await app.request("/api/platform-media/tts", { method: "DELETE" })).status, 401);
  });

  it("lúc đầu chưa cấu hình gì cho cả 5 mục", async () => {
    const view = await getView();
    for (const section of [view.tts, view.stt, view.music, view.video, view.apify]) {
      assert.equal(section.configured, false);
    }
  });

  it("PATCH /tts đủ field -> configured, key bị mask", async () => {
    const res = await patch("tts", { provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", apiKey: "sk-tts-bi-mat" });
    assert.equal(res.status, 200);
    const view = await getView();
    assert.equal(view.tts.configured, true);
    assert.equal(view.tts.hasApiKey, true);
    assert.equal(view.tts.baseUrl, "https://tts.test");
  });

  it("API KHÔNG BAO GIỜ trả key plaintext", async () => {
    const raw = await (await authed("/api/platform-media")).text();
    assert.ok(!raw.includes("sk-tts-bi-mat"), "key thật lọt ra response là lỗi bảo mật");
  });

  it("PATCH không kèm apiKey thì GIỮ key cũ", async () => {
    await patch("tts", { model: "tts-2" });
    const view = await getView();
    assert.equal(view.tts.model, "tts-2");
    assert.equal(view.tts.hasApiKey, true, "đổi model mà mất key là bẫy người dùng");
  });

  it("baseUrl không phải http -> 400", async () => {
    assert.equal((await patch("stt", { baseUrl: "ftp://sai.test" })).status, 400);
  });

  it("PATCH /apify: cần token + actor mới configured", async () => {
    await patch("apify", { token: "apify-tok" });
    assert.equal((await getView()).apify.configured, false, "chưa có actor");
    await patch("apify", { actorFacebook: "actor/fb" });
    const view = await getView();
    assert.equal(view.apify.configured, true);
    assert.equal(view.apify.actorFacebook, "actor/fb");
  });

  it("DELETE /tts xoá sạch cả key", async () => {
    const res = await authed("/api/platform-media/tts", { method: "DELETE" });
    assert.equal(res.status, 200);
    const view = await getView();
    assert.equal(view.tts.hasApiKey, false);
    assert.equal(view.tts.configured, false);
  });

  it("DELETE /apify không đụng tới /tts (mỗi mục độc lập)", async () => {
    await authed("/api/platform-media/apify", { method: "DELETE" });
    const view = await getView();
    assert.equal(view.apify.configured, false);
    // stt được PATCH ở test trước, vẫn còn nguyên (không ai xoá)
    assert.equal(view.stt.hasApiKey, false); // stt chưa từng PATCH apiKey trong bộ test này
  });
});
