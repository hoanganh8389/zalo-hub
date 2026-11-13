import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// [2026-10-13 09:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — khoá FreeAstrology (đặt · che · xoá · mã hoá) + bảng tổng quan Khoá công cụ (trạng thái, 4 ký tự cuối, cùng nguồn "Cổng cell")

let dataDir: string;
let app: Hono;
let cookie: string;
const PASSWORD = "mat-khau-tool-keys-123";
const K2 = "faa2-secret-key-AB12";
const K1 = "faa1-secret-key-CD34";
const TAV = "tvly-secret-key-WXYZ";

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
const json = { "content-type": "application/json" };
type Astro = { astrology: { faa2ApiKeyMasked: string; faaApiKeyMasked: string; hasFaa2ApiKey: boolean; hasFaaApiKey: boolean; configured: boolean } };
type Row = { id: string; configured: boolean; masked: string[]; areas: { area: string; ready: boolean }[]; note: string; editor: { kind: string; tab?: string } };

describe("khoá FreeAstrology", () => {
  it("chưa login -> 401", async () => {
    assert.equal((await app.request("/api/platform-media/astrology")).status, 401);
    assert.equal((await app.request("/api/tool-keys")).status, 401);
  });

  it("đặt -> che, không bao giờ trả khoá, mã hoá khi lưu, GET / giữ hợp đồng", async () => {
    const res = await authed("/api/platform-media/astrology", { method: "PATCH", body: JSON.stringify({ faa2ApiKey: K2, faaApiKey: K1 }), headers: json });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes("secret-key"));
    const b = JSON.parse(text) as Astro;
    assert.equal(b.astrology.hasFaa2ApiKey, true);
    assert.ok(b.astrology.faa2ApiKeyMasked.endsWith("AB12"));
    assert.ok(b.astrology.faaApiKeyMasked.endsWith("CD34"));
    const g = await (await authed("/api/platform-media/astrology")).text();
    assert.ok(!g.includes("secret-key"));
    const root = await (await authed("/api/platform-media")).text();
    assert.ok(!("astrology" in JSON.parse(root)), "GET / không thêm khoá (fixture s85)");
    const { readSetting } = await import("../../config/settings-cache.js");
    for (const k of ["platform_astro_faa2_api_key", "platform_astro_faa_api_key"]) {
      const stored = readSetting(k);
      assert.ok(stored && !stored.includes("secret-key"), `${k} lưu mã hoá`);
    }
  });

  it("để trống = giữ khoá cũ; chỉ đổi khoá có chữ", async () => {
    await authed("/api/platform-media/astrology", { method: "PATCH", body: JSON.stringify({ faa2ApiKey: "", faaApiKey: "faa1-new-key-EF56" }), headers: json });
    const v = (await (await authed("/api/platform-media/astrology")).json()) as Astro;
    assert.ok(v.astrology.faa2ApiKeyMasked.endsWith("AB12"));
    assert.ok(v.astrology.faaApiKeyMasked.endsWith("EF56"));
  });

  it("test chỉ kiểm sẵn sàng (không gọi mạng)", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error("không được gọi mạng"); }) as typeof fetch;
    try {
      const r = await authed("/api/platform-media/astrology/test", { method: "POST" });
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as { readinessOnly: boolean }).readinessOnly, true);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("GET /api/tool-keys", () => {
  it("14 dòng, trạng thái + 4 ký tự cuối, không lộ khoá, FreeAstrology có vùng Chiêm tinh", async () => {
    await authed("/api/tools/search", { method: "PATCH", body: JSON.stringify({ tavilyApiKey: TAV }), headers: json });
    const res = await authed("/api/tool-keys");
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes("secret-key") && !text.includes("new-key"));
    const { rows } = JSON.parse(text) as { rows: Row[] };
    assert.deepEqual(rows.map((r) => r.id), ["llm", "tavily", "brave", "exa", "linkup", "piapi", "freeastrology", "image", "vision", "tts", "stt", "music", "video", "apify"]);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    assert.equal(by.tavily!.configured, true);
    assert.deepEqual(by.tavily!.masked, ["…WXYZ"]);
    assert.equal(by.brave!.configured, false);
    assert.deepEqual(by.brave!.masked, []);
    assert.equal(by.freeastrology!.configured, true);
    assert.deepEqual(by.freeastrology!.masked, ["…AB12", "…EF56"]);
    assert.deepEqual(by.freeastrology!.areas.map((a) => [a.area, a.ready]), [["astrology", true]], "vùng Chiêm tinh lấy từ cổng, sẵn sàng khi có khoá và bật nhà cung cấp"); // S107-C13b
    assert.equal(by.llm!.editor.kind, "link");
    assert.equal(by.piapi!.editor.tab, "piapi");
    assert.equal(by.freeastrology!.editor.tab, "astrology");
    for (const r of rows) for (const m of r.masked) assert.match(m, /^….{1,4}$/);
  });

  it("vùng cổng cell khớp 1-1 với /gateway-status (cùng nguồn)", async () => {
    const { rows } = (await (await authed("/api/tool-keys")).json()) as { rows: Row[] };
    const { areas } = (await (await authed("/api/platform-media/gateway-status")).json()) as { areas: { area: string; ready: boolean }[] };
    for (const r of rows) for (const a of r.areas) assert.equal(a.ready, areas.find((x) => x.area === a.area)!.ready);
    assert.deepEqual(rows.find((r) => r.id === "piapi")!.areas.map((a) => a.area), ["video", "piapi"]);
  });

  it("xoá khoá FreeAstrology -> dòng chưa cấu hình", async () => {
    assert.equal((await authed("/api/platform-media/astrology", { method: "DELETE" })).status, 200);
    const { rows } = (await (await authed("/api/tool-keys")).json()) as { rows: Row[] };
    const fa = rows.find((r) => r.id === "freeastrology")!;
    assert.equal(fa.configured, false);
    assert.deepEqual(fa.masked, []);
    assert.equal((await authed("/api/platform-media/astrology/test", { method: "POST" })).status, 400);
  });
});
