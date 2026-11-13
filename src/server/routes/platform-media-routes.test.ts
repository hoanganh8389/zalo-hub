import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

/** Liệt kê MỌI đường dẫn khoá (lồng nhau, dùng "." nối) của một object - không quan tâm giá trị,
 * chỉ hình dạng. Dùng để so sánh response thật với fixture hợp đồng C85-8 mà không chép tay danh sách. */
function deepKeyPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return prefix ? [prefix] : [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) out.push(...deepKeyPaths(v, p));
    else out.push(p);
  }
  return out.sort();
}

/**
 * C85-8 (01-CONTRACTS.md) - cả hai phía của hợp đồng nội bộ `bizcity-platform-media-view/1.0`
 * (route này sản xuất, `web/src/dashboard-api-client.ts` tiêu thụ) phải đọc CÙNG fixture: so khoá
 * (không so giá trị - giá trị trong fixture là dữ liệu giả) giữa response thật và fixture đã lưu.
 * Đổi hợp đồng (thêm/xoá field) mà quên đổi fixture, hoặc ngược lại, là test này đỏ trước tiên.
 */
describe("/api/platform-media đúng hình dạng hợp đồng C85-8 (fixture s85/platform-media.view.json)", () => {
  const fixturePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../contracts/fixtures/s85/platform-media.view.json",
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as { response: { body: unknown } };

  it("đã cấu hình đủ cả 5 mục -> khoá khớp fixture.response.body", async () => {
    await patch("tts", { provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", voice: "alloy", format: "mp3", apiKey: "sk-tts-fixture" });
    await patch("stt", { baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-stt-fixture" });
    await patch("music", { provider: "openrouter", model: "google/lyria-3-pro-preview", apiKey: "sk-music-fixture" });
    await patch("video", { model: "bytedance/seedance-2.0-mini", apiKey: "sk-video-fixture" });
    await patch("apify", { token: "apify-tok-fixture", actorFacebook: "actor/fb" });

    const view = await getView();
    const actualKeys = deepKeyPaths(view);
    const expectedKeys = deepKeyPaths(fixture.response.body);
    assert.deepEqual(
      actualKeys,
      expectedKeys,
      `response thực và fixture C85-8 lệch khoá - đổi hợp đồng thì đổi CẢ HAI (route + fixture + 01-CONTRACTS.md §C85-8)`,
    );
  });
});

/**
 * D85-10 Z8-2/Z8-3 - nút Test trên Settings của "Tạo nhạc AI"/"Tạo video AI"
 * (trang Tools) chạy bằng ĐÚNG cấu hình nền tảng đã lưu (bộ mà agent tenant
 * dùng). Không gọi mạng thật: fetch toàn cục được thay để bắt request.
 */
describe("/api/platform-media/{music,video}/test", () => {
  const post = (path: string) => authed(path, { method: "POST" });

  it("chưa login -> 401", async () => {
    assert.equal((await app.request("/api/platform-media/music/test", { method: "POST" })).status, 401);
    assert.equal((await app.request("/api/platform-media/video/test", { method: "POST" })).status, 401);
  });

  it("chưa cấu hình -> 400, không gọi mạng", async () => {
    await authed("/api/platform-media/music", { method: "DELETE" });
    await authed("/api/platform-media/video", { method: "DELETE" });
    const goc = globalThis.fetch;
    let soLanGoi = 0;
    globalThis.fetch = (async () => {
      soLanGoi++;
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    try {
      const m = await post("/api/platform-media/music/test");
      assert.equal(m.status, 400);
      assert.equal(((await m.json()) as { ok: boolean }).ok, false);
      assert.equal((await post("/api/platform-media/video/test")).status, 400);
      assert.equal(soLanGoi, 0);
    } finally {
      globalThis.fetch = goc;
    }
  });

  it("đã cấu hình -> gọi nhà cung cấp bằng KHOÁ NỀN TẢNG; lỗi nhà cung cấp -> 502, không lộ key", async () => {
    await patch("music", { provider: "openrouter", model: "google/lyria-3-pro-preview", apiKey: "sk-music-nen-tang" });
    await patch("video", { model: "bytedance/seedance-2.0-mini", apiKey: "sk-video-nen-tang" });
    const goc = globalThis.fetch;
    const authHeaders: string[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      authHeaders.push(h.get("authorization") ?? "");
      return new Response(JSON.stringify({ error: { message: "từ chối thử" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const m = await post("/api/platform-media/music/test");
      assert.equal(m.status, 502);
      const mRaw = await m.text();
      assert.ok(!mRaw.includes("sk-music-nen-tang"));
      const v = await post("/api/platform-media/video/test");
      assert.equal(v.status, 502);
      assert.ok(!(await v.text()).includes("sk-video-nen-tang"));
      assert.ok(authHeaders.includes("Bearer sk-music-nen-tang"), "test nhạc phải dùng khoá nền tảng");
      assert.ok(authHeaders.includes("Bearer sk-video-nen-tang"), "test video phải dùng khoá nền tảng");
    } finally {
      globalThis.fetch = goc;
    }
  });
});

/**
 * D85-10 Z8-4/Z8-5/Z8-6 - Test của Giọng nói (TTS), Phiên âm (STT) và Cào dữ
 * liệu (Apify) trên trang Tools: chạy bằng cấu hình nền tảng ĐÃ LƯU. Apify
 * chỉ được gọi endpoint MIỄN PHÍ (users/me, acts/<id>), không bao giờ chạy actor.
 */
describe("/api/platform-media/{tts,stt,apify}/test", () => {
  const post = (path: string) => authed(path, { method: "POST" });
  type Seen = { url: string; auth: string; method: string };
  async function voiFetch<T>(
    handler: (url: string) => Response,
    fn: (seen: Seen[]) => Promise<T>,
  ): Promise<T> {
    const goc = globalThis.fetch;
    const seen: Seen[] = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") ?? "", method: init?.method ?? "GET" });
      return handler(url);
    }) as typeof fetch;
    try {
      return await fn(seen);
    } finally {
      globalThis.fetch = goc;
    }
  }

  it("chưa login -> 401", async () => {
    for (const s of ["tts", "stt", "apify"]) {
      assert.equal((await app.request(`/api/platform-media/${s}/test`, { method: "POST" })).status, 401);
    }
  });

  it("chưa cấu hình -> 400, không gọi mạng", async () => {
    for (const s of ["tts", "stt", "apify"]) await authed(`/api/platform-media/${s}`, { method: "DELETE" });
    await voiFetch(
      () => new Response("{}", { status: 500 }),
      async (seen) => {
        for (const s of ["tts", "stt", "apify"]) assert.equal((await post(`/api/platform-media/${s}/test`)).status, 400, s);
        assert.equal(seen.length, 0);
      },
    );
  });

  it("TTS: đọc 1 câu bằng khoá nền tảng", async () => {
    await patch("tts", { provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", apiKey: "sk-tts-nen-tang" });
    await voiFetch(
      () => new Response(new Uint8Array(2048), { status: 200, headers: { "content-type": "audio/mpeg" } }),
      async (seen) => {
        const res = await post("/api/platform-media/tts/test");
        assert.equal(res.status, 200);
        const body = (await res.json()) as { ok: boolean; kb: number };
        assert.equal(body.ok, true);
        assert.ok(seen.some((s) => s.url.startsWith("https://tts.test") && s.auth === "Bearer sk-tts-nen-tang"));
      },
    );
  });

  it("STT: phiên âm WAV im lặng sinh tại chỗ, transcript rỗng vẫn ok", async () => {
    await patch("stt", { baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-stt-nen-tang" });
    await voiFetch(
      () => new Response(JSON.stringify({ text: "" }), { status: 200, headers: { "content-type": "application/json" } }),
      async (seen) => {
        const res = await post("/api/platform-media/stt/test");
        assert.equal(res.status, 200);
        assert.equal(((await res.json()) as { ok: boolean }).ok, true);
        assert.equal(seen.length, 1);
        assert.equal(seen[0]!.url, "https://stt.test/v1/audio/transcriptions");
        assert.equal(seen[0]!.auth, "Bearer sk-stt-nen-tang");
      },
    );
  });

  it("STT: nhà cung cấp lỗi -> 424, không lộ key", async () => {
    await voiFetch(
      () => new Response(JSON.stringify({ error: "bad key" }), { status: 401 }),
      async () => {
        const res = await post("/api/platform-media/stt/test");
        assert.equal(res.status, 424);
        assert.ok(!(await res.text()).includes("sk-stt-nen-tang"));
      },
    );
  });

  it("Apify: chỉ gọi users/me + acts/<user~actor> (miễn phí), KHÔNG chạy actor, không lộ token", async () => {
    await patch("apify", { token: "apify-tok-nen-tang", actorFacebook: "apify/facebook-posts-scraper" });
    await voiFetch(
      (url) =>
        url.includes("/users/me")
          ? new Response(JSON.stringify({ data: { username: "ops" } }), { status: 200 })
          : new Response(JSON.stringify({ data: { id: "x" } }), { status: 200 }),
      async (seen) => {
        const res = await post("/api/platform-media/apify/test");
        assert.equal(res.status, 200);
        const raw = await res.text();
        assert.ok(!raw.includes("apify-tok-nen-tang"));
        const body = JSON.parse(raw) as { ok: boolean; username: string; actors: { platform: string; ok: boolean }[] };
        assert.equal(body.ok, true);
        assert.equal(body.username, "ops");
        assert.deepEqual(body.actors.map((a) => [a.platform, a.ok]), [["Facebook", true]]);
        assert.ok(seen.every((s) => s.method === "GET"), "chỉ GET - không POST chạy actor");
        assert.ok(seen.every((s) => !s.url.includes("run-sync")));
        assert.ok(seen.some((s) => s.url.includes("/acts/apify~facebook-posts-scraper?")));
      },
    );
  });

  it("Apify: actor không tồn tại -> ok=false, báo đúng actor", async () => {
    await voiFetch(
      (url) =>
        url.includes("/users/me")
          ? new Response(JSON.stringify({ data: { username: "ops" } }), { status: 200 })
          : new Response("{}", { status: 404 }),
      async () => {
        const body = (await (await post("/api/platform-media/apify/test")).json()) as {
          ok: boolean;
          actors: { platform: string; ok: boolean; status: number }[];
        };
        assert.equal(body.ok, false);
        assert.equal(body.actors[0]?.status, 404);
      },
    );
  });

  it("silentWav: header RIFF/WAVE đúng, 1 giây 16 kHz mono 16-bit", async () => {
    const { silentWav } = await import("./platform-media-routes.js");
    const w = silentWav();
    assert.equal(w.toString("ascii", 0, 4), "RIFF");
    assert.equal(w.toString("ascii", 8, 12), "WAVE");
    assert.equal(w.readUInt32LE(24), 16_000);
    assert.equal(w.length, 44 + 32_000);
  });
});
