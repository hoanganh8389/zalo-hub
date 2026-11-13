import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C11 — khoá PiAPI qua dashboard: lưu · che · xoá · không bao giờ trả khoá · sẵn sàng lật · bảng trạng thái

let dataDir: string;
let app: Hono;
let cookie: string;
const PASSWORD = "mat-khau-piapi-123";
const KEY = "pk-secret-abcdef-1234";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const authed = (p: string, init: RequestInit = {}) => app.request(p, { ...init, headers: { ...init.headers, cookie } });
const patch = (apiKey: string) => authed("/api/platform-media/piapi", { method: "PATCH", body: JSON.stringify({ apiKey }), headers: { "content-type": "application/json" } });
type Piapi = { piapi: { apiKeyMasked: string; hasApiKey: boolean; configured: boolean } };

describe("khoá PiAPI của cổng cell", () => {
  it("chưa login -> 401", async () => {
    assert.equal((await app.request("/api/platform-media/piapi", { method: "PATCH" })).status, 401);
    assert.equal((await app.request("/api/platform-media/gateway-status")).status, 401);
  });

  it("lưu -> che 4 ký tự cuối, không lộ khoá, sẵn sàng lật, mã hoá khi lưu", async () => {
    const { piapiReady, piapiKey } = await import("../../llm-gateway/ops/piapi-client.js");
    const { r3Capabilities } = await import("../../llm-gateway/ops/r3-capabilities.js");
    assert.equal(piapiReady(), false);
    assert.equal(r3Capabilities().ready.piapi, false);
    assert.equal(r3Capabilities().ready.video, false);

    const res = await patch(KEY);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes(KEY) && !text.includes("secret-abcdef"));
    const body = JSON.parse(text) as Piapi;
    assert.equal(body.piapi.hasApiKey, true);
    assert.ok(body.piapi.apiKeyMasked.endsWith("1234"));

    const get = await (await authed("/api/platform-media")).text();
    assert.ok(!get.includes(KEY));
    assert.ok(!("piapi" in JSON.parse(get)), "GET / giữ hợp đồng C85-8 (không thêm khoá)");
    const gp = await (await authed("/api/platform-media/piapi")).text();
    assert.ok(!gp.includes(KEY));
    assert.equal((JSON.parse(gp) as Piapi).piapi.hasApiKey, true);

    assert.equal(piapiKey(), KEY);
    assert.equal(r3Capabilities().ready.piapi, true);
    assert.equal(r3Capabilities().ready.video, true);
    assert.equal(r3Capabilities().video_providers.piapi, true);

    const { readSetting } = await import("../../config/settings-cache.js");
    const stored = readSetting("platform_piapi_api_key");
    assert.ok(stored && !stored.includes("secret-abcdef"), "lưu mã hoá");
  });

  it("để trống = giữ khoá cũ", async () => {
    await patch("");
    const v = (await (await authed("/api/platform-media/piapi")).json()) as Piapi;
    assert.equal(v.piapi.hasApiKey, true);
  });

  it("bảng trạng thái: đủ 12 vùng (có Chiêm tinh), piapi=Có, không lộ khoá", async () => {
    const res = await authed("/api/platform-media/gateway-status");
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes(KEY));
    const { areas } = JSON.parse(text) as { areas: { area: string; ready: boolean; fill: string }[] };
    assert.deepEqual(areas.map((a) => a.area), ["chat", "stream", "embeddings", "rerank", "vision", "ocr", "transcribe", "images", "search", "video", "piapi", "astrology", "tts", "music"]);
    assert.equal(areas.find((a) => a.area === "piapi")!.ready, true);
    assert.equal(areas.find((a) => a.area === "video")!.ready, true);
    const search = areas.find((a) => a.area === "search")!;
    assert.equal(search.ready, false);
    assert.match(search.fill, /Tavily/);
    for (const a of areas) assert.equal(a.ready, a.fill === "");
  });

  it("xoá -> khoá mất, sẵn sàng lật về false", async () => {
    const res = await authed("/api/platform-media/piapi", { method: "DELETE" });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Piapi;
    assert.equal(body.piapi.hasApiKey, false);
    const { r3Capabilities } = await import("../../llm-gateway/ops/r3-capabilities.js");
    assert.equal(r3Capabilities().ready.piapi, false);
    const st = (await (await authed("/api/platform-media/gateway-status")).json()) as { areas: { area: string; ready: boolean; fill: string }[] };
    const p = st.areas.find((a) => a.area === "piapi")!;
    assert.equal(p.ready, false);
    assert.match(p.fill, /PiAPI/);
  });

  it("test khi chưa có khoá -> 400", async () => {
    assert.equal((await authed("/api/platform-media/piapi/test", { method: "POST" })).status, 400);
  });

  it("test: 404 = khoá được nhận; 401 = bị từ chối; không lộ khoá", async () => {
    await patch(KEY);
    const real = globalThis.fetch;
    try {
      let seen = "";
      globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
        seen = String((init?.headers as Record<string, string>)["x-api-key"]);
        return new Response("{}", { status: 404 });
      }) as typeof fetch;
      const ok = await authed("/api/platform-media/piapi/test", { method: "POST" });
      assert.equal(ok.status, 200);
      assert.equal(seen, KEY);
      globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
      const bad = await authed("/api/platform-media/piapi/test", { method: "POST" });
      assert.equal(bad.status, 502);
      assert.ok(!(await bad.text()).includes(KEY));
    } finally {
      globalThis.fetch = real;
      await authed("/api/platform-media/piapi", { method: "DELETE" });
    }
  });
});
